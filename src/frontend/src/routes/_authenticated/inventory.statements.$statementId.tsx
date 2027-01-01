import { createFileRoute, Link } from "@tanstack/react-router";
import { BackfillStatementBalance } from "../../components/BackfillStatementBalance.tsx";
import {
	formatStatementBalance,
	StatementBalanceBadge,
	type StatementBalanceView,
} from "../../components/StatementBalanceBadge.tsx";
import { backendRouteClient } from "../../lib/backend-clients.ts";
import { toLocaleDateString } from "../../lib/date-utils.ts";
import { ERROR_MESSAGES, getBackendErrorResponse } from "../../lib/error.ts";
import { currencyFormatter } from "../../lib/text-utils.ts";

export const Route = createFileRoute(
	"/_authenticated/inventory/statements/$statementId",
)({
	component: StatementDetailComponent,
	loader: async ({ context: { auth }, params }) => {
		if (!auth?.user?.id) {
			throw new Error(ERROR_MESSAGES.NOT_AUTHORISED);
		}
		const res = await backendRouteClient.api.admin.statement[
			":statementId"
		].$get({
			param: { statementId: params.statementId },
		});
		if (!res.ok) {
			throw await getBackendErrorResponse(res);
		}
		const { data } = await res.json();
		return {
			statement: data,
			crumb: `Statement ${toLocaleDateString(data.statementDate)}`,
		};
	},
});

