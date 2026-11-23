import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	jest,
	test,
} from "bun:test";
import { inArray } from "drizzle-orm";
import { user } from "../db/auth-schema.ts";
import { db } from "../db/db.ts";
import {
	accounts,
	cards,
	companies,
	holdings,
	securities,
	statementOwnerships,
	statements,
	tags,
	transactions,
	transactionTags,
} from "../db/schema.ts";
import app from "../index.ts";
import { auth } from "../lib/auth.ts";
import { getTestUserDetails, testUser } from "../lib/test.utils.ts";

const getSessionSpy = jest.spyOn(auth.api, "getSession");

const mockSession = (userId: string) => {
	getSessionSpy.mockResolvedValue({
		user: { id: userId },
		session: { id: "test-session", userId },
	} as never);
};

const request = (userId: string) =>
	app.request(`/api/dashboard/${userId}`, { method: "GET" });

const emptyUserId = getTestUserDetails("5").id;

interface DashboardBody {
	asOfDate: string | null;
	netWorthByCurrency: Record<string, number>;
	assetsByCurrency: Record<string, number>;
	liabilitiesByCurrency: Record<string, number>;
	byAccount: Array<{
		accountId: number;
		accountName: string;
		companyName: string | null;
		accountType: string | null;
		currency: string;
		cash: number;
		holdings: number;
		total: number;
	}>;
	byCard: Array<{
		cardId: number;
		cardName: string;
		companyName: string | null;
		currency: string;
		balance: number;
	}>;
	monthlyExpenses: Array<{ month: string; currency: string; total: number }>;
	tagPeriod: { from: string; to: string };
	expensesByTag: Array<{
		tagId: number | null;
		tag: string | null;
		currency: string;
		total: number;
	}>;
}

