import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";

describe("pdf: HSBC statements", () => {
	test("card statement", async () => {
		const file = await getFile("./test-files/hsbcCard.pdf");
		const { companyName, data } = await pdfParser(file, testUser.id);
		expect(companyName).toBe("HSBC");
		if (data.type !== "card") throw new Error("Should be card type data");

		expect(data.statementDate).toBe("2026-03-06T00:00:00.000Z");
		expect(data.dueDate).toBe("2026-03-26T00:00:00.000Z");
		expect(data.creditLimit).toBe(5400);

		const card = data.cards["HSBC VISA REVOLUTION"];
		if (!card) throw new Error("Card details not found");
		expect(card.cardNumber).toBe("4835-8500-1680-4131");
		expect(card.total).toBe(0);
		expect(card.balance).toEqual({
			currency: "SGD",
			openingBalance: 2417.6,
			closingBalance: 0,
			parsedTotal: -2417.6,
			difference: 0,
			status: "balanced",
		});
		expect(card.transactions).toBeArrayOfSize(1);
		card.transactions.forEach(testATransaction);
		expect(card.transactions[0]?.transactionDate).toBe(
			"2026-02-19T00:00:00.000Z",
		);
		expect(card.transactions[0]?.amount).toBe(2417.6);
		expect(card.transactions[0]?.description).toBe("DBS Visa Direct SG");

		expect(data.points["HSBC VISA REVOLUTION"]).toEqual({
			startBalance: 19680,
			earned: 0,
			redeemed: 0,
			expiring: 0,
			endBalance: 19680,
		});
	});

	test("card statement with transactions and wrapped description", async () => {
		const file = await getFile("./test-files/hsbcCardWithTxn.pdf");
		const { companyName, data } = await pdfParser(file, testUser.id);
		expect(companyName).toBe("HSBC");
		if (data.type !== "card") throw new Error("Should be card type data");

		expect(data.statementDate).toBe("2026-10-06T00:00:00.000Z");
		expect(data.dueDate).toBe("2026-10-26T00:00:00.000Z");
		expect(data.creditLimit).toBe(5400);

		const card = data.cards["HSBC VISA REVOLUTION"];
		if (!card) throw new Error("Card details not found");
		expect(card.cardNumber).toBe("4835-8500-1680-4131");
		expect(card.total).toBe(550.45);
		expect(card.balance).toEqual({
			currency: "SGD",
			openingBalance: 614,
			closingBalance: 550.45,
			parsedTotal: -63.55,
			difference: 0,
			status: "balanced",
		});
		expect(card.transactions).toBeArrayOfSize(2);
		card.transactions.forEach(testATransaction);

		const purchase = card.transactions[0];
		expect(purchase?.transactionDate).toBe("2026-09-17T00:00:00.000Z");
		expect(purchase?.amount).toBe(-550.45);
		expect(purchase?.description).toBe("CRA PTE LTD SINGAPORE SG");

		const payment = card.transactions[1];
		expect(payment?.transactionDate).toBe("2026-09-18T00:00:00.000Z");
		expect(payment?.amount).toBe(614);
		expect(payment?.description).toBe("DBS Visa Direct SG");

		expect(data.points["HSBC VISA REVOLUTION"]).toEqual({
			startBalance: 26262,
			earned: 6076,
			redeemed: 0,
			expiring: 0,
			endBalance: 32338,
		});
	});
});

test("card statement with multiple transactions across year boundary", async () => {
	const file = await getFile("./test-files/hsbcCardMoreTxn.pdf");
	const { companyName, data } = await pdfParser(file, testUser.id);
	expect(companyName).toBe("HSBC");
	if (data.type !== "card") throw new Error("Should be card type data");

	expect(data.statementDate).toBe("2026-01-06T00:00:00.000Z");
	expect(data.dueDate).toBe("2026-01-26T00:00:00.000Z");
	expect(data.creditLimit).toBe(5400);

	const card = data.cards["HSBC VISA REVOLUTION"];
	if (!card) throw new Error("Card details not found");
	expect(card.cardNumber).toBe("4835-8500-1680-4131");
	expect(card.total).toBe(82.73);
	expect(card.balance).toEqual({
		currency: "SGD",
		openingBalance: 0,
		closingBalance: 82.73,
		parsedTotal: 82.73,
		difference: 0,
		status: "balanced",
	});
	expect(card.transactions).toBeArrayOfSize(4);
	card.transactions.forEach(testATransaction);

	const expected = [
		{
			transactionDate: "2025-12-25T00:00:00.000Z",
			amount: -19.97,
			description: "WWW.TADA.G N019B55BB2 SINGAPORE SG",
		},
		{
			transactionDate: "2025-12-26T00:00:00.000Z",
			amount: -28.76,
			description: "WWW.TADA.G N019B5B005 SINGAPORE SG",
		},
		{
			transactionDate: "2025-12-27T00:00:00.000Z",
			amount: -18.5,
			description: "Gopay-Gojek WWW.GOJEK.COM SG",
		},
		{
			transactionDate: "2025-12-27T00:00:00.000Z",
			amount: -15.5,
			description: "Gopay-Gojek SINGAPORE SG",
		},
	];
	card.transactions.forEach((transaction, index) => {
		const item = expected[index];
		expect(transaction.transactionDate).toBe(item?.transactionDate);
		expect(transaction.amount).toBe(item?.amount);
		expect(transaction.description).toBe(item?.description);
	});

	expect(data.points["HSBC VISA REVOLUTION"]).toEqual({
		startBalance: 16440,
		earned: 84,
		redeemed: 0,
		expiring: 0,
		endBalance: 16524,
	});
});

test("card statement with OCR-confused due date month", async () => {
	const file = await getFile("./test-files/hsbcDueDate.pdf");
	const { companyName, data } = await pdfParser(file, testUser.id);
	expect(companyName).toBe("HSBC");
	if (data.type !== "card") throw new Error("Should be card type data");

	expect(data.statementDate).toBe("2026-07-06T00:00:00.000Z");
	expect(data.dueDate).toBe("2026-07-27T00:00:00.000Z");
	expect(data.creditLimit).toBe(5400);

	const card = data.cards["HSBC VISA REVOLUTION"];
	if (!card) throw new Error("Card details not found");
	expect(card.cardNumber).toBe("4835-8500-1680-4131");
	expect(card.total).toBe(0);
	expect(card.balance).toEqual({
		currency: "SGD",
		openingBalance: 1150,
		closingBalance: 0,
		parsedTotal: -1150,
		difference: 0,
		status: "balanced",
	});
	expect(card.transactions).toBeArrayOfSize(1);
	card.transactions.forEach(testATransaction);
	expect(card.transactions[0]?.transactionDate).toBe(
		"2026-06-19T00:00:00.000Z",
	);
	expect(card.transactions[0]?.amount).toBe(1150);
	expect(card.transactions[0]?.description).toBe("DBS Visa Direct SG");

	expect(data.points["HSBC VISA REVOLUTION"]).toEqual({
		startBalance: 45358,
		earned: 0,
		redeemed: 30000,
		expiring: 0,
		endBalance: 15358,
	});
});
