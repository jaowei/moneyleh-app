import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils";
import { pdfParser } from "../pdf";
import type { BrokerStatementData } from "../pdf.type";

const parse = async (path: string) => {
	const { data } = await pdfParser(await getFile(path), testUser.id);
	expect(data.type).toBe("broker");
	if (data.type !== "broker") {
		throw new Error("Expected a broker statement");
	}
	for (const transaction of data.transactions) {
		testATransaction(transaction);
	}
	return data;
};

const findTransaction = (
	data: BrokerStatementData,
	description: string,
	currency?: string,
) =>
	data.transactions.find(
		(transaction) =>
			transaction.description.includes(description) &&
			(currency === undefined || transaction.currency === currency),
	);

describe("pdf: Interactive Brokers statement", () => {
	test("2021", async () => {
		const data = await parse("./test-files/ibkr.pdf");

		expect(data.name).toBe("interactiveBrokersAccount");
		expect(data.statementDate.startsWith("2021-08-31")).toBe(true);
		expect(data.transactions).toHaveLength(8);

		expect(findTransaction(data, "VWRA Buy 6")).toMatchObject({
			amount: -683.28,
			currency: "USD",
		});
		expect(findTransaction(data, "USD.SGD", "SGD")).toMatchObject({
			amount: -995.67,
		});
		expect(findTransaction(data, "USD.SGD", "USD")).toMatchObject({
			amount: 738,
		});
		expect(findTransaction(data, "Electronic Fund Transfer")).toMatchObject({
			amount: 1000,
			currency: "SGD",
		});

		expect(data.portfolio).toHaveLength(2);
		expect(
			data.portfolio.find((holding) => holding.instrumentSymbol === "VWRA"),
		).toMatchObject({
			instrumentIsin: "IE00BK5BQT80",
			securityType: "etf",
			units: 6,
			price: 115.78,
			marketValue: 694.68,
			currency: "USD",
		});
		expect(data.portfolioValue).toBe(1016.88);
	});

	test("2024", async () => {
		const data = await parse("./test-files/ibkr-2.pdf");

		expect(data.name).toBe("interactiveBrokersAccount");
		expect(data.statementDate.startsWith("2024-10-31")).toBe(true);
		expect(data.transactions).toHaveLength(8);

		expect(findTransaction(data, "VWRA Buy 8")).toMatchObject({
			amount: -1111.36,
			currency: "USD",
		});
		expect(findTransaction(data, "USD.SGD", "SGD")).toMatchObject({
			amount: -1297,
		});
		expect(findTransaction(data, "USD.SGD", "USD")).toMatchObject({
			amount: 1007.26,
		});

		expect(data.portfolio).toHaveLength(4);
		expect(
			data.portfolio.find((holding) => holding.instrumentSymbol === "ES3"),
		).toMatchObject({
			instrumentIsin: "SG1W45939194",
			securityType: "etf",
			units: 1148,
			marketValue: 4148.87,
			currency: "SGD",
		});
		expect(data.portfolioValue).toBe(79199.56);
	});

	test("2021 September vesting lots", async () => {
		const data = await parse("./test-files/ibkr-reconcile-error.pdf");

		expect(data.statementDate.startsWith("2021-09-30")).toBe(true);
		expect(data.transactions).toHaveLength(9);
		// The aggregate IBKR position already includes the unvested grant lots.
		expect(
			data.transactions.some((transaction) =>
				transaction.description.includes("Stock Award Grant"),
			),
		).toBe(false);
		// The dividend detail and the cash-report line are the same payment.
		expect(
			data.transactions.filter((transaction) =>
				transaction.description.includes("Payment in Lieu"),
			),
		).toHaveLength(1);

		expect(data.portfolio).toHaveLength(2);
		expect(
			data.portfolio.find((holding) => holding.instrumentSymbol === "IBKR"),
		).toMatchObject({
			instrumentIsin: "US45841N1072",
			securityType: "stock",
			units: 0.2374,
			marketValue: 14.8,
			currency: "USD",
		});
		expect(data.portfolioValue).toBe(1974.64);
	});

	test("2023 September residual forex sale", async () => {
		// The forex header omits "C. Price", so Proceeds and Comm in SGD sit
		// only 29pt apart; this row used to be dropped, breaking cash reconcile.
		const data = await parse("./test-files/ibkr-reconcile-err-2.pdf");

		expect(data.statementDate.startsWith("2023-09-30")).toBe(true);
		expect(findTransaction(data, "USD.SGD Sell -0.1", "SGD")).toMatchObject({
			amount: 0.14,
		});
		expect(findTransaction(data, "USD.SGD Sell -0.1", "USD")).toMatchObject({
			amount: -0.1,
		});
	});

	test("2024 September transfer", async () => {
		const data = await parse("./test-files/ibkr-transfer.pdf");

		expect(data.statementDate.startsWith("2024-09-30")).toBe(true);
		expect(data.transactions).toHaveLength(10);
		// A position transfer is non-cash: VWRD arrives in holdings, not in cash.
		expect(
			data.transactions.some((transaction) =>
				transaction.description.includes("VWRD"),
			),
		).toBe(false);

		expect(data.portfolio).toHaveLength(4);
		expect(
			data.portfolio.find((holding) => holding.instrumentSymbol === "VWRD"),
		).toMatchObject({
			instrumentIsin: "IE00B3RBWM25",
			securityType: "etf",
			units: 143,
			marketValue: 19849.83,
			currency: "USD",
		});
		expect(data.portfolioValue).toBe(77269);
	});

	test("2026", async () => {
		const data = await parse("./test-files/ibkr-3.pdf");

		expect(data.name).toBe("interactiveBrokersAccount");
		expect(data.statementDate.startsWith("2026-03-31")).toBe(true);
		expect(data.transactions).toHaveLength(6);

		expect(
			data.transactions.find(
				(transaction) =>
					transaction.description.includes("Cash Dividend") &&
					transaction.amount === 0.44,
			),
		).toMatchObject({
			amount: 0.44,
			currency: "USD",
		});
		expect(findTransaction(data, "US Tax")).toMatchObject({
			amount: -0.13,
			currency: "USD",
		});
		expect(findTransaction(data, "ES3 Buy 630")).toMatchObject({
			amount: -3117.24,
			currency: "SGD",
		});

		expect(data.portfolio).toHaveLength(4);
		expect(data.portfolioValue).toBe(112119.99);
	});

	test("2026 April", async () => {
		const data = await parse("./test-files/ibkr-4.pdf");

		expect(data.statementDate.startsWith("2026-04-30")).toBe(true);
		expect(data.transactions).toHaveLength(9);
		expect(findTransaction(data, "Cash Dividend")).toMatchObject({
			amount: 65.44,
			currency: "USD",
		});
		expect(findTransaction(data, "USD.SGD", "SGD")).toMatchObject({
			amount: -1502.99,
		});
		expect(findTransaction(data, "USD.SGD", "USD")).toMatchObject({
			amount: 1183.18,
		});

		expect(data.portfolio).toHaveLength(4);
		expect(
			data.portfolio.find((holding) => holding.instrumentSymbol === "VWRD"),
		).toMatchObject({
			instrumentIsin: "IE00B3RBWM25",
			securityType: "etf",
			units: 143,
			marketValue: 25146.55,
			currency: "USD",
		});
		expect(data.portfolioValue).toBe(123404.52);
	});
});
