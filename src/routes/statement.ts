import { desc, eq } from "drizzle-orm";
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

		return c.json({
			data: {
				...statementRow,
				ownership: ownership ?? null,
				balances,
				transactions: linked.map((row) => row.transaction),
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
