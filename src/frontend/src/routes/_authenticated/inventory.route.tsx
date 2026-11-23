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
			<ul className="menu h-full bg-base-200 rounded-box xl:min-w-40">
				<li>
					<Link to="/inventory">Summary</Link>
				</li>
				<li>
					<Link to="/inventory/upload">Upload</Link>
				</li>
			</ul>
			<div className="w-full overflow-auto">
				<h1 className="px-4 py-2 text-2xl font-bold">
					{crumbs.at(-1)?.loaderData?.crumb}
				</h1>
				<Outlet />
			</div>
		</div>
	);
}
