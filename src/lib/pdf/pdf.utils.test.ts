import { describe, expect, test } from "bun:test";
import { extendedDayjs } from "../dayjs";
import { parseTxnDate } from "./pdf.utils";

describe("PDF utils", () => {
	describe("parse transaction dates", () => {
		describe("all caps dates", () => {
			test("transaction in previous year", () => {
				const date = extendedDayjs("2026-01-15T00:00:00.000Z"); // jan statement
				const result = parseTxnDate("12 DEC", date.toISOString());
				expect(result).toInclude("2025-12-12");
			});
			test("single digit days", () => {
				const date = extendedDayjs("2026-01-15T00:00:00.000Z");
				const result = parseTxnDate("1 JAN", date.toISOString());
				expect(result).toInclude("2026-01-01");
			});
			test("double digit days", () => {
				const date = extendedDayjs("2026-01-15T00:00:00.000Z");
				const result = parseTxnDate("11 JAN", date.toISOString());
				expect(result).toInclude("2026-01-11");
			});
		});
		describe("pascal case dates", () => {
			test("transaction in previous year", () => {
				const date = extendedDayjs("2026-01-15T00:00:00.000Z"); // jan statement
				const result = parseTxnDate("12 Dec", date.toISOString());
				expect(result).toInclude("2025-12-12");
			});
			test("single digit days", () => {
				const date = extendedDayjs("2026-12-20T00:00:00.000Z");
				const result = parseTxnDate("1 Dec", date.toISOString());
				expect(result).toInclude("2026-12-01");
			});
			test("double digit days", () => {
				const date = extendedDayjs("2026-12-20T00:00:00.000Z");
				const result = parseTxnDate("11 Dec", date.toISOString());
				expect(result).toInclude("2026-12-11");
			});
		});
	});
});