function StatementDetailComponent() {
	const { statement } = Route.useLoaderData();
	const ownership = statement.ownership;
	const entityLink = ownership?.cardId
		? { type: "card" as const, id: ownership.cardId }
		: ownership?.accountId
			? { type: "account" as const, id: ownership.accountId }
			: undefined;
	const entityName =
		statement.balances[0]?.cardName ??
		ownership?.identifier ??
		(entityLink?.type === "card" ? "Card" : "Account");

	const renderTransactions = (
		rows: typeof statement.transactions,
		unlinked = false,
	) => {
		if (rows.length === 0) {
			return (
				<p className="text-sm text-base-content/60">
					{unlinked
						? "No unlinked transactions in this period."
						: "No transactions linked to this statement."}
				</p>
			);
		}
		return (
			<div className="overflow-auto rounded-sm border border-base-300">
				<table className="table table-zebra table-sm">
					<thead>
						<tr>
							<th>Date</th>
							<th>Description</th>
							<th className="text-right">Amount</th>
							<th>Currency</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((transaction) => (
							<tr key={transaction.id}>
								<td className="whitespace-nowrap">
									{toLocaleDateString(transaction.transactionDate)}
								</td>
								<td>{transaction.description}</td>
								<td className="text-right">
									{currencyFormatter(transaction.amount, transaction.currency)}
								</td>
								<td>{transaction.currency}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		);
	};

	return (
		<div className="flex flex-col gap-6 px-4 pb-6 lg:px-6">
			<nav aria-label="Breadcrumb" className="breadcrumbs text-sm">
				<ul>
					<li>
						<Link to="/inventory">Inventory</Link>
					</li>
					{entityLink && (
						<li>
							<Link
								to="/inventory/$type/$id"
								params={{ type: entityLink.type, id: `${entityLink.id}` }}
								search={{ limit: 100 }}
							>
								{entityName}
							</Link>
						</li>
					)}
					<li>Statement {toLocaleDateString(statement.statementDate)}</li>
				</ul>
			</nav>
			<div className="flex flex-wrap items-center gap-3">
				<span className="badge badge-primary">
					{ownership?.identifier ?? "Statement"}
				</span>
				<time className="text-sm text-base-content/70">
					Statement date {toLocaleDateString(statement.statementDate)}
				</time>
				{statement.period.start && (
					<span className="text-sm text-base-content/70">
						Period {toLocaleDateString(statement.period.start)} –{" "}
						{toLocaleDateString(statement.period.end)}
					</span>
				)}
				{entityLink && (
					<Link
						to="/inventory/$type/$id"
						params={{ type: entityLink.type, id: `${entityLink.id}` }}
						search={{ limit: 100 }}
						className="btn btn-xs btn-outline ml-auto"
					>
						View transactions
					</Link>
				)}
			</div>

			<section className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="text-xl font-semibold">Balance check</h2>
					<BackfillStatementBalance
						statementId={statement.id}
						hasBalance={statement.balances.length > 0}
					/>
				</div>
				{statement.balances.length === 0 ? (
					<div role="status" className="alert alert-ghost">
						<span>No balance check recorded for this statement.</span>
					</div>
				) : (
					statement.balances.map((balance) => (
						<div key={balance.id} className="card card-border bg-base-100">
							<div className="card-body gap-2">
								<div className="flex flex-wrap items-center gap-2">
									<span className="font-medium">{balance.cardName}</span>
									<StatementBalanceBadge
										balance={{
											...balance,
											status: balance.status as StatementBalanceView["status"],
										}}
									/>
								</div>
								<div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
									<div>
										<div className="text-base-content/60">Opening</div>
										<div>
											{formatStatementBalance(
												balance.openingBalance,
												balance.currency,
											)}
										</div>
									</div>
									<div>
										<div className="text-base-content/60">Closing</div>
										<div>
											{formatStatementBalance(
												balance.closingBalance,
												balance.currency,
											)}
										</div>
									</div>
									<div>
										<div className="text-base-content/60">
											Closing − opening
										</div>
										<div>
											{balance.openingBalance !== null &&
											balance.closingBalance !== null
												? formatStatementBalance(
														balance.closingBalance - balance.openingBalance,
														balance.currency,
													)
												: "—"}
										</div>
									</div>
									<div>
										<div className="text-base-content/60">
											Parsed transactions
										</div>
										<div>
											{formatStatementBalance(
												balance.parsedTotal,
												balance.currency,
											)}
										</div>
									</div>
								</div>
								{balance.difference !== null && (
									<div className="text-sm">
										Difference:{" "}
										<span className="font-medium">
											{formatStatementBalance(
												balance.difference,
												balance.currency,
											)}
										</span>
									</div>
								)}
							</div>
						</div>
					))
				)}
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-xl font-semibold">Imbalance candidates</h2>
				{statement.reconciliations.length === 0 && (
					<p className="text-sm text-base-content/60">
						No stored balance check to reconcile against.
					</p>
				)}
				{statement.reconciliations.map((reconciliation) => (
					<div
						key={`${reconciliation.cardName}-${reconciliation.currency}`}
						className="card card-border bg-base-100"
					>
						<div className="card-body gap-3">
							<div className="flex flex-wrap items-center gap-2">
								<span className="font-medium">
									{reconciliation.cardName} · {reconciliation.currency}
								</span>
								<span
									className={`badge badge-sm ${
										reconciliation.status === "balanced"
											? "badge-success"
											: reconciliation.status === "mismatch"
												? "badge-warning"
												: "badge-ghost"
									}`}
								>
									{reconciliation.status === "balanced"
										? "Reconciles"
										: reconciliation.status === "mismatch"
											? "Does not reconcile"
											: "Not checkable"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
								<div>
									<div className="text-base-content/60">Closing − opening</div>
									<div>
										{reconciliation.expectedMovement === null
											? "—"
											: formatStatementBalance(
													reconciliation.expectedMovement,
													reconciliation.currency,
												)}
									</div>
								</div>
								<div>
									<div className="text-base-content/60">Linked</div>
									<div>
										{formatStatementBalance(
											reconciliation.linkedTotal,
											reconciliation.currency,
										)}
									</div>
								</div>
								<div>
									<div className="text-base-content/60">Manual</div>
									<div>
										{formatStatementBalance(
											reconciliation.unlinkedTotal,
											reconciliation.currency,
										)}
									</div>
								</div>
								<div>
									<div className="text-base-content/60">Stored total</div>
									<div>
										{formatStatementBalance(
											reconciliation.storedTotal,
											reconciliation.currency,
										)}
									</div>
								</div>
								<div>
									<div className="text-base-content/60">Difference</div>
									<div className="font-medium">
										{reconciliation.difference === null
											? "—"
											: formatStatementBalance(
													reconciliation.difference,
													reconciliation.currency,
												)}
									</div>
								</div>
							</div>
							{reconciliation.status === "mismatch" &&
								(reconciliation.candidates.length === 0 ? (
									<div role="alert" className="alert alert-warning">
										<span>
											No flagged transaction explains this difference. A
											transaction may be missing or an amount may differ from
											the statement.
										</span>
									</div>
								) : (
									<div className="overflow-auto rounded-sm border border-base-300">
										<table className="table table-zebra table-sm">
											<thead>
												<tr>
													<th>Issue</th>
													<th>Date</th>
													<th>Description</th>
													<th className="text-right">Amount</th>
													<th className="text-right">If removed, off by</th>
													<th />
												</tr>
											</thead>
											<tbody>
												{reconciliation.candidates.map((candidate) => (
													<tr key={candidate.transactionId}>
														<td>
															<span
																className={`badge badge-sm ${
																	candidate.improvement > 0
																		? "badge-warning"
																		: "badge-ghost"
																}`}
																title={candidate.reason}
															>
																{candidate.kind === "duplicate"
																	? "Duplicate"
																	: candidate.kind === "unlinked"
																		? "Manual"
																		: "Outside period"}
															</span>
															<div className="text-xs text-base-content/60">
																{candidate.reason}
															</div>
														</td>
														<td className="whitespace-nowrap">
															{toLocaleDateString(candidate.transactionDate)}
														</td>
														<td>{candidate.description}</td>
														<td className="text-right">
															{currencyFormatter(
																candidate.amount,
																candidate.currency,
															)}
														</td>
														<td className="text-right">
															{formatStatementBalance(
																candidate.differenceAfterRemoval,
																candidate.currency,
															)}
														</td>
														<td>
															{entityLink && (
																<Link
																	to="/inventory/$type/$id"
																	params={{
																		type: entityLink.type,
																		id: `${entityLink.id}`,
																	}}
																	search={{
																		limit: 100,
																		transactionId: candidate.transactionId,
																	}}
																	className="btn btn-ghost btn-xs"
																>
																	Open
																</Link>
															)}
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								))}
						</div>
					</div>
				))}
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-xl font-semibold">
					Transactions on this statement
				</h2>
				{renderTransactions(statement.transactions)}
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-xl font-semibold">
					Unlinked / manually added transactions
				</h2>
				<p className="text-sm text-base-content/60">
					These transactions have no statement attached and fall inside this
					statement's period.
				</p>
				{renderTransactions(statement.unlinkedTransactions, true)}
			</section>
		</div>
	);
}