describe("/api/dashboard", () => {
	db.run("PRAGMA busy_timeout = 5000;");

	const suffix = Date.now();
	const ownedIds = {
		transactionIds: [] as number[],
		tagIds: [] as number[],
		accountIds: [] as number[],
		cardIds: [] as number[],
		statementIds: [] as number[],
		ownershipIds: [] as number[],
		securityIds: [] as number[],
		companyIds: [] as number[],
	};

	const now = new Date();
	const dateInMonth = (monthsAgo: number, day = 5) =>
		new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, day),
		).toISOString();
	const latestMonthDate = dateInMonth(5);
	const previousMonthDate = dateInMonth(6);
	const latestMonth = latestMonthDate.slice(0, 7);
	const previousMonth = previousMonthDate.slice(0, 7);
	const tagWindowStart = dateInMonth(7).slice(0, 7);

	beforeAll(async () => {
		await db
			.insert(user)
			.values([getTestUserDetails("4"), getTestUserDetails("5")])
			.onConflictDoNothing();
	});

	afterEach(() => {
		getSessionSpy.mockReset();
	});

	afterAll(async () => {
		getSessionSpy.mockRestore();
		if (ownedIds.transactionIds.length) {
			await db
				.delete(transactionTags)
				.where(inArray(transactionTags.transactionId, ownedIds.transactionIds));
			await db
				.delete(transactions)
				.where(inArray(transactions.id, ownedIds.transactionIds));
		}
		if (ownedIds.tagIds.length) {
			await db.delete(tags).where(inArray(tags.id, ownedIds.tagIds));
		}
		if (ownedIds.accountIds.length) {
			await db
				.delete(holdings)
				.where(inArray(holdings.accountId, ownedIds.accountIds));
		}
		if (ownedIds.statementIds.length) {
			await db
				.delete(statements)
				.where(inArray(statements.id, ownedIds.statementIds));
		}
		if (ownedIds.ownershipIds.length) {
			await db
				.delete(statementOwnerships)
				.where(inArray(statementOwnerships.id, ownedIds.ownershipIds));
		}
		if (ownedIds.securityIds.length) {
			await db
				.delete(securities)
				.where(inArray(securities.id, ownedIds.securityIds));
		}
		if (ownedIds.cardIds.length) {
			await db.delete(cards).where(inArray(cards.id, ownedIds.cardIds));
		}
		if (ownedIds.accountIds.length) {
			await db
				.delete(accounts)
				.where(inArray(accounts.id, ownedIds.accountIds));
		}
		if (ownedIds.companyIds.length) {
			await db
				.delete(companies)
				.where(inArray(companies.id, ownedIds.companyIds));
		}
	});

	test("rejects a request without a session", async () => {
		getSessionSpy.mockResolvedValue(null as never);
		const res = await request(testUser.id);
		expect(res.status).toBe(401);
		expect(await res.text()).toInclude("signed in");
	});

	test("rejects another user's dashboard", async () => {
		mockSession(testUser.id);
		const res = await request(getTestUserDetails("4").id);
		expect(res.status).toBe(403);
		expect(await res.text()).toInclude("your own data");
	});

	test("returns empty totals for a user without data", async () => {
		mockSession(emptyUserId);
		const res = await request(emptyUserId);
		expect(res.status).toBe(200);
		const body = (await res.json()) as DashboardBody;
		expect(body.asOfDate).toBeNull();
		expect(body.netWorthByCurrency).toEqual({});
		expect(body.assetsByCurrency).toEqual({});
		expect(body.liabilitiesByCurrency).toEqual({});
		expect(body.byAccount).toEqual([]);
		expect(body.byCard).toEqual([]);
		expect(body.monthlyExpenses).toEqual([]);
		expect(body.expensesByTag).toEqual([]);
	});

	test("returns net worth, account split, trend and tag spend", async () => {
		const [company] = await db
			.insert(companies)
			.values({ name: `dashboard-test-company-${suffix}` })
			.returning();
		if (!company) throw new Error("Could not create company");
		ownedIds.companyIds.push(company.id);

		const insertedAccounts = await db
			.insert(accounts)
			.values([
				{
					name: `dashboard-test-account-a-${suffix}`,
					companyId: company.id,
					accountType: "cash",
				},
				{
					name: `dashboard-test-account-b-${suffix}`,
					companyId: company.id,
					accountType: "brokerage",
				},
			])
			.returning();
		const accountA = insertedAccounts[0];
		const accountB = insertedAccounts[1];
		if (!accountA || !accountB) throw new Error("Could not create accounts");
		ownedIds.accountIds.push(accountA.id, accountB.id);

		const [card] = await db
			.insert(cards)
			.values({
				name: `dashboard-test-card-${suffix}`,
				companyId: company.id,
				cardType: "cashback",
				cardNetwork: "visa signature",
			})
			.returning();
		if (!card) throw new Error("Could not create card");
		ownedIds.cardIds.push(card.id);

		const insertedTags = await db
			.insert(tags)
			.values([
				{ description: `dashboard-test-groceries-${suffix}` },
				{ description: `dashboard-test-transport-${suffix}` },
				{ description: `dashboard-test-dining-${suffix}` },
			])
			.returning();
		const [groceriesTag, transportTag, diningTag] = insertedTags;
		if (!groceriesTag || !transportTag || !diningTag) {
			throw new Error("Could not create tags");
		}
		ownedIds.tagIds.push(groceriesTag.id, transportTag.id, diningTag.id);

		const insertedTransactions = await db
			.insert(transactions)
			.values([
				{
					transactionDate: latestMonthDate,
					description: "salary",
					currency: "SGD",
					amount: 1000,
					accountId: accountA.id,
					userId: testUser.id,
				},
				{
					transactionDate: latestMonthDate,
					description: "groceries",
					currency: "SGD",
					amount: -100,
					accountId: accountA.id,
					userId: testUser.id,
				},
				{
					transactionDate: previousMonthDate,
					description: "transport",
					currency: "SGD",
					amount: -50,
					accountId: accountA.id,
					userId: testUser.id,
				},
				{
					transactionDate: latestMonthDate,
					description: "brokerage cash deposit",
					currency: "SGD",
					amount: 100,
					accountId: accountB.id,
					userId: testUser.id,
				},
				{
					transactionDate: latestMonthDate,
					description: "dining",
					currency: "SGD",
					amount: -200,
					cardId: card.id,
					userId: testUser.id,
				},
				{
					transactionDate: latestMonthDate,
					description: "card repayment credit",
					currency: "SGD",
					amount: 200,
					cardId: card.id,
					userId: testUser.id,
				},
				{
					transactionDate: latestMonthDate,
					description: "card bill payment",
					currency: "SGD",
					amount: -200,
					accountId: accountA.id,
					userId: testUser.id,
				},
			])
			.returning({
				id: transactions.id,
				description: transactions.description,
			});
		ownedIds.transactionIds.push(...insertedTransactions.map((txn) => txn.id));

		const idOf = (description: string) => {
			const txn = insertedTransactions.find(
				(candidate) => candidate.description === description,
			);
			if (!txn) throw new Error(`Could not find transaction ${description}`);
			return txn.id;
		};

		await db.insert(transactionTags).values([
			{ transactionId: idOf("groceries"), tagId: groceriesTag.id },
			{ transactionId: idOf("transport"), tagId: transportTag.id },
			{ transactionId: idOf("dining"), tagId: diningTag.id },
		]);

		const [ownership] = await db
			.insert(statementOwnerships)
			.values({
				identifier: `dashboard-test-ownership-${suffix}`,
				accountId: accountB.id,
			})
			.returning();
		if (!ownership) throw new Error("Could not create statement ownership");
		ownedIds.ownershipIds.push(ownership.id);

		const [statement] = await db
			.insert(statements)
			.values({
				statementDate: latestMonthDate,
				userId: testUser.id,
				statementOwnershipId: ownership.id,
			})
			.returning();
		if (!statement) throw new Error("Could not create statement");
		ownedIds.statementIds.push(statement.id);

		const [security] = await db
			.insert(securities)
			.values({
				name: `dashboard-test-security-${suffix}`,
				securityType: "managedFund",
				currency: "SGD",
			})
			.returning();
		if (!security) throw new Error("Could not create security");
		ownedIds.securityIds.push(security.id);

		await db.insert(holdings).values({
			userId: testUser.id,
			accountId: accountB.id,
			securityId: security.id,
			statementId: statement.id,
			asOfDate: latestMonthDate,
			units: 2500,
			price: 1,
			marketValue: 2500,
			currency: "SGD",
		});

		mockSession(testUser.id);
		const res = await request(testUser.id);
		expect(res.status).toBe(200);
		const body = (await res.json()) as DashboardBody;

		expect(body.asOfDate).toBe(latestMonthDate);
		expect(body.netWorthByCurrency).toEqual({ SGD: 3150 });
		expect(body.assetsByCurrency).toEqual({ SGD: 3150 });
		expect(body.liabilitiesByCurrency).toEqual({ SGD: 0 });

		expect(body.byAccount).toEqual([
			{
				accountId: accountB.id,
				accountName: accountB.name,
				companyName: company.name,
				accountType: "brokerage",
				currency: "SGD",
				cash: 100,
				holdings: 2500,
				total: 2500,
			},
			{
				accountId: accountA.id,
				accountName: accountA.name,
				companyName: company.name,
				accountType: "cash",
				currency: "SGD",
				cash: 650,
				holdings: 0,
				total: 650,
			},
		]);

		expect(body.byCard).toEqual([
			{
				cardId: card.id,
				cardName: card.name,
				companyName: company.name,
				currency: "SGD",
				balance: 0,
			},
		]);

		// The tag window slides to the latest statement month, not today.
		expect(body.tagPeriod).toEqual({
			from: tagWindowStart,
			to: latestMonth,
		});

		// The bank repayment is excluded, so the card spend is counted once.
		expect(body.monthlyExpenses).toEqual([
			{ month: previousMonth, currency: "SGD", total: 50 },
			{ month: latestMonth, currency: "SGD", total: 300 },
		]);
		expect(body.expensesByTag).toEqual([
			{
				tagId: diningTag.id,
				tag: diningTag.description,
				currency: "SGD",
				total: 200,
			},
			{
				tagId: groceriesTag.id,
				tag: groceriesTag.description,
				currency: "SGD",
				total: 100,
			},
			{
				tagId: transportTag.id,
				tag: transportTag.description,
				currency: "SGD",
				total: 50,
			},
		]);
	});
});
