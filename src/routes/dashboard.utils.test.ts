import { describe, expect, test } from "bun:test";
import {
	aggregateExpensesByTag,
	aggregateMonthlyExpenses,
	type ExpenseTransactionRow,
	matchCardRepayments,
} from "./dashboard.utils.ts";

const row = (
	overrides: Partial<ExpenseTransactionRow> &
		Pick<ExpenseTransactionRow, "id" | "transactionDate" | "amount">,
): ExpenseTransactionRow => ({
	currency: "SGD",
	accountId: 1,
	cardId: null,
	tagId: null,
	tag: null,
	...overrides,
});

describe("dashboard.utils: matchCardRepayments", () => {
	test("matches a bank debit to the card credit that repays it", () => {
		const matched = matchCardRepayments([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -100 }),
			row({
				id: 2,
				transactionDate: "2026-09-12T00:00:00.000Z",
				amount: 100,
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([1]);
	});

	test("does not match a card purchase against a payment on the same card", () => {
		const matched = matchCardRepayments([
			row({
				id: 1,
				transactionDate: "2026-09-10T00:00:00.000Z",
				amount: -100,
				accountId: null,
				cardId: 7,
			}),
			row({
				id: 2,
				transactionDate: "2026-09-12T00:00:00.000Z",
				amount: 100,
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([]);
	});

	test("does not match an account-to-account transfer", () => {
		const matched = matchCardRepayments([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -500 }),
			row({
				id: 2,
				transactionDate: "2026-09-10T00:00:00.000Z",
				amount: 500,
				accountId: 2,
			}),
		]);
		expect([...matched]).toEqual([]);
	});

	test("ignores a card credit outside the seven day window", () => {
		const matched = matchCardRepayments([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -100 }),
			row({
				id: 2,
				transactionDate: "2026-09-18T00:00:00.000Z",
				amount: 100,
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([]);
	});

	test("ignores a card credit for a different amount or currency", () => {
		const matched = matchCardRepayments([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -100 }),
			row({
				id: 2,
				transactionDate: "2026-09-11T00:00:00.000Z",
				amount: 100.01,
				accountId: null,
				cardId: 7,
			}),
			row({
				id: 3,
				transactionDate: "2026-09-11T00:00:00.000Z",
				amount: 100,
				currency: "USD",
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([]);
	});

	test("consumes a card credit once so two debits cannot both match it", () => {
		const matched = matchCardRepayments([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -100 }),
			row({ id: 2, transactionDate: "2026-09-11T00:00:00.000Z", amount: -100 }),
			row({
				id: 3,
				transactionDate: "2026-09-11T00:00:00.000Z",
				amount: 100,
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([1]);
	});

	test("dedupes rows repeated by the tag join", () => {
		const debit = row({
			id: 1,
			transactionDate: "2026-09-10T00:00:00.000Z",
			amount: -100,
			tagId: 4,
			tag: "dining",
		});
		const matched = matchCardRepayments([
			debit,
			{ ...debit, tagId: 5, tag: "family" },
			row({
				id: 2,
				transactionDate: "2026-09-11T00:00:00.000Z",
				amount: 100,
				accountId: null,
				cardId: 7,
			}),
		]);
		expect([...matched]).toEqual([1]);
	});
});

describe("dashboard.utils: aggregateMonthlyExpenses", () => {
	test("groups spending by month and currency, ignoring income", () => {
		const totals = aggregateMonthlyExpenses([
			row({ id: 1, transactionDate: "2026-09-10T00:00:00.000Z", amount: -100 }),
			row({
				id: 2,
				transactionDate: "2026-09-20T00:00:00.000Z",
				amount: -25.5,
			}),
			row({ id: 3, transactionDate: "2026-09-05T00:00:00.000Z", amount: 2000 }),
			row({
				id: 4,
				transactionDate: "2026-09-11T00:00:00.000Z",
				amount: -40,
				currency: "USD",
			}),
			row({ id: 5, transactionDate: "2026-10-01T00:00:00.000Z", amount: -10 }),
		]);

		expect(totals).toEqual([
			{ month: "2026-09", currency: "SGD", total: 125.5 },
			{ month: "2026-09", currency: "USD", total: 40 },
			{ month: "2026-10", currency: "SGD", total: 10 },
		]);
	});

	test("skips excluded card repayments", () => {
		const totals = aggregateMonthlyExpenses(
			[
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -100,
				}),
				row({
					id: 2,
					transactionDate: "2026-09-11T00:00:00.000Z",
					amount: -20,
				}),
			],
			new Set([1]),
		);
		expect(totals).toEqual([{ month: "2026-09", currency: "SGD", total: 20 }]);
	});

	test("counts a transaction once even when it is joined to two tags", () => {
		const totals = aggregateMonthlyExpenses([
			row({
				id: 1,
				transactionDate: "2026-09-10T00:00:00.000Z",
				amount: -100,
				tagId: 1,
				tag: "dining",
			}),
			row({
				id: 1,
				transactionDate: "2026-09-10T00:00:00.000Z",
				amount: -100,
				tagId: 2,
				tag: "family",
			}),
		]);
		expect(totals).toEqual([{ month: "2026-09", currency: "SGD", total: 100 }]);
	});

	test("returns an empty list when there is no spending", () => {
		expect(
			aggregateMonthlyExpenses([
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: 2000,
				}),
			]),
		).toEqual([]);
	});
});

describe("dashboard.utils: aggregateExpensesByTag", () => {
	const sinceMonth = "2026-09";

	test("splits a multi-tag transaction evenly and buckets untagged spending", () => {
		const totals = aggregateExpensesByTag(
			[
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -100,
					tagId: 1,
					tag: "dining",
				}),
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -100,
					tagId: 2,
					tag: "family",
				}),
				row({
					id: 2,
					transactionDate: "2026-09-12T00:00:00.000Z",
					amount: -30,
				}),
			],
			sinceMonth,
		);

		expect(totals).toEqual([
			{ tagId: 1, tag: "dining", currency: "SGD", total: 50 },
			{ tagId: 2, tag: "family", currency: "SGD", total: 50 },
			{ tagId: null, tag: null, currency: "SGD", total: 30 },
		]);
	});

	test("drops spending before the first month in the window", () => {
		const totals = aggregateExpensesByTag(
			[
				row({
					id: 1,
					transactionDate: "2026-08-31T23:59:59.000Z",
					amount: -500,
					tagId: 1,
					tag: "dining",
				}),
				row({
					id: 2,
					transactionDate: "2026-09-01T00:00:00.000Z",
					amount: -20,
					tagId: 1,
					tag: "dining",
				}),
			],
			sinceMonth,
		);

		expect(totals).toEqual([
			{ tagId: 1, tag: "dining", currency: "SGD", total: 20 },
		]);
	});

	test("skips excluded card repayments", () => {
		const totals = aggregateExpensesByTag(
			[
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -100,
					tagId: 1,
					tag: "dining",
				}),
				row({
					id: 2,
					transactionDate: "2026-09-11T00:00:00.000Z",
					amount: -25,
				}),
			],
			sinceMonth,
			new Set([1]),
		);

		expect(totals).toEqual([
			{ tagId: null, tag: null, currency: "SGD", total: 25 },
		]);
	});

	test("groups each currency separately and sorts by spend", () => {
		const totals = aggregateExpensesByTag(
			[
				row({
					id: 1,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -20,
					tagId: 1,
					tag: "dining",
				}),
				row({
					id: 2,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -90,
					tagId: 2,
					tag: "groceries",
				}),
				row({
					id: 3,
					transactionDate: "2026-09-10T00:00:00.000Z",
					amount: -15,
					currency: "USD",
					tagId: 1,
					tag: "dining",
				}),
			],
			sinceMonth,
		);

		expect(totals).toEqual([
			{ tagId: 2, tag: "groceries", currency: "SGD", total: 90 },
			{ tagId: 1, tag: "dining", currency: "SGD", total: 20 },
			{ tagId: 1, tag: "dining", currency: "USD", total: 15 },
		]);
	});
});
