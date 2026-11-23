import type { DashboardRes } from "../lib/backend-clients";
import { currencyFormatter } from "../lib/text-utils";

const sortCurrencies = (currencies: string[]) =>
	[...currencies].sort((a, b) => {
		if (a === b) return 0;
		if (a === "SGD") return -1;
		if (b === "SGD") return 1;
		return a.localeCompare(b);
	});

export const NetWorthSummary = ({ dashboard }: { dashboard: DashboardRes }) => {
	const currencies = sortCurrencies(Object.keys(dashboard.netWorthByCurrency));

	if (!currencies.length) {
		return null;
	}

	return (
		<div className="stats stats-vertical lg:stats-horizontal shadow w-full">
			{currencies.map((currency) => (
				<div className="stat" key={currency}>
					<div className="stat-title">Net worth ({currency})</div>
					<div className="stat-value text-2xl xl:text-3xl tabular-nums">
						{currencyFormatter(
							dashboard.netWorthByCurrency[currency] ?? 0,
							currency,
						)}
					</div>
					<div className="stat-desc">
						<div>
							Assets{" "}
							{currencyFormatter(
								dashboard.assetsByCurrency[currency] ?? 0,
								currency,
							)}
						</div>
						<div>
							Card debt{" "}
							{currencyFormatter(
								dashboard.liabilitiesByCurrency[currency] ?? 0,
								currency,
							)}
						</div>
					</div>
				</div>
			))}
		</div>
	);
};
