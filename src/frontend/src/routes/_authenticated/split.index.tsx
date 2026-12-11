import { createFileRoute, Link } from "@tanstack/react-router";
import {
	fetchTransactionSplitSummary,
	fetchTransactionSplitTransactions,
	type SplitSummary,
	type TransactionSplit,
} from "../../lib/backend-clients";
import { toLocaleDateString } from "../../lib/date-utils";
import { ERROR_MESSAGES } from "../../lib/error";
import { currencyFormatter } from "../../lib/text-utils";

type SplitSearch = {
	offset: number;
	limit: number;
};

export const Route = createFileRoute("/_authenticated/split/")({
	component: SplitComponent,
	validateSearch: (search: Record<string, unknown>): SplitSearch => {
		return {
			offset: Number(search?.offset ?? 0),
			limit: Number(search?.limit ?? 100),
		};
	},
	loaderDeps: ({ search }) => search,
	loader: async ({ context: { auth }, deps: { offset, limit } }) => {
		const user = auth?.user;
		if (!user?.id || !user?.name) {
			throw new Error(ERROR_MESSAGES.NOT_AUTHORISED);
		}
		const splits = await fetchTransactionSplitSummary(user.id);
		const transactions = await fetchTransactionSplitTransactions(
			user.id,
			offset,
			limit,
		);
		return {
			user: {
				id: user.id,
				name: user.name,
			},
			splits,
			transactions,
		};
	},
});

// Cents-level float noise must not decide whether someone is settled up.
const toCents = (value: number) => Math.round(value * 100) / 100;

const TableHeader = ({ owedLabel }: { owedLabel: string }) => {
	return (
		<thead>
			<tr>
				<th>Date</th>
				<th>Description</th>
				<th className="text-right">Amount</th>
				<th className="text-right">Your share</th>
				<th className="text-right">{owedLabel}</th>
			</tr>
		</thead>
	);
};

const TransactionRow = ({ transaction }: { transaction: TransactionSplit }) => {
	return (
		<tr>
			<td className="whitespace-nowrap">
				{toLocaleDateString(transaction.transactionDate)}
			</td>
			<td>
				<div className="truncate" title={transaction.description}>
					{transaction.description}
				</div>
				{transaction.tags.length > 0 && (
					<div className="mt-1 flex flex-wrap gap-1">
						{transaction.tags.map((tag) => {
							return (
								<span key={tag.id} className="badge badge-ghost badge-sm">
									{tag.description}
								</span>
							);
						})}
					</div>
				)}
			</td>
			<td className="text-right font-mono tabular-nums">
				{currencyFormatter(
					Math.abs(transaction.transactionAmount),
					transaction.currency,
				)}
			</td>
			<td className="text-right font-mono tabular-nums">
				{transaction.share}%
			</td>
			<td className="text-right font-mono tabular-nums">
				{currencyFormatter(transaction.amountOwed, transaction.currency)}
			</td>
		</tr>
	);
};

