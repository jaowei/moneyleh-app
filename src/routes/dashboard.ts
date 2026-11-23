import { and, eq, gte, isNotNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/db.ts";
import {
	accounts,
	cards,
	companies,
	holdings,
	tags,
	transactions,
	transactionTags,
} from "../db/schema.ts";
import {
	aggregateExpensesByTag,
	aggregateMonthlyExpenses,
	matchCardRepayments,
} from "./dashboard.utils.ts";
import { assertSelfAccess, findUserOrThrow } from "./route.utils.ts";

const TREND_MONTHS = 12;
const TAG_MONTHS = 3;

const roundMoney = (value: number) => Math.round(value * 100) / 100;

/**
 * ISO timestamp for the first day of a month, `monthsAgo` months before
 * `anchorMonth` (`YYYY-MM`). Spending windows slide with the latest recorded
 * data so uploaded history still shows up when statements arrive late.
 */
const monthStartFrom = (anchorMonth: string, monthsAgo: number) => {
	const year = Number(anchorMonth.slice(0, 4));
	const month = Number(anchorMonth.slice(5, 7));
	return new Date(Date.UTC(year, month - 1 - monthsAgo, 1)).toISOString();
};

export const dashboardRoute = new Hono().get("/:userId", async (c) => {
	const { userId } = c.req.param();
	await assertSelfAccess(c.req.raw.headers, userId);
	await findUserOrThrow(userId);

	// Cash balance per account is the sum of its recorded movements. Statements
	// do not store an opening balance, so this reflects uploaded history only.
	const accountBalances = await db
		.select({
			accountId: transactions.accountId,
			accountName: accounts.name,
			companyName: companies.name,
			accountType: accounts.accountType,
			currency: transactions.currency,
			cash: sql<number>`sum(${transactions.amount})`,
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.leftJoin(companies, eq(companies.id, accounts.companyId))
		.where(
			and(eq(transactions.userId, userId), isNotNull(transactions.accountId)),
		)
		.groupBy(
			transactions.accountId,
			accounts.name,
			companies.name,
			accounts.accountType,
			transactions.currency,
		);

	// Card charges are negative and repayments positive, so the sum is the
	// outstanding balance (negative when money is owed).
	const cardBalances = await db
		.select({
			cardId: transactions.cardId,
			cardName: cards.name,
			companyName: companies.name,
			currency: transactions.currency,
			balance: sql<number>`sum(${transactions.amount})`,
		})
		.from(transactions)
		.innerJoin(cards, eq(cards.id, transactions.cardId))
		.leftJoin(companies, eq(companies.id, cards.companyId))
		.where(and(eq(transactions.userId, userId), isNotNull(transactions.cardId)))
		.groupBy(
			transactions.cardId,
			cards.name,
			companies.name,
			transactions.currency,
		);

	// Each account reports its own latest snapshot because statements are
	// uploaded at different times per account.
	const latestPerAccount = await db
		.select({
			accountId: holdings.accountId,
			asOfDate: sql<string>`max(${holdings.asOfDate})`,
		})
		.from(holdings)
		.where(eq(holdings.userId, userId))
		.groupBy(holdings.accountId);

	const latestHoldingsFilter = latestPerAccount.length
		? or(
				...latestPerAccount.map((latest) =>
					and(
						eq(holdings.accountId, latest.accountId),
						eq(holdings.asOfDate, latest.asOfDate),
					),
				),
			)
		: undefined;

	const holdingTotals = latestHoldingsFilter
		? await db
				.select({
					accountId: holdings.accountId,
					accountName: accounts.name,
					companyName: companies.name,
					accountType: accounts.accountType,
					currency: holdings.currency,
					asOfDate: holdings.asOfDate,
					marketValue: sql<number>`sum(${holdings.marketValue})`,
				})
				.from(holdings)
				.innerJoin(accounts, eq(accounts.id, holdings.accountId))
				.leftJoin(companies, eq(companies.id, accounts.companyId))
				.where(and(eq(holdings.userId, userId), latestHoldingsFilter))
				.groupBy(
					holdings.accountId,
					accounts.name,
					companies.name,
					accounts.accountType,
					holdings.currency,
					holdings.asOfDate,
				)
		: [];

	const latestTransactions = await db
		.select({
			asOfDate: sql<string | null>`max(${transactions.transactionDate})`,
		})
		.from(transactions)
		.where(eq(transactions.userId, userId));

	const anchorMonth =
		latestTransactions[0]?.asOfDate?.slice(0, 7) ??
		new Date().toISOString().slice(0, 7);

	// Positive rows are kept so card repayments can be matched to the bank
	// debit that paid them.
	const expenseRows = await db
		.select({
			id: transactions.id,
			transactionDate: transactions.transactionDate,
			currency: transactions.currency,
			amount: transactions.amount,
			accountId: transactions.accountId,
			cardId: transactions.cardId,
			tagId: tags.id,
			tag: tags.description,
		})
		.from(transactions)
		.leftJoin(
			transactionTags,
			eq(transactionTags.transactionId, transactions.id),
		)
		.leftJoin(tags, eq(tags.id, transactionTags.tagId))
		.where(
			and(
				eq(transactions.userId, userId),
				gte(
					transactions.transactionDate,
					monthStartFrom(anchorMonth, TREND_MONTHS - 1),
				),
			),
		);

	type AccountTotal = {
		accountId: number;
		accountName: string;
		companyName: string | null;
		accountType: string | null;
		currency: string;
		cash: number;
		holdings: number;
		total: number;
	};

	const byAccount = new Map<string, AccountTotal>();
	const accountTotal = (
		base: Omit<AccountTotal, "cash" | "holdings" | "total">,
	) => {
		const key = `${base.accountId}:${base.currency}`;
		const existing = byAccount.get(key);
		if (existing) return existing;
		const created: AccountTotal = { ...base, cash: 0, holdings: 0, total: 0 };
		byAccount.set(key, created);
		return created;
	};

	for (const balance of accountBalances) {
		if (balance.accountId === null) continue;
		const total = accountTotal({
			accountId: balance.accountId,
			accountName: balance.accountName,
			companyName: balance.companyName,
			accountType: balance.accountType,
			currency: balance.currency,
		});
		total.cash = roundMoney(total.cash + (balance.cash ?? 0));
	}

	for (const holding of holdingTotals) {
		const total = accountTotal({
			accountId: holding.accountId,
			accountName: holding.accountName,
			companyName: holding.companyName,
			accountType: holding.accountType,
			currency: holding.currency,
		});
		total.holdings = roundMoney(total.holdings + (holding.marketValue ?? 0));
	}

	const accountsWithTotals = [...byAccount.values()]
		.map((entry) => ({
			...entry,
			cash: roundMoney(entry.cash),
			holdings: roundMoney(entry.holdings),
			// A holdings account is valued by its snapshot; the recorded cash
			// is movement history and would double count if added.
			total: roundMoney(entry.holdings > 0 ? entry.holdings : entry.cash),
		}))
		.sort(
			(a, b) =>
				a.currency.localeCompare(b.currency) ||
				b.total - a.total ||
				a.accountName.localeCompare(b.accountName),
		);

	const cardsWithTotals = cardBalances
		.filter((card) => card.cardId !== null)
		.map((card) => ({
			cardId: card.cardId as number,
			cardName: card.cardName,
			companyName: card.companyName,
			currency: card.currency,
			balance: roundMoney(card.balance ?? 0),
		}));

	const assetsByCurrency: Record<string, number> = {};
	for (const account of accountsWithTotals) {
		assetsByCurrency[account.currency] = roundMoney(
			(assetsByCurrency[account.currency] ?? 0) + account.total,
		);
	}

	const cardTotalsByCurrency: Record<string, number> = {};
	for (const card of cardsWithTotals) {
		cardTotalsByCurrency[card.currency] = roundMoney(
			(cardTotalsByCurrency[card.currency] ?? 0) + card.balance,
		);
	}

	const currencies = new Set([
		...Object.keys(assetsByCurrency),
		...Object.keys(cardTotalsByCurrency),
	]);
	const liabilitiesByCurrency: Record<string, number> = {};
	const netWorthByCurrency: Record<string, number> = {};
	for (const currency of currencies) {
		const liability = roundMoney(-(cardTotalsByCurrency[currency] ?? 0));
		liabilitiesByCurrency[currency] = liability;
		netWorthByCurrency[currency] = roundMoney(
			(assetsByCurrency[currency] ?? 0) - liability,
		);
	}

	const asOfDate =
		[
			latestTransactions[0]?.asOfDate,
			...latestPerAccount.map((latest) => latest.asOfDate),
		]
			.filter((date): date is string => !!date)
			.sort()
			.at(-1) ?? null;

	const excluded = matchCardRepayments(expenseRows);
	const tagPeriodFrom = monthStartFrom(anchorMonth, TAG_MONTHS - 1).slice(0, 7);

	return c.json({
		asOfDate,
		netWorthByCurrency,
		assetsByCurrency,
		liabilitiesByCurrency,
		byAccount: accountsWithTotals,
		byCard: cardsWithTotals,
		tagPeriod: { from: tagPeriodFrom, to: anchorMonth },
		monthlyExpenses: aggregateMonthlyExpenses(expenseRows, excluded),
		expensesByTag: aggregateExpensesByTag(expenseRows, tagPeriodFrom, excluded),
	});
});
