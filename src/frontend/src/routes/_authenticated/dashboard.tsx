import { createFileRoute, Link } from "@tanstack/react-router";
import { AssetsByAccount } from "../../components/AssetsByAccount.tsx";
import { ExpenseTagBreakdown } from "../../components/ExpenseTagBreakdown.tsx";
import { MonthlyExpenseChart } from "../../components/MonthlyExpenseChart.tsx";
import { NetWorthSummary } from "../../components/NetWorthSummary.tsx";
import {
	backendRouteClient,
	type DashboardRes,
} from "../../lib/backend-clients.ts";
import { toLocaleDateString } from "../../lib/date-utils.ts";
import { ERROR_MESSAGES, getBackendErrorResponse } from "../../lib/error.ts";

export const Route = createFileRoute("/_authenticated/dashboard")({
	component: DashboardComponent,
	loader: async ({ context: { auth } }) => {
		const userId = auth?.user?.id;
		if (!userId) throw new Error(ERROR_MESSAGES.NOT_AUTHORISED);

		const res = await backendRouteClient.api.dashboard[":userId"].$get({
			param: { userId },
		});
		if (!res.ok) throw await getBackendErrorResponse(res);

		const dashboard: DashboardRes = await res.json();
		return { dashboard };
	},
});

function DashboardComponent() {
	const { auth } = Route.useRouteContext();
	const { dashboard } = Route.useLoaderData();
	const hasData = Object.keys(dashboard.netWorthByCurrency).length > 0;

	return (
		<div className="h-full overflow-auto p-4">
			<div className="mx-auto w-full xl:w-4/5 flex flex-col gap-4">
				<div className="flex flex-wrap items-baseline justify-between gap-2">
					<div>
						<h1 className="text-2xl xl:text-3xl font-bold">Dashboard</h1>
						{dashboard.asOfDate && (
							<p className="text-sm text-base-content/60">
								As of {toLocaleDateString(dashboard.asOfDate)}
							</p>
						)}
					</div>
					<button
						type="button"
						onClick={auth.logout}
						className="btn btn-error btn-sm"
					>
						Sign Out
					</button>
				</div>

				{hasData ? (
					<>
						<NetWorthSummary dashboard={dashboard} />
						<AssetsByAccount dashboard={dashboard} />
						<div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
							<MonthlyExpenseChart
								monthlyExpenses={dashboard.monthlyExpenses}
							/>
							<ExpenseTagBreakdown
								expensesByTag={dashboard.expensesByTag}
								period={dashboard.tagPeriod}
							/>
						</div>
					</>
				) : (
					<div className="flex flex-col items-center gap-3 rounded-box border border-dashed border-base-content/20 p-10 text-center">
						<h2 className="text-xl font-semibold">No data yet</h2>
						<p className="max-w-md text-base-content/70">
							Upload a bank, card or broker statement and your net worth,
							spending trend and tag breakdown will appear here.
						</p>
						<Link to="/inventory/upload" className="btn btn-primary btn-sm">
							Upload a statement
						</Link>
					</div>
				)}
			</div>
		</div>
	);
}
