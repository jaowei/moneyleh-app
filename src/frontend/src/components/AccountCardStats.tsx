import { toLocaleDateString } from "../lib/date-utils";
import { currencyFormatter } from "../lib/text-utils";

interface AccountCardStatsProps {
	numTransactions: number;
	currentBalance: Record<string, number>;
	latestTransactionDate?: string;
	/** What the sum actually is: imported transactions, not the bank's balance. */
	balanceLabel?: string;
	balanceHint?: string;
}

export const AccountCardStats = ({
	numTransactions,
	currentBalance,
	latestTransactionDate,
	balanceLabel = "Net movement",
	balanceHint,
}: AccountCardStatsProps) => {
	return (
		<div className="bg-base-100 border-base-300 border rounded-sm">
			<table className="table table-sm">
				<thead className="bg-base-300">
					<tr>
						<th>Total transactions</th>
						<th>Latest transaction</th>
						<th className="text-right">{balanceLabel}</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td className="tabular-nums">{numTransactions}</td>
						<td>
							{latestTransactionDate
								? toLocaleDateString(latestTransactionDate)
								: "N/A"}
						</td>
						<td className="text-right tabular-nums">
							{Object.entries(currentBalance).map(([curr, value]) => (
								<div key={curr} className="text-base-content text-sm font-bold">
									{curr} {currencyFormatter(value, curr)}
								</div>
							))}
						</td>
					</tr>
				</tbody>
			</table>
			{balanceHint && (
				<p className="px-3 py-1 text-xs opacity-60">{balanceHint}</p>
			)}
		</div>
	);
};
