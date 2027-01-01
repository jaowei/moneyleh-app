import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";

describe("pdf: uob formats", () => {
	test("parses uob card statement", async () => {
		const file = await getFile("./test-files/uobCard.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			Object.values(data.cards).forEach((d, idx) => {
				if (idx === 0) {
					expect(d.transactions.length).toBe(10);
					expect(d.total).toBe(-289.01);
					d.transactions.forEach(testATransaction);
					expect(d.balance).toEqual({
						currency: "SGD",
						openingBalance: 902.16,
						closingBalance: 289.01,
						parsedTotal: -613.15,
						difference: 0,
						status: "balanced",
					});
				} else {
					expect(d.transactions.length).toBe(14);
					expect(d.total).toBe(-345.9);
					d.transactions.forEach(testATransaction);
					expect(d.balance).toEqual({
						currency: "SGD",
						openingBalance: 1001.57,
						closingBalance: 345.9,
						parsedTotal: -655.67,
						difference: 0,
						status: "balanced",
					});
				}
			});
		} else {
			throw Error("Should be a card statement");
		}
	});

	test("parses uob account statement", async () => {
		const file = await getFile("./test-files/uobAccountStatement.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "account") {
			expect(Object.keys(data.accounts).length).toBe(1);
			Object.values(data.accounts).forEach((d) => {
				expect(d.transactions.length).toBe(12);
				d.transactions.forEach(testATransaction);
				expect(d.balance).toEqual({
					currency: "SGD",
					openingBalance: 0,
					closingBalance: 11094.35,
					parsedTotal: 11094.35,
					difference: 0,
					status: "balanced",
				});
				expect(
					d.transactions.every((t) =>
						/^\d{4}-\d{2}-\d{2}T/.test(t.transactionDate),
					),
				).toBeTrue();
			});
		} else {
			throw Error("Should be a account statement");
		}
	});
});
