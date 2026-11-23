import {
	CategoryScale,
	Chart as ChartJS,
	LinearScale,
	LineController,
	LineElement,
	PointElement,
	Tooltip,
} from "chart.js";
import { Chart } from "react-chartjs-2";
import type { DashboardRes } from "../lib/backend-clients";
import { getDaisyColor } from "../lib/chart-utils";
import { toMonthLabel } from "../lib/date-utils";
import { currencyFormatter } from "../lib/text-utils";

ChartJS.register(
	CategoryScale,
	LinearScale,
	PointElement,
	LineElement,
	LineController,
	Tooltip,
);

type MonthlyExpense = DashboardRes["monthlyExpenses"][number];

const groupByCurrency = (rows: MonthlyExpense[]) => {
	const byCurrency = new Map<string, Map<string, number>>();
	for (const row of rows) {
		const forCurrency =
			byCurrency.get(row.currency) ?? new Map<string, number>();
		forCurrency.set(row.month, row.total);
		byCurrency.set(row.currency, forCurrency);
	}
	return byCurrency;
};

export const MonthlyExpenseChart = ({
	monthlyExpenses,
}: {
	monthlyExpenses: DashboardRes["monthlyExpenses"];
}) => {
	const months = [...new Set(monthlyExpenses.map((row) => row.month))].sort();
	const byCurrency = groupByCurrency(monthlyExpenses);
	const currencies = [...byCurrency.keys()].sort((a, b) => {
		if (a === b) return 0;
		if (a === "SGD") return -1;
		if (b === "SGD") return 1;
		return a.localeCompare(b);
	});

	return (
		<div className="rounded-box border border-base-content/5 bg-base-100 p-4">
			<h2 className="font-bold mb-3">Monthly expenses</h2>
			{months.length ? (
				<div className="flex flex-col gap-4">
					{currencies.map((currency) => {
						const totalsByMonth = byCurrency.get(currency);
						return (
							<div key={currency} className="flex flex-col gap-1">
								<h3 className="text-sm font-semibold">{currency}</h3>
								<div className="relative h-64">
									<Chart
										type="line"
										data={{
											labels: months.map(toMonthLabel),
											datasets: [
												{
													label: `Spending (${currency})`,
													data: months.map(
														(month) => totalsByMonth?.get(month) ?? 0,
													),
													borderColor: getDaisyColor("--color-primary"),
													backgroundColor: getDaisyColor("--color-primary"),
													borderWidth: 2,
													pointRadius: 2,
													tension: 0.25,
												},
											],
										}}
										options={{
											responsive: true,
											maintainAspectRatio: false,
											plugins: {
												legend: { display: false },
												tooltip: {
													callbacks: {
														label: (item) =>
															currencyFormatter(
																Number(item.parsed.y),
																currency,
															),
													},
												},
											},
											scales: {
												y: {
													beginAtZero: true,
													grid: { color: getDaisyColor("--color-base-300") },
													ticks: {
														color: getDaisyColor("--color-base-content"),
													},
												},
												x: {
													grid: { display: false },
													ticks: {
														color: getDaisyColor("--color-base-content"),
													},
												},
											},
										}}
									/>
								</div>
							</div>
						);
					})}
				</div>
			) : (
				<p className="text-sm text-base-content/60">
					No spending recorded yet.
				</p>
			)}
		</div>
	);
};
