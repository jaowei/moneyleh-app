import { and, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { docTrainerPool } from "..";
import { user } from "../db/auth-schema";
import { db } from "../db/db";
import {
	statementBalances,
	statements,
	type TransactionSharesInsertSchema,
	tags as tagsDb,
	transactionShares,
	transactionShares as transactionSharesDb,
	transactionStatements,
	transactions,
	transactionTags,
	userAccounts,
	userCards,
	userCompanies,
} from "../db/schema";
import type { DocumentToAdd } from "../lib/descriptionTagger/base-classifier";
import { appLogger } from "../lib/logger";
import type { StatementBalance } from "../lib/pdf/pdf.type";
import type { DbTransaction } from "./holdings.utils";
import { withPagination } from "./route.utils";
import type { TransactionFromUIItem } from "./transaction";

export const runTrainer = (
	documentsToAdd: DocumentToAdd[],
	transactionIds: number[],
	logInfo: {
		transactionsInserted: number;
		userId: string;
	},
) => {
	docTrainerPool.runTask({ documentsToAdd }, async (err) => {
		if (err) {
			appLogger(`Training failed for user ${logInfo.userId}, ${logInfo.transactionsInserted} transactions to be trained,
	            please look for json file in root, for transactions to train`);
			await Bun.write(
				`./${new Date().toISOString()}_${logInfo.userId}_failed_training.json`,
				JSON.stringify(transactionIds),
			);
		}
	});
};

const computeInsertingUserShare = (share: number) => {
	return 100 - share;
};

export type StatementInfoToPersist = {
	statementDate: string;
	statementOwnershipId: number;
};

/**
 * Inserts the statement row every confirmed upload hangs off. Must be called
 * first inside the transaction, since transactions and holdings both carry the
 * statement id.
 */
export const insertStatementRow = (
	tx: DbTransaction,
	{
		statementInfo,
		userId,
		name,
	}: {
		statementInfo: StatementInfoToPersist;
		userId: string;
		name?: string;
	},
) => {
	const inserted = tx
		.insert(statements)
		.values({
			statementDate: statementInfo.statementDate,
			userId,
			statementOwnershipId: statementInfo.statementOwnershipId,
		})
		.returning()
		.all()[0];
	if (!inserted) {
		throw new Error(
			`Error persisting statement for user ${userId}, ${name ?? "unknown"}`,
		);
	}
	appLogger(`Inserted statement for user ${userId}, ${name ?? "unknown"}`);
	return inserted;
};

export const insertStatementBalance = (
	tx: DbTransaction,
	{
		statementId,
		statementDate,
		cardInfo,
	}: {
		statementId: number;
		statementDate: string;
		cardInfo?: {
			cardId: number;
			cardName: string;
			balance?: StatementBalance;
		};
	},
) => {
	if (!cardInfo?.balance) return;
	const balance = cardInfo.balance;
	tx.insert(statementBalances)
		.values({
			statementId,
			cardId: cardInfo.cardId,
			cardName: cardInfo.cardName,
			currency: balance.currency,
			openingBalance: balance.openingBalance,
			closingBalance: balance.closingBalance,
			parsedTotal: balance.parsedTotal,
			difference: balance.difference,
			status: balance.status,
			periodEnd: statementDate,
		})
		.returning()
		.all();
	appLogger(`Persisted balance check for card ${cardInfo.cardName}`);
};

/**
 * Assigns the account or card to the user when the upload is confirmed, and
 * records the company the user now has data for.
 */
export const assignEntityToUser = (
	tx: DbTransaction,
	{
		userId,
		companyId,
		accountInfo,
		cardInfo,
	}: {
		userId: string;
		companyId: number;
		accountInfo?: { accountId: number; accountName: string };
		cardInfo?: { cardId: number; cardName: string };
	},
) => {
	appLogger("Check assignment of card/account to user");
	const insertCompanyQuery = tx
		.insert(userCompanies)
		.values({ userId, companyId });
	if (accountInfo) {
		const insertedRes = tx
			.insert(userAccounts)
			.values({ accountId: accountInfo.accountId, userId })
			.returning()
			.onConflictDoNothing()
			.all();
		if (insertedRes[0]) {
			appLogger(`Inserted account ${insertedRes[0].accountId}`);
			insertCompanyQuery.returning().onConflictDoNothing().all();
		}
	} else if (cardInfo) {
		const insertedRes = tx
			.insert(userCards)
			.values({ cardId: cardInfo.cardId, userId })
			.returning()
			.onConflictDoNothing()
			.all();
		if (insertedRes[0]) {
			appLogger(`Inserted card ${insertedRes[0].cardId}`);
			insertCompanyQuery.returning().onConflictDoNothing().all();
		}
	}
	appLogger("Assignment done");
};

export type PersistTransactionsResult = {
	shouldTrain: boolean;
	documentsToAdd: DocumentToAdd[];
	insertedTransactionIds: number[];
};

export const insertStatementTransactions = (
	tx: DbTransaction,
	{
		transactionsToInsert,
		statementId,
		userId,
	}: {
		transactionsToInsert: TransactionFromUIItem[];
		statementId: number;
		userId: string;
	},
): PersistTransactionsResult => {
	const result: PersistTransactionsResult = {
		shouldTrain: false,
		documentsToAdd: [],
		insertedTransactionIds: [],
	};
	for (const t of transactionsToInsert) {
		const { tags, split, ...rest } = t;

		const findRes = tx
			.select()
			.from(transactions)
			.leftJoin(
				transactionStatements,
				eq(transactionStatements.transactionId, transactions.id),
			)
			.where(
				and(
					eq(transactions.description, t.description),
					eq(transactions.amount, t.amount),
					eq(transactions.transactionDate, t.transactionDate),
					eq(transactions.userId, t.userId),
					ne(transactionStatements.statementId, statementId),
				),
			)
			.all();

		if (findRes.length) {
			appLogger(
				`Found ${findRes.length} similar transaction/s, skipping insert`,
			);
			appLogger(`Similar transaction ids: ${JSON.stringify(findRes)}`);
			throw new Error(`Found ${findRes.length} similar transaction`);
		}

		const txnId = tx
			.insert(transactions)
			.values(rest)
			.returning({ id: transactions.id })
			.all();
		const insertedTxn = txnId[0];
		if (!insertedTxn) {
			appLogger(`WARN: Could not add transaction ${t.description}`);
			throw new Error(`Could not add transaction ${t.description}`);
		}

		const insertedTxnStm = tx
			.insert(transactionStatements)
			.values({
				transactionId: insertedTxn.id,
				statementId,
			})
			.returning()
			.all();

		if (!insertedTxnStm[0]) {
			throw new Error(
				`Could not add statement to transaction ${t.description}`,
			);
		}

		result.insertedTransactionIds.push(...txnId.map((txn) => txn.id));
		if (tags?.length) {
			const tagIds = tags.map((tag) => tag.id);
			const queryRes = tx
				.select({
					id: tagsDb.id,
					description: tagsDb.description,
				})
				.from(tagsDb)
				.where(inArray(tagsDb.id, tagIds))
				.all();

			if (queryRes.length !== tagIds.length) {
				appLogger(
					`WARN: Some tags do not exist! Inserted ${queryRes.length} out of ${tagIds.length} tags`,
				);
				appLogger(`  tagIds inserted: ${JSON.stringify(queryRes)}`);
				appLogger(`  tagIds given: ${JSON.stringify(tagIds)}`);
				throw new Error("Tag does not exist!");
			}

			const transactionTagsToInsert = queryRes.map((foundTag) => {
				result.documentsToAdd.push({
					description: t.description,
					tag: foundTag.description,
					transactionId: insertedTxn.id,
				});
				return {
					transactionId: insertedTxn.id,
					tagId: foundTag.id,
				};
			});
			const ids = tx
				.insert(transactionTags)
				.values(transactionTagsToInsert)
				.returning({ id: transactionTags.tagId })
				.all();
			if (ids.length !== queryRes.length) {
				appLogger(`WARN: Not all tags inserted`);
				throw new Error(
					`Could not insert all tags for transaction ${t.description}`,
				);
			}
			appLogger(`Inserted ${ids.length} tags`);
			result.shouldTrain = true;
		}

		if (split) {
			insertTransactionShares(
				[
					{
						transactionId: insertedTxn.id,
						...split,
					},
				],
				userId,
			);
		}
	}
	return result;
};

export const insertTransactionShares = (
	transactionShares: TransactionSharesInsertSchema[],
	insertingUserId: string,
) => {
	if (transactionShares.length) {
		try {
			appLogger(
				`${transactionShares.length} transaction/s to split for user ${insertingUserId}`,
			);
			db.transaction((tx) => {
				const inserted = tx
					.insert(transactionSharesDb)
					.values(transactionShares)
					.returning()
					.all();
				if (inserted.length !== transactionShares.length) {
					appLogger(
						`${inserted.length} transaction/s inserted, rolling back...`,
					);
					tx.rollback();
				}
				const insertingUserShares = transactionShares.map((txnShare) => ({
					...txnShare,
					userId: insertingUserId,
					share: computeInsertingUserShare(txnShare.share),
				}));
				const insertingUserInserted = tx
					.insert(transactionSharesDb)
					.values(insertingUserShares)
					.returning()
					.all();
				if (transactionShares.length !== insertingUserInserted.length) {
					appLogger(
						`${insertingUserInserted.length} transaction/s inserted, rolling back...`,
					);
					tx.rollback();
				}
			});
			appLogger(`Transactions split for user ${insertingUserId}`);
			return {
				success: true,
				data: {
					numInserted: transactionShares.length,
				},
			};
		} catch {
			appLogger(`Transactions not split for user ${insertingUserId}`);
			return {
				succcess: false,
				error: "Could not insert transaction shares",
			};
		}
	} else {
		appLogger("No transactions to split");
		return {
			success: true,
			data: {
				numInserted: transactionShares.length,
			},
		};
	}
};

export const upsertTransactionShare = (
	share: TransactionSharesInsertSchema,
	insertingUserId: string,
) => {
	try {
		db.transaction((tx) => {
			const queryRes = tx
				.select()
				.from(transactionSharesDb)
				.where(eq(transactionSharesDb.transactionId, share.transactionId))
				.all();
			if (queryRes.length === 1) {
				appLogger(
					`Could not get appropriate transaction shares, got: ${queryRes.length}`,
				);
				tx.rollback();
			} else if (queryRes.length === 0) {
				insertTransactionShares([share], insertingUserId);
			} else {
				const isSame = queryRes.find(
					(existing) =>
						existing.share === share.share && existing.userId === share.userId,
				);
				if (!isSame) {
					tx.update(transactionSharesDb)
						.set({ share: computeInsertingUserShare(share.share) })
						.where(
							and(
								eq(transactionSharesDb.userId, insertingUserId),
								eq(transactionSharesDb.transactionId, share.transactionId),
							),
						)
						.returning()
						.all();
					tx.update(transactionSharesDb)
						.set({ share: share.share, userId: share.userId })
						.where(
							and(
								eq(transactionSharesDb.userId, share.userId),
								eq(transactionSharesDb.transactionId, share.transactionId),
							),
						)
						.returning()
						.all();
				} else {
					appLogger(
						`Nothing to update share is the same for user: ${insertingUserId}, txn: ${share.transactionId}`,
					);
				}
			}
		});
	} catch (error) {
		appLogger(`Could not insert transaction shares: ${error}`);
	}
};

export const getSplitTransactions = async (
	userId: string,
	pagination?: { offset: number; limit: number },
) => {
	appLogger(`Getting transaction splits for user ${userId}`);
	const sharedTxnIdsQuery = await db
		.select({ transactionId: transactionShares.transactionId })
		.from(transactionShares)
		.where(eq(transactionShares.userId, userId));
	const sharedTxnIds = sharedTxnIdsQuery.map((q) => q.transactionId);
	appLogger(
		`Found ${sharedTxnIds.length} transactions related to user ${userId}`,
	);

	const relatedUsers = await db
		.selectDistinct({ id: user.id, name: user.name, email: user.email })
		.from(user)
		.innerJoin(transactionShares, eq(transactionShares.userId, user.id))
		.where(
			and(
				inArray(transactionShares.transactionId, sharedTxnIds),
				ne(transactionShares.userId, userId),
			),
		)
		.groupBy(user.id);
	const relatedUserIds = relatedUsers.map((q) => q.id);
	appLogger(`${relatedUsers.length} other related users found`);

	const myShares = alias(transactionShares, "my_shares");
	// `share` is always the current user's share, so the row's percentage and
	// the amount it owes agree for any split ratio. The owed amount still
	// differs by direction: what I owe, versus what the others owe me.
	const splitTxnColumns = {
		id: transactions.id,
		user: transactions.userId,
		transactionDate: transactions.transactionDate,
		description: transactions.description,
		currency: transactions.currency,
		transactionAmount: transactions.amount,
		share: myShares.share,
	};
	const toPayColumns = {
		...splitTxnColumns,
		// credit card transactions are credits i.e. negative
		amountOwed: sql<number>`${myShares.share}/100 * abs(${transactions.amount})`,
	};
	const toReceiveColumns = {
		...splitTxnColumns,
		// shortcut: what others owe me is the remainder of my share, true while
		// the split UI only creates pairwise splits that sum to 100. Sum the
		// other participants' rows if splitting with more than two people.
		amountOwed: sql<number>`(100 - ${myShares.share})/100 * abs(${transactions.amount})`,
	};

	const sharedTxnFilter = inArray(transactions.id, sharedTxnIds);
	const toPayFilter = and(sharedTxnFilter, ne(transactions.userId, userId));
	const toReceiveFilter = and(sharedTxnFilter, eq(transactions.userId, userId));
	const myShareJoin = and(
		eq(myShares.transactionId, transactions.id),
		eq(myShares.userId, userId),
	);

	appLogger(`Getting transactions to pay`);
	const txnToPayQuery = db
		.select(toPayColumns)
		.from(transactions)
		.innerJoin(myShares, myShareJoin)
		.where(toPayFilter);

	const countToPay = () =>
		db
			.select({ value: count() })
			.from(transactions)
			.innerJoin(myShares, myShareJoin)
			.where(toPayFilter);

	appLogger(`Getting transactions to receive`);
	const txnToReceiveQuery = db
		.select(toReceiveColumns)
		.from(transactions)
		.innerJoin(myShares, myShareJoin)
		.where(toReceiveFilter);

	const countToReceive = () =>
		db
			.select({ value: count() })
			.from(transactions)
			.innerJoin(myShares, myShareJoin)
			.where(toReceiveFilter);

	let txnsToPay: SplitTxnRow[] = [];
	let txnsToReceive: SplitTxnRow[] = [];
	let totalTransactionsToPay = 0;
	let totalTransactionsToReceive = 0;

	if (pagination) {
		const [toPayPage, toReceivePage, toPayCount, toReceiveCount] =
			await Promise.all([
				withPagination(
					txnToPayQuery.$dynamic(),
					desc(transactions.transactionDate),
					pagination.offset + 1,
					pagination.limit,
				),
				withPagination(
					txnToReceiveQuery.$dynamic(),
					desc(transactions.transactionDate),
					pagination.offset + 1,
					pagination.limit,
				),
				countToPay(),
				countToReceive(),
			]);
		txnsToPay = toPayPage;
		txnsToReceive = toReceivePage;
		totalTransactionsToPay = toPayCount[0]?.value ?? 0;
		totalTransactionsToReceive = toReceiveCount[0]?.value ?? 0;
	} else {
		txnsToPay = await txnToPayQuery;
		txnsToReceive = await txnToReceiveQuery;
		totalTransactionsToPay = txnsToPay.length;
		totalTransactionsToReceive = txnsToReceive.length;
	}

	const txnToPayByUser = relatedUserIds.map((relatedUserId) => {
		return txnsToPay.filter((txn) => txn.user === relatedUserId);
	});
	const [payWithTags, receiveWithTags, ...payByUserWithTags] =
		await Promise.all([
			attachTags(txnsToPay),
			attachTags(txnsToReceive),
			...txnToPayByUser.map((rows) => attachTags(rows)),
		]);

	return {
		transactionsToPayByUser: payByUserWithTags,
		transactionsToReceive: receiveWithTags,
		relatedUsers,
		transactionsToPay: payWithTags,
		totalTransactionsToPay,
		totalTransactionsToReceive,
	};
};

type SplitTxnRow = {
	id: number;
	user: string;
	transactionDate: string;
	description: string;
	currency: string;
	transactionAmount: number;
	share: number;
	amountOwed: number;
};

export type SplitTransaction = SplitTxnRow & {
	tags: { id: number; description: string }[];
};

const attachTags = async (rows: SplitTxnRow[]): Promise<SplitTransaction[]> => {
	const transactionIds = rows.map((row) => row.id);
	if (!transactionIds.length) {
		return rows.map((row) => ({ ...row, tags: [] }));
	}
	const tagRows = await db
		.select({
			transactionId: transactionTags.transactionId,
			id: tagsDb.id,
			description: tagsDb.description,
		})
		.from(transactionTags)
		.innerJoin(tagsDb, eq(tagsDb.id, transactionTags.tagId))
		.where(inArray(transactionTags.transactionId, transactionIds));
	return rows.map((row) => {
		return {
			...row,
			tags: tagRows
				.filter((tag) => tag.transactionId === row.id)
				.map(({ id, description }) => ({ id, description })),
		};
	});
};

export type SplitBalance = {
	user: { id: string; name: string };
	currency: string;
	youOwe: number;
	theyOwe: number;
};

/**
 * Net position per household member, per currency. A transaction is a balance
 * with its payer: the payer is owed the other participants' shares, and each
 * participant owes the payer their own share.
 */
export const getSplitBalances = async (userId: string) => {
	const myShares = alias(transactionShares, "my_shares");
	const mySharedTxnIds = db
		.select({ transactionId: transactionShares.transactionId })
		.from(transactionShares)
		.where(eq(transactionShares.userId, userId));

	const [theyOweRows, youOweRows] = await Promise.all([
		db
			.select({
				userId: transactionShares.userId,
				share: transactionShares.share,
				amount: transactions.amount,
				currency: transactions.currency,
			})
			.from(transactionShares)
			.innerJoin(
				transactions,
				eq(transactions.id, transactionShares.transactionId),
			)
			.where(
				and(
					eq(transactions.userId, userId),
					ne(transactionShares.userId, userId),
					inArray(transactions.id, mySharedTxnIds),
				),
			),
		db
			.select({
				userId: transactions.userId,
				share: myShares.share,
				amount: transactions.amount,
				currency: transactions.currency,
			})
			.from(transactions)
			.innerJoin(
				myShares,
				and(
					eq(myShares.transactionId, transactions.id),
					eq(myShares.userId, userId),
				),
			)
			.where(ne(transactions.userId, userId)),
	]);

	const balances = new Map<string, SplitBalance>();
	const add = (
		otherUserId: string,
		currency: string,
		field: "youOwe" | "theyOwe",
		amount: number,
	) => {
		const key = `${otherUserId}|${currency}`;
		const balance = balances.get(key) ?? {
			user: { id: otherUserId, name: "" },
			currency,
			youOwe: 0,
			theyOwe: 0,
		};
		balance[field] += amount;
		balances.set(key, balance);
	};
	for (const row of theyOweRows) {
		add(
			row.userId,
			row.currency,
			"theyOwe",
			(row.share / 100) * Math.abs(row.amount),
		);
	}
	for (const row of youOweRows) {
		add(
			row.userId,
			row.currency,
			"youOwe",
			(row.share / 100) * Math.abs(row.amount),
		);
	}

	if (!balances.size) {
		return [];
	}
	const otherUserIds = [
		...new Set([...balances.values()].map((b) => b.user.id)),
	];
	const otherUsers = await db
		.select({ id: user.id, name: user.name })
		.from(user)
		.where(inArray(user.id, otherUserIds));
	const nameById = new Map(otherUsers.map((u) => [u.id, u.name]));
	return [...balances.values()]
		.map((balance) => {
			return {
				...balance,
				user: {
					id: balance.user.id,
					name: nameById.get(balance.user.id) ?? "Unknown user",
				},
			};
		})
		.sort(
			(a, b) =>
				a.currency.localeCompare(b.currency) ||
				a.user.name.localeCompare(b.user.name),
		);
};

export type SplitTagTotal = {
	tag: { id: number; description: string };
	currency: string;
	count: number;
	total: number;
	yourShare: number;
};

/** Tag breakdown of the transactions the user splits, most split first. */
export const getSplitTagTotals = async (userId: string, limit = 10) => {
	const myShares = alias(transactionShares, "my_shares");
	const rows = await db
		.select({
			tagId: tagsDb.id,
			description: tagsDb.description,
			currency: transactions.currency,
			count: count(),
			total: sql<number>`sum(abs(${transactions.amount}))`,
			yourShare: sql<number>`sum(${myShares.share}/100 * abs(${transactions.amount}))`,
		})
		.from(transactionTags)
		.innerJoin(tagsDb, eq(tagsDb.id, transactionTags.tagId))
		.innerJoin(transactions, eq(transactions.id, transactionTags.transactionId))
		.innerJoin(
			myShares,
			and(
				eq(myShares.transactionId, transactions.id),
				eq(myShares.userId, userId),
			),
		)
		.groupBy(tagsDb.id, transactions.currency)
		.orderBy(desc(count()), tagsDb.description)
		.limit(limit);
	return rows.map(({ tagId, description, ...total }) => {
		return { tag: { id: tagId, description }, ...total };
	});
};
