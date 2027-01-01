import { currencyFormatter } from "../lib/text-utils.ts";

export interface StatementBalanceView {
	currency: string;
	openingBalance: number | null;
	closingBalance: number | null;
	parsedTotal: number;
	difference: number | null;
	status: "balanced" | "mismatch" | "notCheckable";
}

export const StatementBalanceBadge = ({
	balance,
}: {
	balance: StatementBalanceView;
}) => {
	if (balance.status === "balanced") {
		return (
			<span
				className="badge badge-success badge-sm"
				title="Parsed transactions match closing minus opening balance"
			>
				Balanced
			</span>
		);
	}
	if (balance.status === "mismatch" && balance.difference !== null) {
		return (
			<span
				className="badge badge-warning badge-sm"
				title="Parsed transactions do not match closing minus opening balance"
			>
				Off by{" "}
				{currencyFormatter(Math.abs(balance.difference), balance.currency)}
			</span>
		);
	}
	return (
		<span
			className="badge badge-ghost badge-sm"
			title="Statement did not print both opening and closing balances"
		>
			Balance not checkable
		</span>
	);
};

export const formatStatementBalance = (
	value: number | null,
	currency: string,
) => (value === null ? "—" : currencyFormatter(value, currency));
