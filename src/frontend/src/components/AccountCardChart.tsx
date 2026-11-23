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
		<div className="relative w-[35vw] xl:w-1/2">
			{Object.entries(chartData).map(([currency, valuesLabels]) => {
				const data = {
					labels: valuesLabels.labels.slice(maxView * -1),
					datasets: [
						{
							type: "line" as const,
							label: `Movement - ${currency}`,
							borderColor: `${getDaisyColor("--color-info-content")}`,
							data: valuesLabels.movementValues.slice(maxView * -1),
						},
						{
							type: "bar" as const,
							label: `Balance - ${currency}`,
							backgroundColor: `${getDaisyColor("--color-info")}`,
							data: valuesLabels.balanceValues.slice(maxView * -1),
						},
					],
				};
				return (
					<Chart
						key={currency}
						type="bar"
						data={data}
						updateMode="resize"
						options={{
							plugins: {
								legend: {
									display: false,
								},
							},
						}}
					/>
				);
			})}
		</div>
	);
};
