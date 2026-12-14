import {
	BarController,
	BarElement,
	CategoryScale,
	Chart as ChartJS,
	Legend,
	LinearScale,
	LineController,
	LineElement,
	PointElement,
	Tooltip,
} from "chart.js";
import { Chart } from "react-chartjs-2";
import type { GetTransactionDataRes } from "../lib/backend-clients";
import { getDaisyColor } from "../lib/chart-utils";
import { currencyFormatter } from "../lib/text-utils";

ChartJS.register(
	LinearScale,
	CategoryScale,
	BarElement,
	PointElement,
	LineElement,
	Legend,
	Tooltip,
	LineController,
	BarController,
);

interface AccountCardChartProps {
	chartData: GetTransactionDataRes["chartData"];
}

export const AccountCardChart = ({ chartData }: AccountCardChartProps) => {
	const maxView = 6;
	return (
		<div className="flex w-full flex-col gap-4 lg:w-[40vw] xl:w-1/2">
			{Object.entries(chartData).map(([currency, valuesLabels]) => {
				const labels = valuesLabels.labels.slice(maxView * -1);
				const balanceValues = valuesLabels.balanceValues.slice(maxView * -1);
				const movementValues = valuesLabels.movementValues.slice(maxView * -1);
				const data = {
					labels,
					datasets: [
						{
							type: "line" as const,
							label: `Movement (${currency}, per month)`,
							yAxisID: "movement",
							borderColor: `${getDaisyColor("--color-secondary")}`,
							backgroundColor: `${getDaisyColor("--color-secondary")}`,
							data: movementValues,
						},
						{
							type: "bar" as const,
							label: `Balance (${currency}, cumulative)`,
							yAxisID: "balance",
							backgroundColor: `${getDaisyColor("--color-primary")}`,
							data: balanceValues,
						},
					],
				};
				const summary = labels
					.map(
						(label, idx) =>
							`${label}: balance ${currencyFormatter(balanceValues[idx] ?? 0, currency)}, movement ${currencyFormatter(movementValues[idx] ?? 0, currency)}`,
					)
					.join("; ");
				return (
					<figure key={currency} className="m-0">
						<div className="relative h-64">
							<Chart
								type="bar"
								data={data}
								updateMode="resize"
								role="img"
								aria-label={`${currency} balance and monthly movement. ${summary}`}
								options={{
									maintainAspectRatio: false,
									plugins: {
										legend: { display: true },
										tooltip: {
											callbacks: {
												label: (ctx) =>
													`${ctx.dataset.label}: ${currencyFormatter(ctx.parsed.y ?? 0, currency)}`,
											},
										},
									},
									scales: {
										balance: {
											position: "left",
											title: {
												display: true,
												text: `Balance (${currency})`,
											},
											ticks: {
												callback: (value) =>
													currencyFormatter(Number(value), currency),
											},
										},
										movement: {
											position: "right",
											title: {
												display: true,
												text: `Movement (${currency})`,
											},
											ticks: {
												callback: (value) =>
													currencyFormatter(Number(value), currency),
											},
											// keep the line visible against the cumulative balance bars
											grid: { drawOnChartArea: true },
										},
									},
								}}
							/>
						</div>
						{labels.length < 2 && (
							<figcaption className="text-xs opacity-60">
								Only one month imported so far — the movement line will appear
								once there is a second month.
							</figcaption>
						)}
					</figure>
				);
			})}
		</div>
	);
};
