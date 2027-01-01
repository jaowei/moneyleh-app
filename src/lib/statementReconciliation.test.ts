import { describe, expect, test } from "bun:test";
import {
	buildStatementReconciliation,
	type ReconciliationTransaction,
} from "./statementReconciliation.ts";

const txn = (
	id: number,
	amount: number,
	overrides: Partial<ReconciliationTransaction> = {},
): ReconciliationTransaction => ({
	id,
	transactionDate: "2026-08-10T00:00:00.000Z",
	description: `txn-${id}`,
	currency: "SGD",
	amount,
	...overrides,
});

const balance = {
	cardName: "test-card",
	currency: "SGD",
	openingBalance: 100,
	closingBalance: 150,
};

describe("statement reconciliation", () => {
	test("balances when stored transactions match closing minus opening", () => {
		const result = buildStatementReconciliation({
			balance,
			linkedTransactions: [txn(1, -100), txn(2, 50)],
			unlinkedTransactions: [],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(result.status).toBe("balanced");
		expect(result.difference).toBe(0);
		expect(result.candidates).toHaveLength(0);
	});

	test("flags manually added transaction that explains the difference", () => {
		const result = buildStatementReconciliation({
			balance,
			linkedTransactions: [txn(1, -50)],
			unlinkedTransactions: [txn(2, -20, { description: "manual" })],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(result.status).toBe("mismatch");
		expect(result.difference).toBe(20);
		expect(result.unlinkedTotal).toBe(20);
		expect(result.candidates).toHaveLength(1);
		expect(result.candidates[0]).toMatchObject({
			transactionId: 2,
			kind: "unlinked",
			improvement: 20,
			differenceAfterRemoval: 0,
		});
	});

	test("flags duplicate and prefers the linked transaction as original", () => {
		const duplicate = {
			transactionDate: "2026-08-11T00:00:00.000Z",
			description: "same",
			amount: -50,
		};
		const result = buildStatementReconciliation({
			balance: { ...balance, openingBalance: 0, closingBalance: 50 },
			linkedTransactions: [txn(2, -50, duplicate)],
			unlinkedTransactions: [txn(1, -50, duplicate)],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(result.difference).toBe(50);
		expect(result.candidates).toHaveLength(1);
		expect(result.candidates[0]).toMatchObject({
			transactionId: 1,
			kind: "duplicate",
			improvement: 50,
		});
	});

	test("flags linked transaction dated outside the statement period", () => {
		const result = buildStatementReconciliation({
			balance: { ...balance, openingBalance: 0, closingBalance: 0 },
			linkedTransactions: [
				txn(1, -50, { transactionDate: "2026-08-25T00:00:00.000Z" }),
			],
			unlinkedTransactions: [],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(result.difference).toBe(50);
		expect(result.candidates[0]?.kind).toBe("outsidePeriod");
	});

	test("uses account sign convention where deposits are positive", () => {
		const accountBalance = {
			...balance,
			cardId: null,
			accountId: 3,
			openingBalance: 100,
			closingBalance: 150,
		};
		const result = buildStatementReconciliation({
			balance: accountBalance,
			linkedTransactions: [txn(1, 50)],
			unlinkedTransactions: [txn(2, 20, { description: "manual deposit" })],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(result.difference).toBe(20);
		expect(result.unlinkedTotal).toBe(20);
		expect(result.candidates[0]).toMatchObject({
			transactionId: 2,
			netChange: 20,
			improvement: 20,
			differenceAfterRemoval: 0,
		});
	});

	test("ignores other currencies and is not checkable without both balances", () => {
		const otherCurrency = buildStatementReconciliation({
			balance,
			linkedTransactions: [txn(1, -100), txn(2, -50, { currency: "USD" })],
			unlinkedTransactions: [],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(otherCurrency.linkedTotal).toBe(100);

		const missingOpening = buildStatementReconciliation({
			balance: { ...balance, openingBalance: null },
			linkedTransactions: [],
			unlinkedTransactions: [],
			periodStart: null,
			periodEnd: "2026-08-20T00:00:00.000Z",
		});
		expect(missingOpening.status).toBe("notCheckable");
		expect(missingOpening.difference).toBeNull();
	});
});
