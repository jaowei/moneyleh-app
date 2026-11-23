/**
 * Rows to render for a fixed-height virtual list. `scrollTop` is measured
 * inside the scroll container, which also holds the sticky header.
 */
export const virtualWindow = (
	scrollTop: number,
	rowCount: number,
	{
		rowHeight,
		viewportHeight,
		headerHeight,
		overscan,
	}: {
		rowHeight: number;
		viewportHeight: number;
		headerHeight: number;
		overscan: number;
	},
): { start: number; end: number } => {
	const offset = Math.max(0, scrollTop);
	const start = Math.min(
		rowCount,
		Math.max(0, Math.floor(offset / rowHeight) - overscan),
	);
	const end = Math.min(
		rowCount,
		Math.ceil((offset + viewportHeight - headerHeight) / rowHeight) + overscan,
	);
	return { start, end };
};
