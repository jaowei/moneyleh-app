import { describe, expect, test } from "bun:test";
import type { TransactionsInsertSchema } from "../../db/schema.ts";
import {
	buildStatementBalance,
	parseBalanceAmount,
} from "./statementBalance.ts";

const txn = (amount: number, currency = "SGD"): TransactionsInsertSchema => ({
	transactionDate: "2025-09-01T00:00:00.000Z",
	description: "test",
	currency,
	amount,
	userId: "test",
});

describe("statement balance", () => {
	test("balances charges and payments against closing minus opening", () => {
		expect(
			buildStatementBalance({
				currency: "SGD",
				openingBalance: 100,
				closingBalance: 150,
				transactions: [txn(-100), txn(50)],
			}),
		).toEqual({
			currency: "SGD",
			openingBalance: 100,
			closingBalance: 150,
			parsedTotal: 50,
			difference: 0,
			status: "balanced",
		});
	});

	test("reports mismatch difference", () => {
		const balance = buildStatementBalance({
			currency: "SGD",
			openingBalance: 100,
			closingBalance: 200,
			transactions: [txn(-90)],
		});
		expect(balance.difference).toBe(-10);
		expect(balance.status).toBe("mismatch");
	});

	test("not checkable when opening or closing is missing", () => {
		expect(
			buildStatementBalance({
				currency: "SGD",
				openingBalance: null,
				closingBalance: 100,
				transactions: [txn(-100)],
			}).status,
		).toBe("notCheckable");
	});

	test("only sums transactions in the card currency", () => {
		const balance = buildStatementBalance({
			currency: "SGD",
			openingBalance: 0,
			closingBalance: 100,
			transactions: [txn(-100), txn(-50, "USD")],
		});
		expect(balance.parsedTotal).toBe(100);
		expect(balance.status).toBe("balanced");
	});

	test("parses printed balances including credits", () => {
		expect(parseBalanceAmount(" 1,001.57 ")).toBe(1001.57);
		expect(parseBalanceAmount("40.82 CR")).toBe(-40.82);
	});
});
