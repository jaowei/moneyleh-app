import { describe, expect, test } from "bun:test";
import { virtualWindow } from "./virtual-window.ts";

const options = {
	rowHeight: 36,
	viewportHeight: 256,
	headerHeight: 32,
	overscan: 6,
};

describe("virtualWindow", () => {
	test("starts at the top with overscan only ahead", () => {
		expect(virtualWindow(0, 151, options)).toEqual({ start: 0, end: 13 });
	});

	test("windows a middle scroll position", () => {
		expect(virtualWindow(1800, 151, options)).toEqual({ start: 44, end: 63 });
	});

	test("clamps the window to the last row", () => {
		const { start, end } = virtualWindow(5218, 151, options);
		expect(start).toBe(138);
		expect(end).toBe(151);
	});

	test("never returns a negative start or an end past the row count", () => {
		expect(virtualWindow(-50, 10, options).start).toBe(0);
		expect(virtualWindow(100000, 10, options)).toEqual({ start: 10, end: 10 });
	});

	test("handles a list shorter than the viewport", () => {
		expect(virtualWindow(0, 3, options)).toEqual({ start: 0, end: 3 });
	});
});
