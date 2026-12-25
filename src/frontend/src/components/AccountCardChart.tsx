import {
	BarController,
	BarElement,
	CategoryScale,
	Chart as ChartJS,
	LinearScale,
	Tooltip,
} from "chart.js";
import { useState } from "react";
import { Chart } from "react-chartjs-2";
import type { GetTransactionDataRes } from "../lib/backend-clients";
import { getDaisyColor } from "../lib/chart-utils";
import { currencyFormatter } from "../lib/text-utils";

ChartJS.register(
	CategoryScale,
	LinearScale,
	BarElement,
	Tooltip,
	BarController,
);

type Range = 6 | 12 | "all";
const RANGES: { value: Range; label: string }[] = [
	{ value: 6, label: "6M" },
	{ value: 12, label: "12M" },
	{ value: "all", label: "All" },
];

const formatTick = (value: number, currency: string) =>
	new Intl.NumberFormat("en-SG", {
		style: "currency",
		currency,
		notation: "compact",
		maximumFractionDigits: 1,
	}).format(value);

interface AccountCardChartProps {
	chartData: GetTransactionDataRes["chartData"];
	isCard: boolean;
}

export const AccountCardChart = ({
	chartData,
	isCard,
}: AccountCardChartProps) => {
	const [range, setRange] = useState<Range>(6);
	const entries = Object.entries(chartData);

	if (entries.length === 0) {
		return (
			<p className="text-sm text-base-content/60">
				No monthly data yet — upload a statement to see movement.
			</p>
		);
	}

	if (entries.every(([, values]) => values.labels.length < 2)) {
		return (
			<p className="text-xs opacity-60">
				Only one month imported so far — monthly movement will appear once there
				is a second month.
			</p>
		);
	}

	const movementLabel = isCard ? "Outstanding change" : "Net movement";

	return (
		<div className="flex w-full min-w-0 flex-col gap-2 rounded-sm border border-base-300 bg-base-100 p-3 lg:flex-1">
			<div className="flex items-center justify-between gap-2">
				<h2 className="text-sm font-semibold">Monthly {movementLabel}</h2>
				<fieldset className="join m-0 border-0 p-0">
					<legend className="sr-only">Chart range</legend>
					{RANGES.map(({ value, label }) => (
						<button
							key={value}
							type="button"
							className={`btn btn-xs join-item ${range === value ? "btn-active" : "btn-ghost"}`}
							aria-pressed={range === value}
							onClick={() => setRange(value)}
						>
							{label}
						</button>
					))}
				</fieldset>
			</div>
			{entries.map(([currency, values]) => {
				const take =
					range === "all"
						? values.labels.length
						: Math.min(range, values.labels.length);
				const labels = values.labels.slice(-take);
				if (labels.length < 2) {
					return (
						<p key={currency} className="text-xs opacity-60">
							{currency}: only one month imported so far — monthly movement will
							appear once there is a second month.
						</p>
					);
				}
				const rawMovement = values.movementValues.slice(-take);
				// Card purchases are stored negative, so negate to match the "Outstanding" stat.
				const movementValues = isCard
					? rawMovement.map((value) => -value)
					: rawMovement;
				const total = movementValues.reduce((sum, value) => sum + value, 0);
				const summary = labels
					.map(
						(label, idx) =>
							`${label}: ${currencyFormatter(movementValues[idx] ?? 0, currency)}`,
					)
					.join("; ");

				return (
					<figure key={currency} className="m-0 flex flex-col gap-1">
						<figcaption className="text-xs opacity-70">
							{currency} · last {labels.length}{" "}
							{labels.length === 1 ? "month" : "months"} ·{" "}
							{movementLabel.toLowerCase()}{" "}
							<span className="font-semibold tabular-nums">
								{currencyFormatter(total, currency)}
							</span>
						</figcaption>
						<div className="relative h-32">
							<Chart
								type="bar"
								data={{
									labels,
									datasets: [
										{
											label: `${movementLabel} (${currency})`,
											backgroundColor: getDaisyColor("--color-primary"),
											data: movementValues,
										},
									],
								}}
								updateMode="resize"
								role="img"
								aria-label={`${currency} ${movementLabel.toLowerCase()} by month. ${summary}`}
								options={{
									maintainAspectRatio: false,
									plugins: {
										legend: { display: false },
										tooltip: {
											callbacks: {
												label: (ctx) =>
													currencyFormatter(ctx.parsed.y ?? 0, currency),
											},
										},
									},
									scales: {
										y: {
											beginAtZero: true,
											grid: { color: getDaisyColor("--color-base-300") },
											ticks: {
												color: getDaisyColor("--color-base-content"),
												callback: (value) =>
													formatTick(Number(value), currency),
											},
										},
										x: {
											grid: { display: false },
											ticks: {
												color: getDaisyColor("--color-base-content"),
												maxRotation: 0,
												autoSkip: true,
											},
										},
									},
								}}
							/>
						</div>
					</figure>
				);
			})}
			<p className="text-xs opacity-60">Imported transactions only.</p>
		</div>
	);
};
