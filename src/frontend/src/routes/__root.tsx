import {
	createRootRouteWithContext,
	Link,
	Outlet,
} from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";
import type { AuthState } from "../context/auth";

interface RouterContext {
	auth: AuthState;
}

export const Route = createRootRouteWithContext<RouterContext>()({
	component: () => (
		<div className="flex h-screen flex-col overflow-hidden">
			<div className="navbar h-16 shrink-0 p-0 bg-base-100 border-b border-base-300 min-h-0">
				<nav
					aria-label="Main"
					className="navbar-start w-auto flex-1 gap-2 overflow-hidden"
				>
					<Link to="/" className="btn btn-ghost text-xl">
						MoneyLeh
					</Link>
					<ul className="menu menu-horizontal flex-nowrap px-1">
						<li>
							<Link to="/dashboard" activeProps={{ className: "font-bold" }}>
								Dashboard
							</Link>
						</li>
						<li>
							<Link to="/inventory" activeProps={{ className: "font-bold" }}>
								Inventory
							</Link>
						</li>
						<li>
							<Link to="/portfolio" activeProps={{ className: "font-bold" }}>
								Portfolio
							</Link>
						</li>
						<li>
							<Link
								to="/split"
								activeProps={{ className: "font-bold" }}
								search={{ offset: 0, limit: 100 }}
							>
								Split
							</Link>
						</li>
					</ul>
				</nav>
			</div>
			<main className="flex-1 min-h-0">
				<Outlet />
			</main>
			<TanStackRouterDevtools />
		</div>
	),
});
