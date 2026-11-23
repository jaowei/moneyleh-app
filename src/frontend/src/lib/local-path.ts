/**
 * Accepts only same-origin absolute paths as redirect targets. Full URLs and
 * protocol-relative paths are replaced because the router treats `to` as a
 * path relative to the current route.
 */
export const localPathOr = (value: unknown, fallback: string): string =>
	typeof value === "string" && value.startsWith("/") && !value.startsWith("//")
		? value
		: fallback;
