import {
	createFileRoute,
	isMatch,
	Link,
	Outlet,
	useMatches,
} from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/inventory")({
	component: InventoryLayoutComponent,
	loader: () => ({ crumb: "Summary" }),
});

function InventoryLayoutComponent() {
	const matches = useMatches();

	const crumbs = matches.filter((match) => isMatch(match, "loaderData.crumb"));

	return (
		<div className="flex flex-row h-full">
			<ul className="menu h-full shrink-0 bg-base-200 rounded-box xl:min-w-40">
				<li>
					<Link to="/inventory">Summary</Link>
				</li>
				<li>
					<Link to="/inventory/upload">Upload</Link>
				</li>
			</ul>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
				<h1 className="shrink-0 px-4 py-2 text-2xl font-bold">
					{crumbs.at(-1)?.loaderData?.crumb}
				</h1>
				{/* The only page-level scrollport; pages that manage their own height fill it exactly. */}
				<div className="flex-1 min-h-0 overflow-auto">
					<Outlet />
				</div>
			</div>
		</div>
	);
}
