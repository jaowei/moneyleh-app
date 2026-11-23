/**
 * One row of a user's transactions left-joined to its tags. A transaction with
 * two tags appears twice (once per tag); callers can pass duplicate rows and
 * the helpers below dedupe by transaction id.
 *
 * shortcut: same-card refunds and account-to-account transfers are still
 * counted as spending. Extend the matcher if either becomes a problem.
 */
export type ExpenseTransactionRow = {
	id: number;
	transactionDate: string;
	currency: string;
	amount: number;
	accountId: number | null;
	cardId: number | null;
	tagId: number | null;
	tag: string | null;
};

export type MonthlyExpenseTotal = {
	month: string;
	currency: string;
	total: number;
};

export type TagExpenseTotal = {
	tagId: number | null;
	tag: string | null;
	currency: string;
	total: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
// The bank debit and the card credit are printed on separate statements, so
// allow them to land a few days apart.
const CARD_REPAYMENT_WINDOW_DAYS = 7;

const roundMoney = (value: number) => Math.round(value * 100) / 100;

const monthOf = (transactionDate: string) => transactionDate.slice(0, 7);

const uniqueTransactions = (rows: ExpenseTransactionRow[]) => [
	...new Map(rows.map((row) => [row.id, row])).values(),
];

const withinWindow = (a: string, b: string) => {
	const diff = Math.abs(Date.parse(a) - Date.parse(b));
	return Number.isFinite(diff) && diff <= CARD_REPAYMENT_WINDOW_DAYS * DAY_MS;
};

/**
 * Returns the ids of account debits that are really a credit card repayment:
 * a positive transaction on a card, same currency and amount, within a week.
 * Only account debits can be excluded, so a card purchase can never be
 * cancelled by a same-amount payment on the same card.
 */
export const matchCardRepayments = (
	rows: ExpenseTransactionRow[],
): Set<number> => {
	const txns = uniqueTransactions(rows);
	const cardCredits = txns.filter(
		(txn) => txn.cardId !== null && txn.amount > 0,
	);
	const usedCreditIds = new Set<number>();
	const matched = new Set<number>();

	const accountDebits = txns
		.filter(
			(txn) => txn.accountId !== null && txn.cardId === null && txn.amount < 0,
		)
		.sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));

	for (const debit of accountDebits) {
		const credit = cardCredits.find(
			(candidate) =>
				!usedCreditIds.has(candidate.id) &&
				candidate.currency === debit.currency &&
				Math.abs(candidate.amount + debit.amount) < 0.005 &&
				withinWindow(debit.transactionDate, candidate.transactionDate),
		);
		if (credit) {
			usedCreditIds.add(credit.id);
			matched.add(debit.id);
		}
	}

	return matched;
};

/** Spending (negative amounts) grouped by calendar month and currency. */
export const aggregateMonthlyExpenses = (
	rows: ExpenseTransactionRow[],
	excluded: Set<number> = new Set(),
): MonthlyExpenseTotal[] => {
	const totals = new Map<string, MonthlyExpenseTotal>();

	for (const txn of uniqueTransactions(rows)) {
		if (txn.amount >= 0 || excluded.has(txn.id)) continue;
		const month = monthOf(txn.transactionDate);
		const key = `${month}:${txn.currency}`;
		const entry = totals.get(key);
		if (entry) {
			entry.total += -txn.amount;
		} else {
			totals.set(key, { month, currency: txn.currency, total: -txn.amount });
		}
	}

	return [...totals.values()]
		.map((entry) => ({ ...entry, total: roundMoney(entry.total) }))
		.sort(
			(a, b) =>
				a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency),
		);
};

/**
 * Spending since `sinceMonth` (inclusive, `YYYY-MM`) grouped by tag and
 * currency. A transaction with several tags splits its amount evenly so the
 * tag totals add back up to the spent total; untagged spending is returned
 * with a null tag.
 */
export const aggregateExpensesByTag = (
	rows: ExpenseTransactionRow[],
	sinceMonth: string,
	excluded: Set<number> = new Set(),
): TagExpenseTotal[] => {
	const byTransaction = new Map<
		number,
		{ txn: ExpenseTransactionRow; tags: Map<number, string> }
	>();

	for (const row of rows) {
		let entry = byTransaction.get(row.id);
		if (!entry) {
			entry = { txn: row, tags: new Map() };
			byTransaction.set(row.id, entry);
		}
		if (row.tagId !== null) entry.tags.set(row.tagId, row.tag ?? "");
	}

	const totals = new Map<string, TagExpenseTotal>();

	for (const { txn, tags } of byTransaction.values()) {
		if (
			txn.amount >= 0 ||
			excluded.has(txn.id) ||
			monthOf(txn.transactionDate) < sinceMonth
		) {
			continue;
		}
		const shares: [number | null, string | null][] = tags.size
			? [...tags.entries()]
			: [[null, null]];
		const share = -txn.amount / shares.length;

		for (const [tagId, tag] of shares) {
			const key = `${tagId ?? "untagged"}:${txn.currency}`;
			const entry = totals.get(key);
			if (entry) {
				entry.total += share;
			} else {
				totals.set(key, { tagId, tag, currency: txn.currency, total: share });
			}
		}
	}

	return [...totals.values()]
		.map((entry) => ({ ...entry, total: roundMoney(entry.total) }))
		.sort(
			(a, b) =>
				a.currency.localeCompare(b.currency) ||
				b.total - a.total ||
				(a.tag ?? "").localeCompare(b.tag ?? ""),
		);
};
