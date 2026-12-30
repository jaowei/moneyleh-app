import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";

describe("pdf: scb formats", () => {
	test("parse scb card statement", async () => {
		const file = await getFile("./test-files/scbCard.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			expect(Object.keys(data.cards).length).toBe(1);
			Object.values(data.cards).forEach((card) => {
				card.transactions.forEach(testATransaction);
				expect(card.transactions.length).toBe(9);
				expect(card.balance).toEqual({
					currency: "SGD",
					openingBalance: 0,
					closingBalance: 342.16,
					parsedTotal: 342.16,
					difference: 0,
					status: "balanced",
				});
				// December rows of a January statement belong to the previous year
				expect(card.transactions[0]?.transactionDate).toBe(
					"2025-12-29T00:00:00.000Z",
				);
				expect(
					card.transactions.every((t) =>
						/^\d{4}-\d{2}-\d{2}T/.test(t.transactionDate),
					),
				).toBeTrue();
			});
		} else {
			throw new Error("Shoudl be card type");
		}
	});
});
