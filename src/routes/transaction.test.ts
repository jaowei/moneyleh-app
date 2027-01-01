import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	jest,
	test,
} from "bun:test";
import { and, eq, inArray, like, or } from "drizzle-orm";
import { user } from "../db/auth-schema.ts";
import { db } from "../db/db.ts";
import {
	accounts,
	companies,
	holdings,
	securities,
	securityToStatementMappers,
	statementBalances,
	statementOwnerships,
	statements,
	type TransactionsUpdateSchema,
	tags,
	transactionShares,
	transactionStatements,
	transactions,
	transactionTags,
	userAccounts,
	userCards,
} from "../db/schema.ts";
import app from "../index.ts";
import { auth } from "../lib/auth.ts";
import {
	getTestUserDetails,
	jsonHeader,
	testUser,
	testUser2,
} from "../lib/test.utils.ts";
import type {
	PatchTransactionPayload,
	PostTransactionPayload,
} from "./transaction.ts";

const getSessionSpy = jest.spyOn(auth.api, "getSession");

const mockSession = (userId: string) => {
	getSessionSpy.mockResolvedValue({
		user: { id: userId },
		session: { id: "test-session", userId },
	} as never);
};

describe("/api/transaction", () => {
	db.run("PRAGMA busy_timeout = 5000;");
	const fixedDate = "fixed-date";
	const testTransaction = {
		transactionDate: fixedDate,
		description: "test-description",
		currency: "SGD",
		amount: 123,
		userId: testUser.id,
		accountId: 1,
	};

	const transactionCleanup = async () => {
		try {
			const txnToDelete = await db
				.select()
				.from(transactions)
				.where(eq(transactions.userId, testUser.id));
			if (txnToDelete.length) {
				for (const target of txnToDelete) {
					console.log("----- Deleting transaction!");
					await db
						.delete(transactionTags)
						.where(eq(transactionTags.transactionId, target.id));
					await db
						.delete(transactionStatements)
						.where(eq(transactionStatements.transactionId, target.id));
					await db
						.delete(transactionShares)
						.where(eq(transactionShares.transactionId, target.id));
				}
				await db.delete(transactions).where(
					inArray(
						transactions.id,
						txnToDelete.map((target) => target.id),
					),
				);
			}
		} catch (e) {
			console.log("Error deleting", e);
			console.log(
				"You probably need to delete a row from transactionsTag table",
			);
		}
	};

	const statementCleanup = async () => {
		const results = await db
			.select()
			.from(statements)
			.where(eq(statements.userId, testUser.id));
		const statementIds = results.map((r) => r.id);
		await db
			.delete(transactionStatements)
			.where(inArray(transactionStatements.statementId, statementIds));
		await db.delete(statements).where(inArray(statements.id, statementIds));
	};

	const assignmentCleanup = async () => {
		await db.delete(userCards).where(eq(userCards.userId, testUser.id));
		await db.delete(userAccounts).where(eq(userAccounts.userId, testUser.id));
	};

	describe("create", () => {
		let splitTestTag: { id: number; description: string };
		beforeAll(async () => {
			await db.insert(user).values(testUser2).onConflictDoNothing();
			const inserted = await db
				.insert(tags)
				.values({ description: "split-test-tag" })
				.onConflictDoNothing()
				.returning();
			if (inserted[0]) {
				splitTestTag = inserted[0];
			} else {
				const existing = await db
					.select()
					.from(tags)
					.where(eq(tags.description, "split-test-tag"));
				splitTestTag = existing[0]!;
			}
		});
		afterAll(async () => {
			await db.delete(tags).where(eq(tags.id, splitTestTag.id));
		});
		afterEach(async () => {
			await transactionCleanup();
			await statementCleanup();
		});

		test("inserts when transactions are similar in the same statement", async () => {
			const testPayload: PostTransactionPayload = {
				transactions: [testTransaction, testTransaction],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testPayload),
				...jsonHeader,
			});
			expect(res.status).toBe(201);
		});

		test("persists card balance and returns statement detail", async () => {
			const statementDate = "2026-08-20T00:00:00.000Z";
			const transactionDate = "2026-08-10T00:00:00.000Z";
			const balance = {
				currency: "SGD",
				openingBalance: 100,
				closingBalance: 150,
				parsedTotal: 50,
				difference: 0,
				status: "balanced" as const,
			};
			const payload: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						transactionDate,
						accountId: undefined,
						cardId: 1,
					},
				],
				statementInfo: { statementDate, statementOwnershipId: 1 },
				cardInfo: { cardId: 1, cardName: "test-card", balance },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(payload),
				...jsonHeader,
			});
			expect(res.status).toBe(201);
			const created = (await res.json()) as { statementId: number };

			const statement = (
				await db
					.select()
					.from(statements)
					.where(eq(statements.statementDate, statementDate))
			)[0];
			if (!statement) throw new Error("statement not persisted");
			expect(created.statementId).toBe(statement.id);

			const manualTxn = (
				await db
					.insert(transactions)
					.values({
						...testTransaction,
						transactionDate: "2026-08-15T00:00:00.000Z",
						accountId: undefined,
						cardId: 1,
					})
					.returning()
			)[0];
			if (!manualTxn) throw new Error("manual txn not inserted");
			const balanceRows = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(balanceRows).toHaveLength(1);
			expect(balanceRows[0]?.openingBalance).toBe(100);
			expect(balanceRows[0]?.closingBalance).toBe(150);
			expect(balanceRows[0]?.parsedTotal).toBe(50);
			expect(balanceRows[0]?.status).toBe("balanced");
			expect(balanceRows[0]?.periodEnd).toBe(statementDate);

			mockSession(testUser.id);
			const detailRes = await app.request(
				`/api/admin/statement/${statement.id}`,
			);
			expect(detailRes.status).toBe(200);
			const detail = (await detailRes.json()) as any;
			expect(detail.data.id).toBe(statement.id);
			expect(detail.data.balances).toHaveLength(1);
			expect(detail.data.balances[0].difference).toBe(0);
			expect(detail.data.reconciliations).toHaveLength(1);
			expect(detail.data.reconciliations[0].status).toBe("mismatch");
			expect(
				detail.data.reconciliations[0].candidates.some(
					(candidate: { transactionId: number }) =>
						candidate.transactionId === manualTxn.id,
				),
			).toBeTrue();
			expect(detail.data.transactions).toHaveLength(1);
			expect(detail.data.transactions[0].description).toBe(
				testTransaction.description,
			);
			expect(detail.data.period.start).toBe(transactionDate);
			expect(detail.data.unlinkedTransactions).toHaveLength(1);
			expect(detail.data.unlinkedTransactions[0].id).toBe(manualTxn.id);

			const listRes = await app.request(
				`/api/transaction/${testUser.id}?type=card&cardId=1&limit=100`,
			);
			expect(listRes.status).toBe(200);
			const list = (await listRes.json()) as any;
			const linkedTxn = list.transactions.find(
				(t: { transactionDate: string }) =>
					t.transactionDate === transactionDate,
			);
			expect(linkedTxn.statements.map((s: { id: number }) => s.id)).toContain(
				statement.id,
			);
			expect(list.statementOptions.map((s: { id: number }) => s.id)).toContain(
				statement.id,
			);

			const filteredRes = await app.request(
				`/api/transaction/${testUser.id}?type=card&cardId=1&limit=100&statementId=${statement.id}`,
			);
			expect(filteredRes.status).toBe(200);
			const filtered = (await filteredRes.json()) as any;
			expect(
				filtered.transactions.some(
					(t: { id: number }) => t.id === manualTxn.id,
				),
			).toBeFalse();
			expect(filtered.transactions).toHaveLength(1);

			getSessionSpy.mockResolvedValue(null as never);
			const unauthRes = await app.request(
				`/api/admin/statement/${statement.id}`,
			);
			expect(unauthRes.status).toBe(401);

			const delRes = await app.request(`/api/admin/statement/${statement.id}`, {
				method: "DELETE",
			});
			expect(delRes.status).toBe(200);
			const remainingBalances = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(remainingBalances).toHaveLength(0);
		});

		test("backfills balance for an existing card statement from PDF", async () => {
			const ownership = (
				await db
					.select()
					.from(statementOwnerships)
					.where(
						eq(statementOwnerships.identifier, "DBS ALTITUDE VISA SIGNATURE"),
					)
			)[0];
			if (!ownership?.cardId) throw new Error("ownership not seeded");
			const statementDate = "2025-09-12T00:00:00.000Z";
			const statement = (
				await db
					.insert(statements)
					.values({
						statementDate,
						userId: testUser.id,
						statementOwnershipId: ownership.id,
					})
					.returning()
			)[0];
			if (!statement) throw new Error("statement not inserted");

			mockSession(testUser.id);
			const postPdf = (filePath: string) => {
				const form = new FormData();
				form.append("file", Bun.file(filePath));
				return app.request(`/api/admin/statement/${statement.id}/recheck`, {
					method: "POST",
					body: form,
				});
			};

			const res = await postPdf("./test-files/dbsCard-fx-reissue.pdf");
			expect(res.status).toBe(200);
			const body = (await res.json()) as any;
			expect(body.data.balance.status).toBe("balanced");
			expect(body.data.balance.openingBalance).toBe(444.12);
			expect(body.data.balance.closingBalance).toBe(10148.58);

			const balanceRows = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(balanceRows).toHaveLength(1);
			expect(balanceRows[0]?.cardId).toBe(ownership.cardId);
			expect(balanceRows[0]?.status).toBe("balanced");

			// Re-uploading the same PDF updates the existing row rather than duplicating.
			const secondRes = await postPdf("./test-files/dbsCard-fx-reissue.pdf");
			expect(secondRes.status).toBe(200);
			const updatedRows = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(updatedRows).toHaveLength(1);

			const mismatchRes = await postPdf("./test-files/trustCard.pdf");
			expect(mismatchRes.status).toBe(400);
			expect(await mismatchRes.text()).toInclude("does not match");
		});

		test("backfills balance for an existing account statement from PDF", async () => {
			const ownership = (
				await db
					.select()
					.from(statementOwnerships)
					.where(eq(statementOwnerships.identifier, "My Account"))
			)[0];
			if (!ownership?.accountId)
				throw new Error("account ownership not seeded");
			const statementDate = "2025-09-30T00:00:00.000Z";
			const statement = (
				await db
					.insert(statements)
					.values({
						statementDate,
						userId: testUser.id,
						statementOwnershipId: ownership.id,
					})
					.returning()
			)[0];
			if (!statement) throw new Error("statement not inserted");

			mockSession(testUser.id);
			const form = new FormData();
			form.append("file", Bun.file("./test-files/dbsAccountStatement.pdf"));
			const res = await app.request(
				`/api/admin/statement/${statement.id}/recheck`,
				{ method: "POST", body: form },
			);
			expect(res.status).toBe(200);
			const body = (await res.json()) as any;
			expect(body.data.balance).toEqual({
				currency: "SGD",
				openingBalance: 1196.44,
				closingBalance: 1306.88,
				parsedTotal: 110.44,
				difference: 0,
				status: "balanced",
			});

			const balanceRows = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(balanceRows).toHaveLength(1);
			expect(balanceRows[0]?.accountId).toBe(ownership.accountId);
			expect(balanceRows[0]?.cardId).toBeNull();
			expect(balanceRows[0]?.status).toBe("balanced");
		});

		test("persists account balance when saving an account statement", async () => {
			const ownership = (
				await db
					.select()
					.from(statementOwnerships)
					.where(eq(statementOwnerships.identifier, "My Account"))
			)[0];
			if (!ownership?.accountId)
				throw new Error("account ownership not seeded");
			const statementDate = "2026-08-22T00:00:00.000Z";
			const balance = {
				currency: "SGD",
				openingBalance: 10,
				closingBalance: 25,
				parsedTotal: 15,
				difference: 0,
				status: "balanced" as const,
			};
			const payload: PostTransactionPayload = {
				transactions: [{ ...testTransaction, accountId: ownership.accountId }],
				statementInfo: { statementDate, statementOwnershipId: ownership.id },
				accountInfo: {
					accountId: ownership.accountId,
					accountName: "My Account",
					balance,
				},
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(payload),
				...jsonHeader,
			});
			expect(res.status).toBe(201);
			const statement = (
				await db
					.select()
					.from(statements)
					.where(eq(statements.statementDate, statementDate))
			)[0];
			if (!statement) throw new Error("statement not persisted");
			const balanceRows = await db
				.select()
				.from(statementBalances)
				.where(eq(statementBalances.statementId, statement.id));
			expect(balanceRows).toHaveLength(1);
			expect(balanceRows[0]?.accountId).toBe(ownership.accountId);
			expect(balanceRows[0]?.openingBalance).toBe(10);
			expect(balanceRows[0]?.closingBalance).toBe(25);
		});

		test("does not insert into db: no transactions", async () => {
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify({
					transactions: [],
					statementInfo: { statementDate: new Date().toISOString() },
					accountInfo: { accountId: 1, accountName: "test-account" },
				}),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
		});

		test("inserts into db: no tags", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [testTransaction],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(201);
		});

		test("does not insert into db: invalid tag", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						tags: [
							{
								id: -1,
								description: "",
							},
						],
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Too small");
		});

		test("does not insert into db: tag not in db", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						tags: [
							{
								id: 100000,
								description: "some-random-tag",
							},
						],
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Tag does not exist");
		});

		test("inserts into db: only once, test db transaction", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						transactionDate: fixedDate,
						tags: [],
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(201);

			const txnNotAdded = {
				...testTransaction,
				amount: 777,
				description: "desc2",
			};
			const secondRes = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify({
					...testTransactions,
					transactions: [txnNotAdded, ...(testTransactions.transactions ?? [])],
					accountInfo: { accountId: 1, accountName: "test-account" },
				}),
				...jsonHeader,
			});
			expect(secondRes.status).toBe(400);
			const errText = await secondRes.text();
			expect(errText).toInclude("already added");
			expect(errText).toInclude("Statement");
			const queryRes = db
				.select()
				.from(transactions)
				.where(
					and(
						eq(transactions.amount, txnNotAdded.amount),
						eq(transactions.description, txnNotAdded.description),
					),
				)
				.all();
			expect(queryRes.length).toBe(0);
		});

		test("does not insert into db: accountInfo missing accountId", async () => {
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify({
					transactions: [testTransaction],
					statementInfo: {
						statementDate: new Date().toISOString(),
						statementOwnershipId: 1,
					},
					accountInfo: { accountName: "test-account" },
					companyId: 1,
				}),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude(
				"accountInfo.accountId must be a number",
			);
		});

		test("does not insert into db: invalid payload", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						tags: [],
						cardId: 1,
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				cardInfo: { cardId: 1, cardName: "test-card" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("both cannot be empty and filled");
		});

		test("inserts into db: with split and no tags", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						tags: [],
						split: {
							share: 50,
							userId: testUser2.id,
						},
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(201);

			const insertedTxns = await db
				.select()
				.from(transactions)
				.where(
					and(
						eq(transactions.userId, testUser.id),
						eq(transactions.description, testTransaction.description),
					),
				);
			expect(insertedTxns.length).toBe(1);

			if (!insertedTxns[0]) throw new Error();

			const shares = await db
				.select()
				.from(transactionShares)
				.where(eq(transactionShares.transactionId, insertedTxns[0].id));
			expect(shares.length).toBe(2);

			const otherUserShare = shares.find((s) => s.userId === testUser2.id);
			expect(otherUserShare).toBeDefined();
			expect(otherUserShare?.share).toBe(50);

			const insertingUserShare = shares.find((s) => s.userId === testUser.id);
			expect(insertingUserShare).toBeDefined();
			expect(insertingUserShare?.share).toBe(50);
		});

		test("inserts into db: with split and tags", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					{
						...testTransaction,
						split: {
							share: 70,
							userId: testUser2.id,
						},
						tags: [
							{ id: splitTestTag.id, description: splitTestTag.description },
						],
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				accountInfo: { accountId: 1, accountName: "test-account" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(201);

			const insertedTxns = await db
				.select()
				.from(transactions)
				.where(
					and(
						eq(transactions.userId, testUser.id),
						eq(transactions.description, testTransaction.description),
					),
				);
			expect(insertedTxns.length).toBe(1);
			if (!insertedTxns[0]) throw new Error();

			const shares = await db
				.select()
				.from(transactionShares)
				.where(eq(transactionShares.transactionId, insertedTxns[0].id));
			expect(shares.length).toBe(2);

			const otherUserShare = shares.find((s) => s.userId === testUser2.id);
			expect(otherUserShare).toBeDefined();
			expect(otherUserShare?.share).toBe(70);

			const insertingUserShare = shares.find((s) => s.userId === testUser.id);
			expect(insertingUserShare).toBeDefined();
			expect(insertingUserShare?.share).toBe(30);

			const txnTags = await db
				.select()
				.from(transactionTags)
				.where(eq(transactionTags.transactionId, insertedTxns[0].id));
			expect(txnTags.length).toBe(1);
			expect(txnTags[0]?.tagId).toBe(splitTestTag.id);
		});
	});

	describe("create then get", () => {
		afterAll(async () => {
			await transactionCleanup();
			await statementCleanup();
			await assignmentCleanup();
		});

		test("inserts into db", async () => {
			const testTransactions: PostTransactionPayload = {
				transactions: [
					testTransaction,
					{
						...testTransaction,
						accountId: undefined,
						amount: 1234,
						cardId: 1,
					},
				],
				statementInfo: {
					statementDate: new Date().toISOString(),
					statementOwnershipId: 1,
				},
				cardInfo: { cardId: 1, cardName: "test-card" },
				companyId: 1,
			};
			const res = await app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(testTransactions),
				...jsonHeader,
			});
			expect(res.status).toBe(201);
		});

		test("get per user per account", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=account&accountId=1`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(200);
			const resData = (await res.json()) as { transactions: any[] };
			expect(resData.transactions.length).toBe(1);
			expect(resData.transactions[0].accountName).toBe("multiplier");
		});

		test("get per user per card", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=card&cardId=1`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(200);
			const resData = (await res.json()) as { transactions: any[] };
			expect(resData.transactions.length).toBe(1);
			expect(resData.transactions[0].cardName).toBe("altitude visa signature");
		});
	});

	describe("get transactions", () => {
		const accountId = 1;
		beforeAll(async () => {
			const testTxn = {
				id: 9999,
				transactionDate: "2020-12-31T16:00:00.000Z",
				amount: 100,
				description: "test-description",
				currency: "SGD",
				userId: testUser.id,
				accountId,
			};
			await db
				.insert(transactions)
				.values([
					testTxn,
					{
						...testTxn,
						currency: "USD",
						id: 9998,
						transactionDate: "2021-12-31T16:00:00.000Z",
					},
					{
						...testTxn,
						id: 99997,
						transactionDate: "2021-03-31T16:00:00.000Z",
					},
				])
				.onConflictDoNothing();
		});
		afterAll(async () => {
			await db.delete(transactions).where(eq(transactions.userId, testUser.id));
		});
		test("get for an invalid user", async () => {
			const res = await app.request(
				`/api/transaction/invalidUserId?type=card&cardId=1`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(404);
		});

		test("get per user invalid query", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=card&accountId=${accountId}`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("received NaN");
		});

		test("get per user missing some id param", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=card`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("received NaN");
		});

		test("get per user missing type param", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?accountId=${accountId}`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Invalid discriminator value");
		});

		test("get per user no transactions per filter", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=account&accountId=1000`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(200);
			const resData = (await res.json()) as any;
			expect(resData.transactions).toBeArrayOfSize(0);
		});

		test("get per user: transactions", async () => {
			const res = await app.request(
				`/api/transaction/${testUser.id}?type=account&accountId=${accountId}`,
				{
					method: "GET",
				},
			);
			expect(res.status).toBe(200);
			const resData = (await res.json()) as any;
			expect(resData.transactions).toBeArrayOfSize(3);
			expect(resData.transactionCount).toBe(3);
			expect(resData.valueByCurrency).toHaveProperty("SGD");
			expect(resData.valueByCurrency).toHaveProperty("USD");
			expect(resData.chartData).toMatchObject({
				SGD: {
					labels: ["2020-12", "2021-01", "2021-02", "2021-03"],
					movementValues: [100, 0, 0, 100],
					balanceValues: [100, 100, 100, 200],
				},
				USD: {
					labels: ["2021-12"],
					movementValues: [100],
					balanceValues: [100],
				},
			});
		});
	});

	describe("update transactions", () => {
		const testDate = "test-date";
		const testTagName = "test-tag-txn";
		afterEach(async () => {
			const testTxn = await db
				.select()
				.from(transactions)
				.where(eq(transactions.transactionDate, testDate));
			for (const t of testTxn) {
				await db
					.delete(transactionTags)
					.where(eq(transactionTags.transactionId, t.id));
				await db
					.delete(transactions)
					.where(eq(transactions.transactionDate, testDate));
			}
			await db.delete(tags).where(like(tags.description, `%${testTagName}%`));
		});
		test("update a transaction", async () => {
			const testTag = await db
				.insert(tags)
				.values({ description: `${testTagName}1` })
				.returning();
			const testTag2 = await db
				.insert(tags)
				.values({ description: `${testTagName}2` })
				.returning();
			const testTransaction = await db
				.insert(transactions)
				.values({
					transactionDate: testDate,
					amount: 0,
					description: "test-description",
					currency: "SGD",
					userId: testUser.id,
				})
				.returning();
			if (!testTransaction[0]) throw new Error("did not make test transaction");
			if (!testTag[0]) throw new Error("did not make test transaction");
			if (!testTag2[0]) throw new Error("did not make test transaction");
			await db
				.insert(transactionTags)
				.values({ transactionId: testTransaction[0].id, tagId: testTag[0].id });
			const transactionUpdatePayload: PatchTransactionPayload["transactions"][0] =
				{
					id: testTransaction[0].id,
					amount: 999,
					description: "I was updated!",
					tags: [
						{
							id: testTag[0].id,
							description: "test-tag",
						},
						{ id: testTag2[0].id, description: "test-tag2" },
					],
				};
			const res = await app.request(`/api/transaction/${testUser.id}`, {
				method: "PATCH",
				body: JSON.stringify({
					transactions: [transactionUpdatePayload],
				}),
				...jsonHeader,
			});
			const transactionAfter = await db
				.select()
				.from(transactions)
				.where(eq(transactions.id, testTransaction[0].id));
			const transactionTagAfter = await db
				.select()
				.from(transactionTags)
				.where(eq(transactionTags.transactionId, testTransaction[0].id));
			expect(res.status).toBe(200);
			expect(transactionAfter[0]?.description).toBe(
				transactionUpdatePayload.description,
			);
			expect(transactionAfter[0]?.amount).toBe(transactionUpdatePayload.amount);
			expect(transactionTagAfter.length).toBe(2);
		});
		test("fails update when tag is invalid", async () => {
			const testTransaction = await db
				.insert(transactions)
				.values({
					transactionDate: testDate,
					amount: 0,
					description: "test-description",
					currency: "SGD",
					userId: testUser.id,
				})
				.returning();
			if (!testTransaction[0]) throw new Error("did not make test transaction");
			const transactionUpdatePayload: PatchTransactionPayload["transactions"][0] =
				{
					id: testTransaction[0].id,
					amount: 999,
					description: "I was updated!",
					tags: [
						{
							id: 0,
							description: "test-tag",
						},
					],
				};
			const res = await app.request(`/api/transaction/${testUser.id}`, {
				method: "PATCH",
				body: JSON.stringify({
					transactions: [transactionUpdatePayload],
				}),
				...jsonHeader,
			});
			const transactionTagAfter = await db
				.select()
				.from(transactionTags)
				.where(eq(transactionTags.transactionId, testTransaction[0].id));
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Could not update tag");
			expect(transactionTagAfter.length).toBe(0);
		});
		test("fails on invalid transaction id", async () => {
			await db.insert(transactions).values({
				transactionDate: testDate,
				amount: 0,
				description: "test-description",
				currency: "SGD",
				userId: testUser.id,
			});
			const transactionUpdatePayload: TransactionsUpdateSchema = {
				id: 1000,
				amount: 999,
				description: "I was updated!",
			};
			const res = await app.request(`/api/transaction/${testUser.id}`, {
				method: "PATCH",
				body: JSON.stringify({
					transactions: [
						{
							...transactionUpdatePayload,
							id: 100000,
						},
					],
				}),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Could not update transaction");
		});
		test("fails when no transaction id is available", async () => {
			const transactionUpdatePayload: TransactionsUpdateSchema = {
				amount: 999,
				description: "I was updated!",
			};
			const res = await app.request(`/api/transaction/${testUser.id}`, {
				method: "PATCH",
				body: JSON.stringify({
					transactions: [transactionUpdatePayload],
				}),
				...jsonHeader,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("Invalid input");
		});
		test("fails when mixed valid and invalid transactions", async () => {
			const newTransaction = {
				transactionDate: testDate,
				amount: 0,
				description: "test-description",
				currency: "SGD",
				userId: testUser.id,
			};
			const testTransaction = await db
				.insert(transactions)
				.values(newTransaction)
				.returning();
			const transactionUpdatePayload: TransactionsUpdateSchema = {
				id: testTransaction?.[0]?.id,
				amount: 999,
				description: "I was updated!",
			};
			const res = await app.request(`/api/transaction/${testUser.id}`, {
				method: "PATCH",
				body: JSON.stringify({
					transactions: [
						transactionUpdatePayload,
						{ ...transactionUpdatePayload, id: -1 },
					],
				}),
				...jsonHeader,
			});
			const result = await db
				.select()
				.from(transactions)
				.where(eq(transactions.id, testTransaction?.[0]?.id || 0));
			expect(res.status).toBe(400);
			expect(result?.[0]?.amount).toBe(newTransaction.amount);
			expect(await res.text()).toInclude("Could not update transaction");
		});
	});

	describe("create per card/account", () => {
		test("fails to insert into db: invalid file", async () => {
			const formData = new FormData();
			const testFile = Bun.file("./test-files/dbsCard.pdf");
			formData.append("file", testFile);
			formData.append("userId", testUser.id);
			formData.append("accountId", "1");
			const res = await app.request("/api/transaction/csv", {
				method: "POST",
				body: formData,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("text/csv");
		});

		test("fails to insert into db: no account/card id", async () => {
			const formData = new FormData();
			const testFile = Bun.file("./test-files/migrationTest.csv");
			formData.append("file", testFile);
			formData.append("userId", testUser.id);
			const res = await app.request("/api/transaction/csv", {
				method: "POST",
				body: formData,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude(
				"An account id or card id is required",
			);
		});

		test("fails to insert into db: both account/card id", async () => {
			const formData = new FormData();
			const testFile = Bun.file("./test-files/migrationTest.csv");
			formData.append("file", testFile);
			formData.append("userId", testUser.id);
			formData.append("accountId", "1");
			formData.append("cardId", "1");
			const res = await app.request("/api/transaction/csv", {
				method: "POST",
				body: formData,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude(
				"An account id or card id is required",
			);
		});

		test("fails to insert into db: unknown user", async () => {
			const formData = new FormData();
			const testFile = Bun.file("./test-files/migrationTest.csv");
			formData.append("file", testFile);
			formData.append("userId", "whoareyou");
			formData.append("cardId", "1");
			const res = await app.request("/api/transaction/csv", {
				method: "POST",
				body: formData,
			});
			expect(res.status).toBe(404);
			expect(await res.text()).toInclude("not found");
		});

		test("fails to insert into db: account/card not assigned", async () => {
			const formData = new FormData();
			const testFile = Bun.file("./test-files/migrationTest.csv");
			formData.append("file", testFile);
			formData.append("userId", testUser.id);
			formData.append("accountId", "100000");
			const res = await app.request("/api/transaction/csv", {
				method: "POST",
				body: formData,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("has not been assigned");
		});

		describe("insert and delete all", () => {
			afterAll(async () => {
				const testTxns = await db
					.select()
					.from(transactions)
					.where(eq(transactions.userId, testUser.id));
				const testTxnIds = testTxns.map((t) => t.id);
				await db
					.delete(transactionTags)
					.where(inArray(transactionTags.transactionId, testTxnIds));
				await db
					.delete(transactionStatements)
					.where(inArray(transactionStatements.transactionId, testTxnIds));
				await db
					.delete(transactions)
					.where(eq(transactions.userId, testUser.id));
				await db
					.delete(userAccounts)
					.where(eq(userAccounts.userId, testUser.id));
			});
			test("inserts into db", async () => {
				const accountId = 1;
				await db
					.insert(userAccounts)
					.values({
						userId: testUser.id,
						accountId,
					})
					.onConflictDoNothing();
				const formData = new FormData();
				const testFile = Bun.file("./test-files/migrationTest.csv");
				formData.append("file", testFile);
				formData.append("userId", testUser.id);
				formData.append("accountId", `${accountId}`);
				const res = await app.request("/api/transaction/csv", {
					method: "POST",
					body: formData,
				});
				expect(res.status).toBe(201);
				const sampleTxns = db
					.select()
					.from(transactions)
					.where(eq(transactions.userId, testUser.id))
					.limit(5)
					.all();
				expect(sampleTxns?.[0]?.userId).toBe(testUser.id);
			});
		});
	});

	describe("portfolio holdings", () => {
		const fundName = "Test Global Short Duration Fund";
		const reuseFundName = "Test Reuse Bond Fund";
		const testAccountName = `portfolio-test-account-${Date.now()}`;
		let chocolateCompanyId = 0;
		let chocolateAccountId = 0;
		let chocolateOwnershipId = 0;
		const tempOwnershipIds: number[] = [];
		const tempAccountIds: number[] = [];

		const holdingPayload = (overrides: Record<string, unknown> = {}) => ({
			instrumentName: fundName,
			units: 100.5,
			price: 1.25,
			marketValue: 125.625,
			currency: "SGD",
			securityType: "managedFund" as const,
			unrealisedGain: 5.5,
			unrealisedGainPct: 4.5,
			allocationPct: 10,
			...overrides,
		});

		const postHoldings = async (payload: Record<string, unknown>) =>
			app.request("/api/transaction", {
				method: "POST",
				body: JSON.stringify(payload),
				...jsonHeader,
			});

		const createOwnership = async (accountId: number) => {
			const [ownership] = await db
				.insert(statementOwnerships)
				.values({
					identifier: `portfolio-test-${Date.now()}-${tempOwnershipIds.length}`,
					accountId,
				})
				.returning();
			if (!ownership) throw new Error("Could not create ownership");
			tempOwnershipIds.push(ownership.id);
			return ownership;
		};

		const createAccount = async () => {
			const [account] = await db
				.insert(accounts)
				.values({
					name: `${testAccountName}-${tempAccountIds.length}`,
					companyId: chocolateCompanyId,
				})
				.returning();
			if (!account) throw new Error("Could not create account");
			tempAccountIds.push(account.id);
			return account;
		};

		beforeAll(async () => {
			const [company] = await db
				.select()
				.from(companies)
				.where(eq(companies.name, "Chocolate Finance"));
			if (!company) throw new Error("Chocolate Finance not seeded");
			chocolateCompanyId = company.id;
			const [account] = await db
				.select()
				.from(accounts)
				.where(
					and(
						eq(accounts.companyId, company.id),
						eq(accounts.name, "chocolate managed account"),
					),
				);
			if (!account) throw new Error("Chocolate account not seeded");
			chocolateAccountId = account.id;
			const [ownership] = await db
				.select()
				.from(statementOwnerships)
				.where(eq(statementOwnerships.accountId, account.id));
			if (!ownership) throw new Error("Chocolate ownership not seeded");
			chocolateOwnershipId = ownership.id;
		});

		afterAll(async () => {
			await db.delete(holdings).where(eq(holdings.userId, testUser.id));
			const ownershipIds = [chocolateOwnershipId, ...tempOwnershipIds];
			const userStatements = await db
				.select({ id: statements.id })
				.from(statements)
				.where(
					and(
						eq(statements.userId, testUser.id),
						inArray(statements.statementOwnershipId, ownershipIds),
					),
				);
			if (userStatements.length) {
				await db.delete(statements).where(
					inArray(
						statements.id,
						userStatements.map((s) => s.id),
					),
				);
			}
			await db
				.delete(securityToStatementMappers)
				.where(
					and(
						eq(securityToStatementMappers.companyId, chocolateCompanyId),
						inArray(securityToStatementMappers.identifier, [
							fundName,
							reuseFundName,
						]),
					),
				);
			await db
				.delete(securities)
				.where(inArray(securities.name, [fundName, reuseFundName]));
			if (tempOwnershipIds.length) {
				await db
					.delete(statementOwnerships)
					.where(inArray(statementOwnerships.id, tempOwnershipIds));
			}
			if (tempAccountIds.length) {
				await db
					.delete(userAccounts)
					.where(inArray(userAccounts.accountId, tempAccountIds));
				await db.delete(accounts).where(inArray(accounts.id, tempAccountIds));
			}
		});

		test("persists holdings without any transactions", async () => {
			const statementDate = "2025-09-30T15:59:59.999Z";
			const res = await postHoldings({
				holdings: [holdingPayload()],
				statementInfo: {
					statementDate,
					statementOwnershipId: chocolateOwnershipId,
				},
				accountInfo: {
					accountId: chocolateAccountId,
					accountName: "chocolate managed account",
				},
				companyId: chocolateCompanyId,
				userId: testUser.id,
			});
			expect(res.status).toBe(201);

			const [createdSecurity] = await db
				.select()
				.from(securities)
				.where(eq(securities.name, fundName));
			expect(createdSecurity).toMatchObject({
				isin: null,
				symbol: null,
				securityType: "managedFund",
				currency: "SGD",
			});

			const [mapper] = await db
				.select()
				.from(securityToStatementMappers)
				.where(
					and(
						eq(securityToStatementMappers.companyId, chocolateCompanyId),
						eq(securityToStatementMappers.identifier, fundName),
					),
				);
			expect(mapper?.securityId).toBe(createdSecurity?.id);

			const saved = await db
				.select()
				.from(holdings)
				.where(
					and(
						eq(holdings.userId, testUser.id),
						eq(holdings.accountId, chocolateAccountId),
					),
				);
			expect(saved).toHaveLength(1);
			expect(saved[0]).toMatchObject({
				securityId: createdSecurity?.id,
				units: 100.5,
				price: 1.25,
				marketValue: 125.625,
				currency: "SGD",
				asOfDate: statementDate,
				unrealisedGain: 5.5,
			});
			expect(saved[0]?.statementId).toBeNumber();
			expect(JSON.parse(saved[0]?.extra ?? "{}")).toEqual({
				unrealisedGainPct: 4.5,
				allocationPct: 10,
			});
		});

		test("rejects holdings without a user id", async () => {
			const res = await postHoldings({
				holdings: [holdingPayload()],
				statementInfo: {
					statementDate: "2025-09-30T15:59:59.999Z",
					statementOwnershipId: chocolateOwnershipId,
				},
				accountInfo: { accountId: chocolateAccountId, accountName: "acc" },
				companyId: chocolateCompanyId,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("User id is not provided");
		});

		test("rejects holdings without an account", async () => {
			const res = await postHoldings({
				holdings: [holdingPayload()],
				statementInfo: {
					statementDate: "2025-09-30T15:59:59.999Z",
					statementOwnershipId: chocolateOwnershipId,
				},
				companyId: chocolateCompanyId,
				userId: testUser.id,
			});
			expect(res.status).toBe(400);
			expect(await res.text()).toInclude("against an account");
		});

		test("reuses the security and mapper across statements", async () => {
			const account = await createAccount();
			const firstOwnership = await createOwnership(account.id);
			const secondOwnership = await createOwnership(account.id);
			const payload = {
				holdings: [holdingPayload({ instrumentName: reuseFundName })],
				accountInfo: { accountId: account.id, accountName: account.name },
				companyId: chocolateCompanyId,
				userId: testUser.id,
			};

			const firstRes = await postHoldings({
				...payload,
				statementInfo: {
					statementDate: "2025-09-30T15:59:59.999Z",
					statementOwnershipId: firstOwnership.id,
				},
			});
			expect(firstRes.status).toBe(201);
			const secondRes = await postHoldings({
				...payload,
				holdings: [
					holdingPayload({ instrumentName: reuseFundName, units: 200 }),
				],
				statementInfo: {
					statementDate: "2025-10-31T15:59:59.999Z",
					statementOwnershipId: secondOwnership.id,
				},
			});
			expect(secondRes.status).toBe(201);

			const createdSecurities = await db
				.select()
				.from(securities)
				.where(eq(securities.name, reuseFundName));
			expect(createdSecurities).toHaveLength(1);
			const mappers = await db
				.select()
				.from(securityToStatementMappers)
				.where(
					and(
						eq(securityToStatementMappers.companyId, chocolateCompanyId),
						eq(securityToStatementMappers.identifier, reuseFundName),
					),
				);
			expect(mappers).toHaveLength(1);

			const snapshots = await db
				.select()
				.from(holdings)
				.where(eq(holdings.accountId, account.id));
			expect(snapshots).toHaveLength(2);
			expect(
				snapshots.every((s) => s.securityId === mappers[0]?.securityId),
			).toBe(true);
		});

		test("rejects a second holding for the same instrument and date", async () => {
			const account = await createAccount();
			const firstOwnership = await createOwnership(account.id);
			const secondOwnership = await createOwnership(account.id);
			const statementDate = "2025-11-30T15:59:59.999Z";
			const base = {
				accountInfo: { accountId: account.id, accountName: account.name },
				companyId: chocolateCompanyId,
				userId: testUser.id,
				holdings: [holdingPayload({ instrumentName: reuseFundName })],
			};

			const firstRes = await postHoldings({
				...base,
				statementInfo: {
					statementDate,
					statementOwnershipId: firstOwnership.id,
				},
			});
			expect(firstRes.status).toBe(201);
			const secondRes = await postHoldings({
				...base,
				holdings: [
					holdingPayload({ instrumentName: reuseFundName, units: 999 }),
				],
				statementInfo: {
					statementDate,
					statementOwnershipId: secondOwnership.id,
				},
			});
			expect(secondRes.status).toBe(400);
			expect(await secondRes.text()).toInclude("already exists");

			const snapshots = await db
				.select()
				.from(holdings)
				.where(eq(holdings.accountId, account.id));
			expect(snapshots).toHaveLength(1);
			// The original snapshot is untouched by the rejected save.
			expect(snapshots[0]?.units).toBe(100.5);
			// The rejected save rolled back, statement included.
			const secondStatement = await db
				.select()
				.from(statements)
				.where(eq(statements.statementOwnershipId, secondOwnership.id));
			expect(secondStatement).toHaveLength(0);
		});

		test("removes holdings when the account is removed", async () => {
			const account = await createAccount();
			const ownership = await createOwnership(account.id);
			const res = await postHoldings({
				holdings: [holdingPayload({ instrumentName: reuseFundName })],
				statementInfo: {
					statementDate: "2025-12-31T15:59:59.999Z",
					statementOwnershipId: ownership.id,
				},
				accountInfo: { accountId: account.id, accountName: account.name },
				companyId: chocolateCompanyId,
				userId: testUser.id,
			});
			expect(res.status).toBe(201);

			const delRes = await app.request(
				`/api/account/${testUser.id}/${account.id}`,
				{ method: "DELETE" },
			);
			expect(delRes.status).toBe(200);
			const snapshots = await db
				.select()
				.from(holdings)
				.where(eq(holdings.accountId, account.id));
			expect(snapshots).toHaveLength(0);
		});

		test("removes holdings when the statement is deleted", async () => {
			const account = await createAccount();
			const ownership = await createOwnership(account.id);
			const res = await postHoldings({
				holdings: [holdingPayload({ instrumentName: reuseFundName })],
				statementInfo: {
					statementDate: "2026-01-31T15:59:59.999Z",
					statementOwnershipId: ownership.id,
				},
				accountInfo: { accountId: account.id, accountName: account.name },
				companyId: chocolateCompanyId,
				userId: testUser.id,
			});
			expect(res.status).toBe(201);
			const [statement] = await db
				.select()
				.from(statements)
				.where(eq(statements.statementOwnershipId, ownership.id));
			expect(statement).toBeDefined();

			const delRes = await app.request(
				`/api/admin/statement/${statement?.id}`,
				{ method: "DELETE" },
			);
			expect(delRes.status).toBe(200);
			const snapshots = await db
				.select()
				.from(holdings)
				.where(eq(holdings.accountId, account.id));
			expect(snapshots).toHaveLength(0);
		});
	});

	describe("get splits", () => {
		const splitTagName = `split-tag-${Date.now()}`;
		let splitTagId = 0;

		beforeAll(async () => {
			await db.insert(user).values(testUser2).onConflictDoNothing();
			await db
				.insert(user)
				.values(getTestUserDetails("3"))
				.onConflictDoNothing();
			const [splitTag] = await db
				.insert(tags)
				.values({ description: splitTagName })
				.onConflictDoNothing()
				.returning();
			if (splitTag) {
				splitTagId = splitTag.id;
			} else {
				const [existing] = await db
					.select()
					.from(tags)
					.where(eq(tags.description, splitTagName));
				if (!existing) throw new Error("Could not create split tag");
				splitTagId = existing.id;
			}
			mockSession(testUser.id);
		});
		afterAll(async () => {
			const txns = await db
				.select()
				.from(transactions)
				.where(
					or(
						eq(transactions.userId, testUser.id),
						eq(transactions.userId, testUser2.id),
						eq(transactions.userId, getTestUserDetails("3").id),
					),
				);
			const txnIds = txns.map((t) => t.id);
			if (txnIds.length) {
				await db
					.delete(transactionTags)
					.where(inArray(transactionTags.transactionId, txnIds));
				await db
					.delete(transactionShares)
					.where(inArray(transactionShares.transactionId, txnIds));
			}
			await db.delete(transactions).where(inArray(transactions.id, txnIds));
			await db.delete(tags).where(eq(tags.id, splitTagId));
			getSessionSpy.mockRestore();
		});

		test("returns splits for a user", async () => {
			const baseTxn = {
				transactionDate: "2024-01-15T00:00:00.000Z",
				description: "split-test-txn",
				currency: "SGD",
				accountId: 1,
			};
			const testUser3 = getTestUserDetails("3");
			const user1Txn = await db
				.insert(transactions)
				.values([
					{
						...baseTxn,
						amount: 200,
						userId: testUser.id,
					},
					{
						...baseTxn,
						amount: 100,
						userId: testUser.id,
						transactionDate: "2024-01-16T00:00:00.000Z",
					},
				])
				.returning();
			const user2Txn = await db
				.insert(transactions)
				.values([
					{
						...baseTxn,
						amount: 100,
						userId: testUser2.id,
					},
					{ ...baseTxn, amount: 50, userId: testUser2.id },
				])
				.returning();
			const user3Txn = await db
				.insert(transactions)
				.values([
					{
						...baseTxn,
						amount: 100,
						userId: testUser3.id,
					},
				])
				.returning();
			expect(user1Txn[0]).toBeDefined();
			const txnId1User1 = user1Txn[0]?.id;
			const txnId2User1 = user1Txn[1]?.id;
			const txnIdUser2 = user2Txn[0]?.id;
			const txnIdUser3 = user3Txn[0]?.id;
			if (!txnId1User1 || !txnIdUser2 || !txnId2User1 || !txnIdUser3)
				throw new Error();

			await db.insert(transactionShares).values([
				{ transactionId: txnId1User1, userId: testUser.id, share: 60 },
				{ transactionId: txnId1User1, userId: testUser2.id, share: 40 },
				{ transactionId: txnId2User1, userId: testUser.id, share: 60 },
				{ transactionId: txnId2User1, userId: testUser2.id, share: 40 },
				{ transactionId: txnIdUser2, userId: testUser.id, share: 60 },
				{ transactionId: txnIdUser2, userId: testUser2.id, share: 40 },
				{ transactionId: txnIdUser3, userId: testUser3.id, share: 60 },
				{ transactionId: txnIdUser3, userId: testUser.id, share: 40 },
			]);
			await db
				.insert(transactionTags)
				.values({ transactionId: txnIdUser2, tagId: splitTagId });

			const res = await app.request(
				`/api/transaction/split/${testUser.id}/summary`,
				{
					method: "GET",
				},
			);

			expect(res.status).toBe(200);
			const body: any = await res.json();
			// testUser2 paid two transactions: 200 and 100. Their shares are 40%,
			// so they owe 80 + 40; the test user owes 60% of the 100 they paid.
			const user2Balance = body.balances.find(
				(b: any) => b.user.id === testUser2.id,
			);
			expect(user2Balance.currency).toBe("SGD");
			expect(user2Balance.theyOwe).toBeCloseTo(120);
			expect(user2Balance.youOwe).toBeCloseTo(60);
			// testUser3 paid 100, the test user's share is 40%.
			const user3Balance = body.balances.find(
				(b: any) => b.user.id === testUser3.id,
			);
			expect(user3Balance.theyOwe).toBeCloseTo(0);
			expect(user3Balance.youOwe).toBeCloseTo(40);
			expect(body.balances).toBeArrayOfSize(2);

			const taggedTotal = body.byTag.find((t: any) => t.tag.id === splitTagId);
			expect(taggedTotal.currency).toBe("SGD");
			expect(taggedTotal.count).toBe(1);
			expect(taggedTotal.total).toBeCloseTo(100);
			expect(taggedTotal.yourShare).toBeCloseTo(60);

			const paginatedRes = await app.request(
				`/api/transaction/split/${testUser.id}/transactions?offset=0&limit=1`,
				{
					method: "GET",
				},
			);
			expect(paginatedRes.status).toBe(200);
			const paginatedBody: any = await paginatedRes.json();
			const totalToPayRows = paginatedBody.transactionsToPayByUser.reduce(
				(acc: number, txns: any[]) => acc + txns.length,
				0,
			);
			expect(paginatedBody.transactionsToReceive).toHaveLength(1);
			expect(totalToPayRows).toBe(1);
			expect(paginatedBody.totalTransactionsToPay).toBe(2);
			expect(paginatedBody.totalTransactionsToReceive).toBe(2);

			// Rows carry the current user's share in both directions.
			const receiveRow = paginatedBody.transactionsToReceive[0];
			expect(receiveRow.share).toBe(60);
			expect(receiveRow.currency).toBe("SGD");
			expect(receiveRow.tags).toBeArray();
		});

		test("returns empty balances when nothing is split", async () => {
			const userId = "user-with-no-splits";
			mockSession(userId);
			const res = await app.request(`/api/transaction/split/${userId}/summary`);
			expect(res.status).toBe(200);
			const body: any = await res.json();
			expect(body.balances).toEqual([]);
			expect(body.byTag).toEqual([]);
		});

		test("only the signed-in user can read their splits", async () => {
			getSessionSpy.mockResolvedValue(null as never);
			const unauthorised = await app.request(
				`/api/transaction/split/${testUser.id}/summary`,
			);
			expect(unauthorised.status).toBe(401);

			mockSession(testUser2.id);
			const forbidden = await app.request(
				`/api/transaction/split/${testUser.id}/transactions?offset=0&limit=1`,
			);
			expect(forbidden.status).toBe(403);
		});
	});
});
