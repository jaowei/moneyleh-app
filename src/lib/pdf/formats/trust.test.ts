import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";

describe("pdf: trust bank formats", () => {
	test("parse trust card statement: offset statement date", async () => {
		const file = await getFile("./test-files/trustCard.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			expect(Object.keys(data.cards).length).toBe(1);
			Object.values(data.cards).forEach((cardData) => {
				expect(cardData.transactions.length).toBe(5);
				cardData.transactions.forEach(testATransaction);
				expect(cardData.transactions.map((t) => t.amount)).toEqual([
					-4.35, -6.19, -21.76, -4.83, 0.32,
				]);
				expect(cardData.balance).toEqual({
					currency: "SGD",
					openingBalance: 0,
					closingBalance: 36.81,
					parsedTotal: 36.81,
					difference: 0,
					status: "balanced",
				});
			});
		} else {
			throw new Error("Should be card type data");
		}
	});
	test("parse trust card statement: straight statement date", async () => {
		const file = await getFile("./test-files/trustCard-straight.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			expect(Object.keys(data.cards).length).toBe(1);
			Object.values(data.cards).forEach((cardData) => {
				expect(cardData.transactions.length).toBe(3);
				cardData.transactions.forEach(testATransaction);
				expect(cardData.balance).toEqual({
					currency: "SGD",
					openingBalance: 41.68,
					closingBalance: 90.73,
					parsedTotal: 49.05,
					difference: 0,
					status: "balanced",
				});
				// a December row on a January statement belongs to the previous year
				expect(cardData.transactions[0]?.transactionDate).toBe(
					"2025-12-26T00:00:00.000Z",
				);
			});
		} else {
			throw new Error("Should be card type data");
		}
	});
});
