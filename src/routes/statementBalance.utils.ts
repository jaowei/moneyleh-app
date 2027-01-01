import { statementBalances } from "../db/schema.ts";
import { appLogger } from "../lib/logger.ts";
import type { StatementBalance } from "../lib/pdf/pdf.type.ts";
import type { DbTransaction } from "./holdings.utils.ts";

export const upsertStatementBalance = (
	tx: DbTransaction,
	{
		statementId,
		statementDate,
		cardId,
		accountId,
		entityName,
		balance,
	}: {
		statementId: number;
		statementDate: string;
		cardId?: number;
		accountId?: number;
		entityName: string;
		balance?: StatementBalance;
	},
) => {
	if (!balance) return;
	tx.insert(statementBalances)
		.values({
			statementId,
			cardId: cardId ?? null,
			accountId: accountId ?? null,
			cardName: entityName,
			currency: balance.currency,
			openingBalance: balance.openingBalance,
			closingBalance: balance.closingBalance,
			parsedTotal: balance.parsedTotal,
			difference: balance.difference,
			status: balance.status,
			periodEnd: statementDate,
		})
		.onConflictDoUpdate({
			target: [statementBalances.statementId, statementBalances.cardName],
			set: {
				cardId: cardId ?? null,
				accountId: accountId ?? null,
				currency: balance.currency,
				openingBalance: balance.openingBalance,
				closingBalance: balance.closingBalance,
				parsedTotal: balance.parsedTotal,
				difference: balance.difference,
				status: balance.status,
				periodEnd: statementDate,
				updated_at: new Date().toISOString(),
			},
		})
		.returning()
		.all();
	appLogger(`Persisted balance check for ${entityName}`);
};