const SplitStats = ({ balances }: { balances: SplitSummary["balances"] }) => {
	const totalsByCurrency = new Map<
		string,
		{ currency: string; toPay: number; toReceive: number }
	>();
	for (const balance of balances) {
		const total = totalsByCurrency.get(balance.currency) ?? {
			currency: balance.currency,
			toPay: 0,
			toReceive: 0,
		};
		total.toPay += balance.youOwe;
		total.toReceive += balance.theyOwe;
		totalsByCurrency.set(balance.currency, total);
	}
	const totals = [...totalsByCurrency.values()].sort((a, b) => {
		return a.currency.localeCompare(b.currency);
	});

	return (
		<div className="flex flex-col gap-4">
			{totals.map(({ currency, toPay, toReceive }) => {
				const netAmount = toCents(toReceive - toPay);
				const suffix = totals.length > 1 ? ` (${currency})` : "";
				return (
					<div
						key={currency}
						className="stats stats-vertical lg:stats-horizontal shadow w-full"
					>
						<div className="stat">
							<div className="stat-title">You're owed{suffix}</div>
							<div className="stat-value text-2xl xl:text-3xl tabular-nums text-success">
								{currencyFormatter(toReceive, currency)}
							</div>
							<div className="stat-desc">Your share of what you paid first</div>
						</div>
						<div className="stat">
							<div className="stat-title">You owe{suffix}</div>
							<div className="stat-value text-2xl xl:text-3xl tabular-nums">
								{currencyFormatter(toPay, currency)}
							</div>
							<div className="stat-desc">
								Your share of what others paid first
							</div>
						</div>
						<div className="stat">
							<div className="stat-title">Net position{suffix}</div>
							<div
								className={`stat-value text-2xl xl:text-3xl tabular-nums ${
									netAmount > 0
										? "text-success"
										: netAmount < 0
											? "text-error"
											: undefined
								}`}
							>
								{currencyFormatter(netAmount, currency)}
							</div>
							<div className="stat-desc">
								{netAmount > 0
									? "They owe you"
									: netAmount < 0
										? "You owe them"
										: "All settled"}
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
};

const SettlementList = ({
	balances,
}: {
	balances: SplitSummary["balances"];
}) => {
	return (
		<div className="rounded-box border border-base-content/5 bg-base-100 p-4 flex flex-col gap-2">
			<h2 className="text-sm font-semibold uppercase text-base-content/60">
				Who owes whom
			</h2>
			{balances.map((balance) => {
				const netAmount = toCents(balance.theyOwe - balance.youOwe);
				return (
					<div
						key={`${balance.user.id}-${balance.currency}`}
						className="flex items-baseline justify-between gap-3"
					>
						<span>
							{netAmount > 0
								? `${balance.user.name} owes you`
								: netAmount < 0
									? `You owe ${balance.user.name}`
									: `Settled up with ${balance.user.name}`}
						</span>
						{netAmount !== 0 && (
							<span
								className={`font-mono tabular-nums ${
									netAmount > 0 ? "text-success" : "text-error"
								}`}
							>
								{currencyFormatter(Math.abs(netAmount), balance.currency)}
							</span>
						)}
					</div>
				);
			})}
		</div>
	);
};

const SplitTagTotals = ({ byTag }: { byTag: SplitSummary["byTag"] }) => {
	return (
		<section className="flex flex-col gap-2">
			<div>
				<h2 className="text-xl font-bold">Frequently split</h2>
				<p className="text-sm text-base-content/70">
					Tags on the transactions you share with others.
				</p>
			</div>
			<div className="overflow-x-auto">
				<table className="table table-zebra table-sm">
					<thead>
						<tr>
							<th>Tag</th>
							<th className="text-right">Splits</th>
							<th className="text-right">Total</th>
							<th className="text-right">Your share</th>
						</tr>
					</thead>
					<tbody>
						{byTag.map((tagTotal) => {
							return (
								<tr key={`${tagTotal.tag.id}-${tagTotal.currency}`}>
									<td>{tagTotal.tag.description}</td>
									<td className="text-right font-mono tabular-nums">
										{tagTotal.count}
									</td>
									<td className="text-right font-mono tabular-nums">
										{currencyFormatter(tagTotal.total, tagTotal.currency)}
									</td>
									<td className="text-right font-mono tabular-nums">
										{currencyFormatter(tagTotal.yourShare, tagTotal.currency)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</section>
	);
};

function SplitComponent() {
	const { splits, transactions } = Route.useLoaderData();
	const { offset, limit } = Route.useSearch();
	const totalTransactions = Math.max(
		transactions.totalTransactionsToPay,
		transactions.totalTransactionsToReceive,
	);
	const hasTransactions = splits.balances.length > 0;

	return (
		<div className="h-full overflow-auto p-4">
			<div className="mx-auto w-full xl:w-4/5 flex flex-col gap-4">
				<div>
					<h1 className="text-2xl xl:text-3xl font-bold">Shared expenses</h1>
					{hasTransactions && (
						<p className="text-sm text-base-content/60">
							{totalTransactions} shared transaction
							{totalTransactions === 1 ? "" : "s"}
						</p>
					)}
				</div>

				{hasTransactions ? (
					<>
						<SplitStats balances={splits.balances} />
						<SettlementList balances={splits.balances} />

						<section className="flex flex-col gap-2">
							<div>
								<h2 className="text-xl font-bold">You paid first</h2>
								<p className="text-sm text-base-content/70">
									Others owe you their share of these.
								</p>
							</div>
							<div className="overflow-x-auto">
								<table className="table table-zebra table-sm">
									<TableHeader owedLabel="They owe you" />
									<tbody>
										{transactions.transactionsToReceive.map((t) => {
											return <TransactionRow key={t.id} transaction={t} />;
										})}
									</tbody>
								</table>
							</div>
						</section>

						<section className="flex flex-col gap-2">
							<div>
								<h2 className="text-xl font-bold">Others paid first</h2>
								<p className="text-sm text-base-content/70">
									You owe them your share of these.
								</p>
							</div>
							<div className="overflow-x-auto">
								<table className="table table-zebra table-sm">
									<TableHeader owedLabel="You owe them" />
									{transactions.transactionsToPayByUser.map(
										(transactionsForUser, idx) => {
											const relatedUser = transactions.relatedUsers[idx];
											if (!transactionsForUser.length || !relatedUser) {
												return null;
											}
											return (
												<tbody key={relatedUser.id}>
													<tr>
														<th
															scope="colgroup"
															colSpan={5}
															className="bg-base-200 text-left"
														>
															{relatedUser.name}
														</th>
													</tr>
													{transactionsForUser.map((t) => {
														return (
															<TransactionRow key={t.id} transaction={t} />
														);
													})}
												</tbody>
											);
										},
									)}
								</table>
							</div>
						</section>

						{splits.byTag.length > 0 && <SplitTagTotals byTag={splits.byTag} />}

						<div className="join grid grid-cols-2">
							{offset > 0 ? (
								<Link
									className="join-item btn btn-outline"
									from={Route.fullPath}
									search={(prev) => ({
										...prev,
										offset: Math.max(0, prev.offset - prev.limit),
									})}
								>
									Newer
								</Link>
							) : (
								<button
									type="button"
									className="join-item btn btn-outline"
									disabled
								>
									Newer
								</button>
							)}
							{offset + limit < totalTransactions ? (
								<Link
									className="join-item btn btn-outline"
									from={Route.fullPath}
									search={(prev) => ({
										...prev,
										offset: prev.offset + prev.limit,
									})}
								>
									Older
								</Link>
							) : (
								<button
									type="button"
									className="join-item btn btn-outline"
									disabled
								>
									Older
								</button>
							)}
						</div>
					</>
				) : (
					<div className="flex flex-col items-center gap-3 rounded-box border border-dashed border-base-content/20 p-10 text-center">
						<h2 className="text-xl font-semibold">Nothing split yet</h2>
						<p className="max-w-md text-base-content/70">
							Open a transaction and use the split button to share it with
							someone in your household.
						</p>
					</div>
				)}
			</div>
		</div>
	);
}
