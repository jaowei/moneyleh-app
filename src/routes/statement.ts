import { and, desc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import z from "zod";
import { db } from "../db/db";
import {
	holdings,
	statementBalances,
	statementOwnerships,
	statements,
	transactionStatements,
	transactions,
} from "../db/schema";
import { zodValidator } from "../lib/middleware/zod-validator";
import { pdfParser } from "../lib/pdf/pdf";
import type { StatementBalance } from "../lib/pdf/pdf.type";
import { buildStatementReconciliation } from "../lib/statementReconciliation";
import { assertSelfAccess } from "./route.utils";
import { upsertStatementBalance } from "./statementBalance.utils";
import { getEntityFromParsedNames } from "./ui.utils";

const statementRecheckPayloadZ = z.object({
	file: z
		.file()
		.mime(["application/pdf"])
		.min(1000)
		.max(600 * 1000),
});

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
			const matchesEntity = (transaction: typeof transactions.$inferSelect) =>
				balance.cardId !== null
					? transaction.cardId === balance.cardId
					: balance.accountId !== null
						? transaction.accountId === balance.accountId
						: true;
			return buildStatementReconciliation({
				balance,
				linkedTransactions: linkedTransactions.filter(matchesEntity),
				unlinkedTransactions: unlinkedTransactions.filter(matchesEntity),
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
	.post(
		"/:statementId/recheck",
		zodValidator("form", statementRecheckPayloadZ),
		async (c) => {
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
			if (!ownership?.cardId && !ownership?.accountId) {
				throw new HTTPException(400, {
					message:
						"Only statements linked to a card or account can be backfilled",
				});
			}
			const { file } = c.req.valid("form");
			const parsed = await pdfParser(file, statementRow.userId);
			if (parsed.data.statementDate !== statementRow.statementDate) {
				throw new HTTPException(400, {
					message: `PDF statement date ${parsed.data.statementDate} does not match saved statement date ${statementRow.statementDate}`,
				});
			}

			let matchedEntity:
				| {
						entityName: string;
						cardId?: number;
						accountId?: number;
						balance: StatementBalance;
				  }
				| undefined;
			if (ownership.cardId) {
				if (parsed.data.type !== "card") {
					throw new HTTPException(400, {
						message: "PDF is not a credit card statement",
					});
				}
				for (const [parsedCardName, cardData] of Object.entries(
					parsed.data.cards,
				)) {
					const resolved = await getEntityFromParsedNames(
						parsedCardName,
						parsed.companyName,
						"card",
					);
					if (
						resolved.found &&
						(resolved.linkId === statementRow.statementOwnershipId ||
							resolved.entityId === ownership.cardId)
					) {
						matchedEntity = {
							entityName: resolved.name,
							cardId: resolved.entityId,
							balance: cardData.balance,
						};
						break;
					}
				}
			} else if (ownership.accountId) {
				if (!("accounts" in parsed.data)) {
					throw new HTTPException(400, {
						message: "PDF does not contain account balances",
					});
				}
				for (const [parsedAccountName, accountData] of Object.entries(
					parsed.data.accounts,
				)) {
					const resolved = await getEntityFromParsedNames(
						parsedAccountName,
						parsed.companyName,
						"account",
					);
					if (
						resolved.found &&
						(resolved.linkId === statementRow.statementOwnershipId ||
							resolved.entityId === ownership.accountId)
					) {
						matchedEntity = {
							entityName: resolved.name,
							accountId: resolved.entityId,
							balance: accountData.balance,
						};
						break;
					}
				}
			}
			if (!matchedEntity) {
				throw new HTTPException(400, {
					message:
						"Could not find the account or card for this statement in the PDF",
				});
			}

			db.transaction((tx) => {
				upsertStatementBalance(tx, {
					statementId: statementIdNum,
					statementDate: statementRow.statementDate,
					cardId: matchedEntity.cardId,
					accountId: matchedEntity.accountId,
					entityName: matchedEntity.entityName,
					balance: matchedEntity.balance,
				});
			});
			return c.json({
				data: {
					statementId: statementIdNum,
					entityName: matchedEntity.entityName,
					balance: matchedEntity.balance,
				},
			});
		},
	)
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
