import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";

describe("pdf: Citibank statements", () => {
	test("card statement", async () => {
		const file = await getFile("./test-files/citiCard.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			const cards = Object.values(data.cards);
			expect(cards.length).toBe(2);
			expect(cards[0]?.cardNumber.length).toBeGreaterThan(1);
			expect(cards[1]?.cardNumber.length).toBeGreaterThan(1);
			expect(cards[0]?.transactions.length).toBe(39);
			expect(cards[1]?.transactions.length).toBe(0);
			expect(cards[0]?.balance).toEqual({
				currency: "SGD",
				openingBalance: 201.89,
				closingBalance: 1014.68,
				parsedTotal: 812.79,
				difference: 0,
				status: "balanced",
			});
			expect(cards[1]?.balance.status).toBe("notCheckable");
			cards[0]?.transactions.forEach((t) => {
				testATransaction(t);
			});
			expect(data.creditLimit).toBe(30200);
			expect(data.statementDate).toBe("2026-04-19T00:00:00.000Z");
			expect(data.dueDate).toBe("2026-05-14T00:00:00.000Z");
		} else {
			throw new Error();
		}
	});
	// citibank statements can only be downloaded separately
	// the statements belong to the same document but are split by card
	// e.g. card 1 statement is page 1 to 5, while card 2 is page 5 to end
	test("incomplete card statement", async () => {
		const file = await getFile("./test-files/citiCardNoHeader.pdf");
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			const cards = Object.values(data.cards);
			expect(cards.length).toBe(1);
			expect(cards[0]?.cardNumber.length).toBeGreaterThan(1);
			expect(cards[0]?.transactions.length).toBe(7);
			expect(cards[0]?.balance).toEqual({
				currency: "SGD",
				openingBalance: 690.13,
				closingBalance: 653.19,
				parsedTotal: -36.94,
				difference: 0,
				status: "balanced",
			});
			cards[0]?.transactions.forEach((t) => {
				testATransaction(t);
			});
			// rows with the card number wrapped after the amount must still parse
			expect(
				cards[0]?.transactions.every((t) => Number.isFinite(t.amount)),
			).toBeTrue();
			expect(cards[0]?.transactions.map((t) => t.amount)).toContain(-6.3);
			expect(data.creditLimit).toBe(0);
			expect(data.statementDate).toBe("2026-04-28T00:00:00.000Z");
			expect(data.dueDate).toBe("2026-05-23T00:00:00.000Z");
		} else {
			throw new Error();
		}
	});
	// zero balance statements show "---" as the payment due date
	test("incomplete card statement with no due date", async () => {
		const file = await getFile(
			"./test-files/citi_error_eStatement_Sep2026.pdf",
		);
		const { data } = await pdfParser(file, testUser.id);
		if (data.type === "card") {
			const cards = Object.values(data.cards);
			expect(cards.length).toBe(1);
			expect(cards[0]?.cardNumber).toBe("5425 5033 0100 4270");
			expect(cards[0]?.transactions.length).toBe(1);
			expect(cards[0]?.balance).toEqual({
				currency: "SGD",
				openingBalance: 40.82,
				closingBalance: 0,
				parsedTotal: -40.82,
				difference: 0,
				status: "balanced",
			});
			cards[0]?.transactions.forEach((t) => {
				testATransaction(t);
			});
			expect(cards[0]?.transactions[0]?.amount).toBe(40.82);
			// latest transaction date is used as the statement date
			expect(data.statementDate).toMatch(/^\d{4}-09-16T00:00:00.000Z$/);
			expect(new Date(data.statementDate).getTime()).toBeLessThanOrEqual(
				Date.now(),
			);
			expect(cards[0]?.transactions[0]?.transactionDate).toBe(
				data.statementDate,
			);
			expect(data.dueDate).toBe("");
		} else {
			throw new Error();
		}
	});
});
