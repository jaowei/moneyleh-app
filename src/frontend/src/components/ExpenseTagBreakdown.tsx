import { useState } from "react";
import type { DashboardRes } from "../lib/backend-clients";
import { toMonthLabel } from "../lib/date-utils";
import { currencyFormatter } from "../lib/text-utils";
import { virtualWindow } from "../lib/virtual-window";

// Fixed row height keeps the windowing math exact; long names truncate.
const ROW_HEIGHT = 36;
const VIEWPORT_HEIGHT = 256;
const HEADER_HEIGHT = 32;
const OVERSCAN = 6;

const formatShare = (pct: number) =>
	pct > 0 && pct < 0.05 ? "<0.1%" : `${pct.toFixed(1)}%`;

export const ExpenseTagBreakdown = ({
	expensesByTag,
	period,
}: {
	expensesByTag: DashboardRes["expensesByTag"];
	period: DashboardRes["tagPeriod"];
}) => {
	const [scrollTop, setScrollTop] = useState(0);

	const currencyTotals = new Map<string, number>();
	for (const row of expensesByTag) {
		currencyTotals.set(
			row.currency,
			(currencyTotals.get(row.currency) ?? 0) + row.total,
		);
	}

	const rows = expensesByTag.map((row) => {
		const total = currencyTotals.get(row.currency) ?? 0;
		return { ...row, pct: total > 0 ? (row.total / total) * 100 : 0 };
	});

	const currencies = [...currencyTotals.keys()].sort((a, b) => {
		if (a === b) return 0;
		if (a === "SGD") return -1;
		if (b === "SGD") return 1;
		return a.localeCompare(b);
	});

	const multiCurrency = currencies.length > 1;
	const columnCount = multiCurrency ? 4 : 3;

	const { start, end } = virtualWindow(scrollTop, rows.length, {
		rowHeight: ROW_HEIGHT,
		viewportHeight: VIEWPORT_HEIGHT,
		headerHeight: HEADER_HEIGHT,
		overscan: OVERSCAN,
	});
	const visible = rows.slice(start, end);

	return (
		<div className="rounded-box border border-base-content/5 bg-base-100 p-4">
			<div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
				<h2 className="font-bold">Spending by tag</h2>
				<span className="text-xs text-base-content/60">
					{toMonthLabel(period.from)} to {toMonthLabel(period.to)}
				</span>
			</div>

			{currencies.length ? (
				<>
					<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm mb-2">
						{currencies.map((currency) => (
							<span key={currency}>
								<span className="font-semibold">{currency}</span>{" "}
								<span className="tabular-nums text-base-content/70">
									{currencyFormatter(
										currencyTotals.get(currency) ?? 0,
										currency,
									)}
								</span>
							</span>
						))}
					</div>

					<div
						className="h-64 overflow-y-auto"
						onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
					>
						<table
							className="table table-sm table-fixed table-pin-rows w-full"
							aria-rowcount={rows.length + 1}
						>
							<colgroup>
								<col />
								{multiCurrency && <col className="w-16" />}
								<col className="w-32" />
								<col className="w-40" />
							</colgroup>
							<thead>
								<tr>
									<th>Tag</th>
									{multiCurrency && <th>Currency</th>}
									<th className="text-right">Amount</th>
									<th className="text-right">Share</th>
								</tr>
							</thead>
							<tbody>
								{start > 0 && (
									<tr>
										<td
											colSpan={columnCount}
											style={{ height: start * ROW_HEIGHT, padding: 0 }}
										/>
									</tr>
								)}
								{visible.map((row, index) => (
									<tr
										key={`${row.currency}:${row.tagId ?? row.tag ?? "untagged"}`}
										aria-rowindex={start + index + 2}
										style={{ height: ROW_HEIGHT }}
									>
										<td className="truncate" title={row.tag ?? "Untagged"}>
											{row.tag ?? "Untagged"}
										</td>
										{multiCurrency && (
											<td className="text-base-content/70">{row.currency}</td>
										)}
										<td className="text-right font-mono tabular-nums">
											{currencyFormatter(row.total, row.currency)}
										</td>
										<td className="py-0 text-right">
											<div className="flex items-center justify-end gap-2">
												<progress
													aria-hidden="true"
													className="progress progress-primary w-16"
													value={row.pct}
													max={100}
												/>
												<span className="w-14 tabular-nums">
													{formatShare(row.pct)}
												</span>
											</div>
										</td>
									</tr>
								))}
								{end < rows.length && (
									<tr>
										<td
											colSpan={columnCount}
											style={{
												height: (rows.length - end) * ROW_HEIGHT,
												padding: 0,
											}}
										/>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</>
			) : (
				<p className="text-sm text-base-content/60">
					No tagged spending in this period.
				</p>
			)}
		</div>
	);
};
