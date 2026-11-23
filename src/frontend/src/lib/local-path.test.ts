import { describe, expect, test } from "bun:test";
import { localPathOr } from "./local-path.ts";

describe("localPathOr", () => {
	test("keeps a local path", () => {
		expect(localPathOr("/dashboard", "/dashboard")).toBe("/dashboard");
		expect(localPathOr("/inventory/account/1", "/dashboard")).toBe(
			"/inventory/account/1",
		);
	});

	test("falls back for full and protocol-relative URLs", () => {
		expect(localPathOr("http://localhost:9000/", "/dashboard")).toBe(
			"/dashboard",
		);
		expect(localPathOr("https://example.com", "/dashboard")).toBe("/dashboard");
		expect(localPathOr("//example.com", "/dashboard")).toBe("/dashboard");
	});

	test("falls back for missing or non-string values", () => {
		expect(localPathOr(undefined, "/dashboard")).toBe("/dashboard");
		expect(localPathOr("", "/dashboard")).toBe("/dashboard");
		expect(localPathOr(42, "/dashboard")).toBe("/dashboard");
	});
});
