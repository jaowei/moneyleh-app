import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
	beforeLoad: () => {
		// The dashboard's `_authenticated` guard sends signed-out visitors to
		// login, so root always has a single destination.
		throw redirect({ to: "/dashboard" });
	},
	component: () => <Outlet />,
});
