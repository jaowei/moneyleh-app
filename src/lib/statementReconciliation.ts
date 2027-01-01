export type ReconciliationTransaction = {
	id: number;
	transactionDate: string;
	description: string;
	currency: string;
	amount: number;
};

export type ReconciliationBalance = {
	cardId?: number | null;
	accountId?: number | null;
	cardName: string;
	currency: string;
	openingBalance: number | null;
	closingBalance: number | null;
};

export type ImbalanceCandidateKind = "duplicate" | "unlinked" | "outsidePeriod";

export interface ImbalanceCandidate {
	transactionId: number;
	transactionDate: string;
	description: string;
	amount: number;
	currency: string;
	kind: ImbalanceCandidateKind;
	reason: string;
	/** Effect the transaction has on the balance owed (charges positive). */
	netChange: number;
	differenceAfterRemoval: number;
	improvement: number;
}

export interface StatementReconciliation {
	cardName: string;
	currency: string;
	expectedMovement: number | null;
	linkedTotal: number;
	unlinkedTotal: number;
	storedTotal: number;
	difference: number | null;
	status: "balanced" | "mismatch" | "notCheckable";
	candidates: ImbalanceCandidate[];
}

const round2 = (value: number) => {
	const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
	return rounded === 0 ? 0 : rounded;
};

export const buildStatementReconciliation = ({
	balance,
	linkedTransactions,
	unlinkedTransactions,
	periodStart,
	periodEnd,
}: {
	balance: ReconciliationBalance;
	linkedTransactions: ReconciliationTransaction[];
	unlinkedTransactions: ReconciliationTransaction[];
	periodStart: string | null;
	periodEnd: string;
}): StatementReconciliation => {
	const netChange = (transaction: ReconciliationTransaction) =>
		balance.accountId != null ? transaction.amount : -transaction.amount;
	const linked = linkedTransactions.filter(
		(transaction) => transaction.currency === balance.currency,
	);
	const unlinked = unlinkedTransactions.filter(
		(transaction) => transaction.currency === balance.currency,
	);
	const linkedIds = new Set(linked.map((transaction) => transaction.id));

	const linkedTotal = round2(
		linked.reduce((sum, transaction) => sum + netChange(transaction), 0),
	);
	const unlinkedTotal = round2(
		unlinked.reduce((sum, transaction) => sum + netChange(transaction), 0),
	);
	const storedTotal = round2(linkedTotal + unlinkedTotal);
	const expectedMovement =
		balance.openingBalance !== null && balance.closingBalance !== null
			? round2(balance.closingBalance - balance.openingBalance)
			: null;

	if (expectedMovement === null) {
		return {
			cardName: balance.cardName,
			currency: balance.currency,
			expectedMovement: null,
			linkedTotal,
			unlinkedTotal,
			storedTotal,
			difference: null,
			status: "notCheckable",
			candidates: [],
		};
	}

	const difference = round2(storedTotal - expectedMovement);
	const status = Math.abs(difference) <= 0.01 ? "balanced" : "mismatch";
	if (status === "balanced") {
		return {
			cardName: balance.cardName,
			currency: balance.currency,
			expectedMovement,
			linkedTotal,
			unlinkedTotal,
			storedTotal,
			difference,
			status,
			candidates: [],
		};
	}

	const stored = [
		...linked.map((transaction) => ({ transaction, linked: true })),
		...unlinked.map((transaction) => ({ transaction, linked: false })),
	];
	const duplicateGroups = new Map<
		string,
		{ transaction: ReconciliationTransaction; linked: boolean }[]
	>();
	for (const item of stored) {
		const key = `${item.transaction.transactionDate}|${item.transaction.description.trim().toLowerCase()}|${item.transaction.amount}`;
		const group = duplicateGroups.get(key) ?? [];
		group.push(item);
		duplicateGroups.set(key, group);
	}
	const duplicateOf = new Map<number, number>();
	for (const group of duplicateGroups.values()) {
		if (group.length < 2) continue;
		group.sort((a, b) =>
			a.linked === b.linked
				? a.transaction.id - b.transaction.id
				: a.linked
					? -1
					: 1,
		);
		const original = group[0];
		if (!original) continue;
		for (const extra of group.slice(1)) {
			duplicateOf.set(extra.transaction.id, original.transaction.id);
		}
	}

	const candidates: ImbalanceCandidate[] = [];
	for (const item of stored) {
		const transaction = item.transaction;
		let kind: ImbalanceCandidateKind | undefined;
		let reason = "";
		const duplicateOfId = duplicateOf.get(transaction.id);
		if (duplicateOfId !== undefined) {
			kind = "duplicate";
			reason = `Possible duplicate of transaction #${duplicateOfId}`;
		} else if (
			linkedIds.has(transaction.id) &&
			(transaction.transactionDate > periodEnd ||
				(periodStart !== null && transaction.transactionDate <= periodStart))
		) {
			kind = "outsidePeriod";
			reason =
				transaction.transactionDate > periodEnd
					? "Dated after the statement date"
					: "Dated on or before the previous statement date";
		} else if (!item.linked) {
			kind = "unlinked";
			reason =
				transaction.amount > 0
					? "Manually added credit/payment with no statement linked"
					: "Manually added with no statement linked";
		}
		if (!kind) continue;

		const change = netChange(transaction);
		const differenceAfterRemoval = round2(difference - change);
		candidates.push({
			transactionId: transaction.id,
			transactionDate: transaction.transactionDate,
			description: transaction.description,
			amount: transaction.amount,
			currency: transaction.currency,
			kind,
			reason,
			netChange: change,
			differenceAfterRemoval,
			improvement: round2(
				Math.abs(difference) - Math.abs(differenceAfterRemoval),
			),
		});
	}

	candidates.sort(
		(a, b) =>
			b.improvement - a.improvement ||
			Math.abs(b.netChange) - Math.abs(a.netChange) ||
			b.transactionDate.localeCompare(a.transactionDate),
	);

	return {
		cardName: balance.cardName,
		currency: balance.currency,
		expectedMovement,
		linkedTotal,
		unlinkedTotal,
		storedTotal,
		difference,
		status,
		candidates,
	};
};
