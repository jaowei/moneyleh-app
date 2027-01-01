import type { TransactionsInsertSchema } from "../../db/schema.ts";
import type { StatementBalance } from "./pdf.type.ts";

const round2 = (value: number) => {
	const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
	return rounded === 0 ? 0 : rounded;
};

export const parseBalanceAmount = (text: string | undefined) => {
	if (!text) return undefined;
	const compact = text.replaceAll(",", "").replaceAll("$", "").trim();
	const isCredit = /\bCR\b/i.test(compact) || compact.startsWith("(");
	const match = compact.match(/-?\d+(?:\.\d+)?/);
	if (!match) return undefined;
	const value = Number(match[0]);
	if (!Number.isFinite(value)) return undefined;
	return round2(isCredit ? -Math.abs(value) : value);
};

export const buildStatementBalance = ({
	currency,
	openingBalance,
	closingBalance,
	transactions,
	// Card transactions store charges as negative; account statements store
	// deposits as positive. This multiplier turns an amount into balance change.
	netMovementSign = -1,
}: {
	currency: string;
	openingBalance: number | null | undefined;
	closingBalance: number | null | undefined;
	transactions: TransactionsInsertSchema[];
	netMovementSign?: 1 | -1;
}): StatementBalance => {
	const opening = openingBalance ?? null;
	const closing = closingBalance ?? null;
	const parsedTotal = round2(
		transactions
			.filter((transaction) => transaction.currency === currency)
			.reduce(
				(sum, transaction) =>
					sum +
					(Number.isFinite(transaction.amount)
						? transaction.amount * netMovementSign
						: 0),
				0,
			),
	);
	if (opening === null || closing === null) {
		return {
			currency,
			openingBalance: opening,
			closingBalance: closing,
			parsedTotal,
			difference: null,
			status: "notCheckable",
		};
	}
	const difference = round2(parsedTotal - (closing - opening));
	return {
		currency,
		openingBalance: opening,
		closingBalance: closing,
		parsedTotal,
		difference,
		status: Math.abs(difference) <= 0.01 ? "balanced" : "mismatch",
	};
};
