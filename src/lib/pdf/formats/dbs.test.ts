import { describe, expect, test } from "bun:test";
import { getFile, testATransaction, testUser } from "../../test.utils.ts";
import { pdfParser } from "../pdf.ts";

describe("pdf: dbs formats", () => {
	describe("dbs card", () => {
		test("use statement with re issued card and fx transactions", async () => {
			const file = await getFile("./test-files/dbsCard-fx-reissue.pdf");
			const { data } = await pdfParser(file, testUser.id);
			console.log(data);
			if ("cards" in data) {
				const cardsArr = Object.entries(data.cards);
				expect(cardsArr.length).toBe(2);
				cardsArr.forEach(([name, d], idx) => {
					if (idx === 0) {
						expect(d.transactions).toBeArrayOfSize(40);
					} else {
						expect(d.transactions).toBeArrayOfSize(20);
					}
					d.transactions.forEach(testATransaction);
					// CR-suffixed amounts (bill payments, reversals) must keep their value
					const credits = d.transactions
						.filter((t) => t.amount > 0)
						.map((t) => t.amount)
						.sort((a, b) => a - b);
					expect(credits).toEqual(
						idx === 0 ? [16.2, 180, 444.12] : [8.59, 264.01, 758.59],
					);
					expect(d.transactions.some((t) => t.amount === 0)).toBeFalse();
				});

				const pointsArr = Object.entries(data.points);
				expect(pointsArr.length).toBe(2);
				pointsArr.forEach(([name, d], idx) => {
					expect(d.expiring).toBeNumber();
				});
			} else {
				throw Error();
			}
		});
	});

	describe("dbs statement", () => {
		test("extract consolidated statement", async () => {
			const file = await getFile("./test-files/dbsAccountStatement.pdf");
			const { data } = await pdfParser(file, testUser.id);
			if ("accounts" in data && !("ordinaryAccount" in data.accounts)) {
				expect(data.accounts).toHaveProperty("My Account");
				expect(data.accounts["My Account"]?.transactions).toBeArrayOfSize(33);
				const hasBadAmount = data.accounts["My Account"]?.transactions.some(
					(t) => isNaN(t.amount),
				);
				expect(hasBadAmount).toBeFalse();
				expect(
					data.accounts["Supplementary Retirement Scheme Account"]
						?.transactions,
				).toBeArrayOfSize(0);
			} else {
				throw Error();
			}
		});
	});
});
