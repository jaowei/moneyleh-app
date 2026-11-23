import type { DashboardRes } from "../lib/backend-clients";
import { currencyFormatter } from "../lib/text-utils";

type AccountRow = DashboardRes["byAccount"][number];
type CardRow = DashboardRes["byCard"][number];

// A lightness ramp on the theme accent keeps the bar to one hue.
const segmentColor = (index: number) =>
	`color-mix(in oklch, var(--color-primary) ${Math.max(35, 90 - index * 12)}%, var(--color-base-100))`;

const AssetBar = ({ rows }: { rows: AccountRow[] }) => {
	const positive = rows.filter((row) => row.total > 0);
	const total = positive.reduce((sum, row) => sum + row.total, 0);

	if (total <= 0) {
		return null;
	}

	return (
		<div
			role="img"
			aria-label="Asset split by account"
			className="flex h-3 w-full overflow-hidden rounded-box bg-base-200"
		>
			{positive.map((row, index) => (
				<div
					key={`${row.accountId}-${row.currency}`}
					style={{
						width: `${(row.total / total) * 100}%`,
						backgroundColor: segmentColor(index),
					}}
					title={`${row.accountName}: ${currencyFormatter(row.total, row.currency)}`}
				/>
			))}
		</div>
	);
};

export const AssetsByAccount = ({ dashboard }: { dashboard: DashboardRes }) => {
	const accountsByCurrency = new Map<string, AccountRow[]>();
	for (const row of dashboard.byAccount) {
		const existing = accountsByCurrency.get(row.currency);
		if (existing) {
			existing.push(row);
		} else {
			accountsByCurrency.set(row.currency, [row]);
		}
	}

	const cardsByCurrency = new Map<string, CardRow[]>();
	for (const card of dashboard.byCard) {
		const existing = cardsByCurrency.get(card.currency);
		if (existing) {
			existing.push(card);
		} else {
			cardsByCurrency.set(card.currency, [card]);
		}
	}

	const currencies = [
		...new Set([...accountsByCurrency.keys(), ...cardsByCurrency.keys()]),
	].sort((a, b) => {
		if (a === b) return 0;
		if (a === "SGD") return -1;
		if (b === "SGD") return 1;
		return a.localeCompare(b);
	});

	if (!currencies.length) {
		return null;
	}

	return (
		<div className="rounded-box border border-base-content/5 bg-base-100 p-4">
			<h2 className="font-bold mb-3">Assets by account</h2>
			<div className="flex flex-col gap-6">
				{currencies.map((currency) => {
					const rows = accountsByCurrency.get(currency) ?? [];
					const cards = cardsByCurrency.get(currency) ?? [];
					const total = dashboard.assetsByCurrency[currency] ?? 0;
					const cardDebt = dashboard.liabilitiesByCurrency[currency] ?? 0;
					return (
						<section key={currency} className="flex flex-col gap-3">
							<div className="flex items-baseline justify-between">
								<h3 className="text-sm font-semibold">{currency}</h3>
								<span className="tabular-nums text-sm text-base-content/70">
									{currencyFormatter(total, currency)}
								</span>
							</div>

							<AssetBar rows={rows} />

							{rows.length > 0 && (
								<div className="overflow-x-auto">
									<table className="table table-sm">
										<thead>
											<tr>
												<th>Account</th>
												<th>Company</th>
												<th className="text-right">Cash</th>
												<th className="text-right">Holdings</th>
												<th className="text-right">Total</th>
												<th className="text-right">Share</th>
											</tr>
										</thead>
										<tbody>
											{rows.map((row) => {
												const share = total > 0 ? (row.total / total) * 100 : 0;
												return (
													<tr key={`${row.accountId}-${row.currency}`}>
														<td>
															<div className="font-medium">
																{row.accountName}
															</div>
															<div className="text-xs text-base-content/60">
																{row.accountType ?? "—"}
															</div>
														</td>
														<td>{row.companyName ?? "—"}</td>
														<td className="text-right font-mono tabular-nums">
															{currencyFormatter(row.cash, currency)}
														</td>
														<td className="text-right font-mono tabular-nums">
															{currencyFormatter(row.holdings, currency)}
														</td>
														<td className="text-right font-mono tabular-nums font-semibold">
															{currencyFormatter(row.total, currency)}
														</td>
														<td className="text-right tabular-nums">
															{share.toFixed(1)}%
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							)}

							{rows.some((row) => row.holdings > 0) && (
								<p className="text-xs text-base-content/60">
									Accounts with holdings are valued at their holdings snapshot.
									Cash shows recorded movements only.
								</p>
							)}

							{cards.length > 0 && (
								<div className="flex flex-col gap-1">
									<h4 className="text-sm font-semibold text-base-content/70">
										Card balances
									</h4>
									<div className="overflow-x-auto">
										<table className="table table-sm">
											<thead>
												<tr>
													<th>Card</th>
													<th>Company</th>
													<th className="text-right">Balance</th>
													<th className="text-right">Share of debt</th>
												</tr>
											</thead>
											<tbody>
												{cards.map((card) => {
													const share =
														cardDebt > 0
															? (Math.abs(card.balance) / cardDebt) * 100
															: 0;
													return (
														<tr key={card.cardId}>
															<td className="font-medium">{card.cardName}</td>
															<td>{card.companyName ?? "—"}</td>
															<td className="text-right font-mono tabular-nums">
																{currencyFormatter(card.balance, card.currency)}
															</td>
															<td className="text-right tabular-nums">
																{share.toFixed(1)}%
															</td>
														</tr>
													);
												})}
											</tbody>
											<tfoot>
												<tr>
													<th colSpan={2}>Card debt</th>
													<th className="text-right font-mono tabular-nums">
														{currencyFormatter(cardDebt, currency)}
													</th>
													<th />
												</tr>
											</tfoot>
										</table>
									</div>
								</div>
							)}
						</section>
					);
				})}
			</div>
		</div>
	);
};
