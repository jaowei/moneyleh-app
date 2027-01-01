import { and, desc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { db } from "../db/db";
import {
	holdings,
	statementBalances,
	statementOwnerships,
	statements,
	transactionStatements,
	transactions,
} from "../db/schema";
import { buildStatementReconciliation } from "../lib/statementReconciliation";
import { assertSelfAccess } from "./route.utils";

export const statementRoute = new Hono()
	.get("/", async (c) => {
		const data = await db.select().from(statements);
		return c.json({
			data,
		});
	})
	.get("/:statementId", async (c) => {
		const statementIdNum = parseInt(c.req.param("statementId"), 10);
		const statementRow = (
			await db
				.select()
				.from(statements)
				.where(eq(statements.id, statementIdNum))
		)[0];
		if (!statementRow) {
			throw new HTTPException(404, { message: "Statement not found" });
		}
		await assertSelfAccess(c.req.raw.headers, statementRow.userId);

		const ownership = (
			await db
				.select()
				.from(statementOwnerships)
				.where(eq(statementOwnerships.id, statementRow.statementOwnershipId))
		)[0];
		const balances = await db
			.select()
			.from(statementBalances)
			.where(eq(statementBalances.statementId, statementIdNum));
		const linked = await db
			.select({ transaction: transactions })
			.from(transactionStatements)
			.innerJoin(
				transactions,
				eq(transactions.id, transactionStatements.transactionId),
			)
			.where(eq(transactionStatements.statementId, statementIdNum))
			.orderBy(desc(transactions.transactionDate));
		const linkedTransactions = linked.map((row) => row.transaction);

		const previousStatement = (
			await db
				.select({ statementDate: statements.statementDate })
				.from(statements)
				.where(
					and(
						eq(statements.userId, statementRow.userId),
						eq(
							statements.statementOwnershipId,
							statementRow.statementOwnershipId,
						),
						lt(statements.statementDate, statementRow.statementDate),
					),
				)
				.orderBy(desc(statements.statementDate))
				.limit(1)
		)[0];
		const explicitPeriodStart =
			balances[0]?.periodStart ?? previousStatement?.statementDate ?? null;
		const earliestLinked = linkedTransactions[0]
			? linkedTransactions.reduce(
					(earliest, txn) =>
						txn.transactionDate < earliest ? txn.transactionDate : earliest,
					linkedTransactions[0].transactionDate,
				)
			: undefined;
		const periodStart = explicitPeriodStart ?? earliestLinked ?? null;

		// Transactions with no statement link are treated as manually added. Show
		// the ones inside this statement's card/account period so they can explain
		// any balance difference.
		const entityFilter = ownership?.cardId
			? eq(transactions.cardId, ownership.cardId)
			: ownership?.accountId
				? eq(transactions.accountId, ownership.accountId)
				: undefined;
		let unlinkedTransactions: (typeof transactions.$inferSelect)[] = [];
		if (entityFilter) {
			const unlinkedFilters = [
				eq(transactions.userId, statementRow.userId),
				entityFilter,
				lte(transactions.transactionDate, statementRow.statementDate),
				sql`not exists (select 1 from transaction_statements ts where ts.transaction_id = ${transactions.id})`,
			];
			if (explicitPeriodStart) {
				unlinkedFilters.push(
					gt(transactions.transactionDate, explicitPeriodStart),
				);
			} else if (earliestLinked) {
				unlinkedFilters.push(gte(transactions.transactionDate, earliestLinked));
			}
			unlinkedTransactions = await db
				.select()
				.from(transactions)
				.where(and(...unlinkedFilters))
				.orderBy(desc(transactions.transactionDate));
		}

		const reconciliations = balances.map((balance) => {
			const matchesCard = (transaction: typeof transactions.$inferSelect) =>
				balance.cardId === null || transaction.cardId === balance.cardId;
			return buildStatementReconciliation({
				balance,
				linkedTransactions: linkedTransactions.filter(matchesCard),
				unlinkedTransactions: unlinkedTransactions.filter(matchesCard),
				periodStart: explicitPeriodStart,
				periodEnd: statementRow.statementDate,
			});
		});

		return c.json({
			data: {
				...statementRow,
				ownership: ownership ?? null,
				balances,
				reconciliations,
				period: { start: periodStart, end: statementRow.statementDate },
				transactions: linkedTransactions,
				unlinkedTransactions,
			},
		});
	})
	.delete("/:statementId", async (c) => {
		const { statementId } = c.req.param();
		const statementIdNum = parseInt(statementId, 10);
		db.transaction((tx) => {
			// Holdings and balance checks are snapshots of this statement. Linked
			// transactions stay in the ledger as unlinked/manual entries.
			tx.delete(holdings).where(eq(holdings.statementId, statementIdNum)).all();
			tx.delete(transactionStatements)
				.where(eq(transactionStatements.statementId, statementIdNum))
				.all();
			tx.delete(statementBalances)
				.where(eq(statementBalances.statementId, statementIdNum))
				.all();
			tx.delete(statements).where(eq(statements.id, statementIdNum)).all();
		});
		return c.text(`Deleted statement with id ${statementId}`);
	});
