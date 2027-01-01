import { Link } from "@tanstack/react-router";
import React, {
	type ChangeEvent,
	type Dispatch,
	type SetStateAction,
	useState,
} from "react";
import { useAuth } from "../context/auth.tsx";
import { useRequestState } from "../hooks/useRequestState.ts";
import { useTagModal } from "../hooks/useTagModal.ts";
import {
	type SplitEditorOpenHandler,
	useTransactionSplitModal,
} from "../hooks/useTransactionSplitModal.ts";
import type { UsersResponse } from "../lib/auth-client.ts";
import {
	backendRouteClient,
	type FileUploadRes,
	type GetCompanyRes,
	type Tag,
	type TransactionSplitUI,
} from "../lib/backend-clients.ts";
import {
	type EditableTransactionField,
	editableFields,
	editableFieldTypes,
	updateEditableField,
} from "../lib/editable-fields.ts";
import {
	hasIncompleteHolding,
	toEditableHoldingRows,
	toHoldingPayload,
} from "../lib/editable-holdings.ts";
import { EditableCell } from "./EditableCell.tsx";
import { EntityLinkPanel } from "./EntityLinkPanel.tsx";
import { PortfolioTable } from "./PortfolioTable.tsx";
import {
	formatStatementBalance,
	StatementBalanceBadge,
} from "./StatementBalanceBadge.tsx";
import { TagPicker, TagPickerModal, type UiTag } from "./TagPicker.tsx";
import { TagTableViewer } from "./TagTableViewer.tsx";
import {
	TransactionSplitButton,
	TransactionSplitModal,
} from "./TransactionSplit.tsx";

interface TransactionViewerProps {
	userId: string;
	fileUploadRes: FileUploadRes;
	tagData: Tag[];
	companies: GetCompanyRes["data"];
	usersRes: UsersResponse;
}

interface TransactionViewerTabContentProps {
	fileUploadRes: FileUploadRes;
	tagData: Tag[];
	usersRes: UsersResponse;
	transactions: FileUploadRes["taggedTransactions"][0];
	idx: number;
	statementOwnerId: number | null | undefined;
	linkedEntityId: number | undefined;
	isSaved: boolean;
	savedStatementId: number | undefined;
	onSaved: (idx: number, statementId: number) => void;
}

interface TransactionsTableProps {
	transactions: FileUploadRes["taggedTransactions"][0];
	setTransactions: Dispatch<
		SetStateAction<FileUploadRes["taggedTransactions"][0]>
	>;
	tagData: Tag[];
	usersRes: UsersResponse;
	saved: boolean;
}

interface TransactionRowProps {
	transaction: FileUploadRes["taggedTransactions"][0][0];
	transactionIndex: number;
	canEdit: boolean;
	isSelected: boolean;
	hasSplit: boolean;
	onTagEditorOpen: (tags: UiTag[], currentIdx: number[]) => void;
	onSplitModalOpen: SplitEditorOpenHandler;
	setTransactions: Dispatch<
		SetStateAction<FileUploadRes["taggedTransactions"][0]>
	>;
	onCheckboxChange: (txnId: number) => React.ChangeEventHandler;
}

const mergeTags = (baseTags: UiTag[], addedTags: UiTag[]): UiTag[] => {
	const baseIds = new Set(baseTags.map((tag) => tag.id));
	return [...baseTags, ...addedTags.filter((tag) => !baseIds.has(tag.id))];
};

const TransactionViewerRow = ({
	transaction,
	transactionIndex,
	canEdit,
	isSelected,
	hasSplit,
	setTransactions,
	onTagEditorOpen,
	onCheckboxChange,
	onSplitModalOpen,
}: TransactionRowProps) => {
	const handleCellChange = (
		rawValue: string,
		field: EditableTransactionField,
	) => {
		setTransactions((existing) =>
			existing.map((txn, idx) =>
				transactionIndex === idx
					? updateEditableField(txn, field, rawValue)
					: txn,
			),
		);
	};
	const handleTagChange = (selectedTags: UiTag[]) => {
		setTransactions((existing) =>
			existing.map((txn, idx) => {
				if (transactionIndex === idx) {
					return {
						...txn,
						tags: selectedTags,
					};
				} else {
					return txn;
				}
			}),
		);
	};
	const handleTagPickerClick = () => {
		onTagEditorOpen(transaction.tags, [transactionIndex]);
	};
	const handleSplitModalClick = () => {
		onSplitModalOpen([transactionIndex]);
	};
	return (
		<tr>
			<td>
				<label>
					<input
						type="checkbox"
						className="checkbox checkbox-sm"
						checked={isSelected}
						onChange={onCheckboxChange(transactionIndex)}
					/>
				</label>
			</td>
			{editableFields.map((field) => (
				<EditableCell
					key={field}
					field={field}
					subtle={true}
					editing={canEdit}
					type={editableFieldTypes[field]}
					value={transaction[field]}
					onChange={(val) => handleCellChange(val, field)}
				/>
			))}
			<td>
				<TagTableViewer
					selectedTags={transaction.tags}
					canEdit={canEdit}
					onTagChange={handleTagChange}
					onAddTagClick={handleTagPickerClick}
				/>
			</td>
			<td className="text-center">
				<TransactionSplitButton
					onClick={handleSplitModalClick}
					disabled={!canEdit}
					hasSplit={hasSplit}
					forTable
				/>
			</td>
		</tr>
	);
};

const TransactionViewerTable = ({
	transactions,
	setTransactions,
	tagData,
	usersRes,
	saved,
}: TransactionsTableProps) => {
	const [selectState, setSelectState] = useState(
		Array(transactions.length).fill(false),
	);
	const {
		tagModalRef,
		selectedTags,
		indexsEditing,
		baseTags,
		handleTagEditorChange,
		handleTagEditorClose,
		handleTagEditorOpen,
	} = useTagModal();
	const {
		splitModalRef,
		currentSplit,
		txnSplitIdx,
		transactionSplits,
		handleSplitEditorChange,
		handleSplitEditorClose,
		handleSplitEditorOpen,
	} = useTransactionSplitModal();

	const hasMultiSelect = selectState.some((val) => val === true);
	const allSelected =
		selectState.length > 0 && selectState.every((val) => val === true);
	const someSelected = hasMultiSelect && !allSelected;

	const handleTagChange = (selectedTags: UiTag[]) => {
		const isAppending = baseTags.size > 0;
		setTransactions((existing) =>
			existing.map((txn, idx) => {
				if (indexsEditing.includes(idx)) {
					return {
						...txn,
						tags: isAppending
							? mergeTags(baseTags.get(idx) ?? [], selectedTags)
							: selectedTags,
					};
				} else {
					return txn;
				}
			}),
		);
		handleTagEditorChange(selectedTags);
	};

	const handleSplitChange = (newShare?: TransactionSplitUI) => {
		setTransactions((existing) =>
			existing.map((txn, idx) => {
				if (txnSplitIdx.includes(idx)) {
					return {
						...txn,
						split: newShare,
					};
				} else {
					return txn;
				}
			}),
		);
		handleSplitEditorChange(newShare);
	};

	const handleRowCheckboxChange = (txnIndex: number) => {
		return (e: ChangeEvent<HTMLInputElement>) => {
			setSelectState((prev) => {
				if (!e.target.checked) {
					return prev.toSpliced(txnIndex, 1, false);
				}
				return prev.toSpliced(txnIndex, 1, true);
			});
		};
	};

	const handleSelectAllChange = (e: ChangeEvent<HTMLInputElement>) => {
		setSelectState(Array(transactions.length).fill(e.target.checked));
	};

	const getMultiSelectIdxs = () => {
		const selectedIdxs = [];
		let idx = selectState.indexOf(true);
		while (idx !== -1) {
			selectedIdxs.push(idx);
			idx = selectState.indexOf(true, idx + 1);
		}
		return selectedIdxs;
	};

	const handleMultiSelectTagPickerOpen = () => {
		const selectedIdxs = getMultiSelectIdxs();
		const originalTagsByIdx = new Map(
			selectedIdxs.map((idx) => [idx, transactions[idx].tags]),
		);
		handleTagEditorOpen([], selectedIdxs, originalTagsByIdx);
	};

	const handleMultiSelectSplitOpen = () => {
		const selectedIdxs = getMultiSelectIdxs();
		handleSplitEditorOpen(selectedIdxs);
	};

	const handleTagPickerClose = () => {
		if (hasMultiSelect) {
			setSelectState((prev) => Array(prev.length).fill(false));
		}
		handleTagEditorClose();
	};

	const handleSplitClose = () => {
		if (hasMultiSelect) {
			setSelectState((prev) => Array(prev.length).fill(false));
		}
		handleSplitEditorClose();
	};

	return (
		<div className="flex flex-col w-full h-full items-center justify-center gap-4 pt-2">
			{hasMultiSelect && (
				<div className="flex flex-col items-center sticky top-0 bg-base-100 z-10 w-full py-2 shadow gap-2">
					<div className="flex flex-row gap-3 items-center">
						<TagPicker onTagPickerClick={handleMultiSelectTagPickerOpen} />
						<TransactionSplitButton onClick={handleMultiSelectSplitOpen} />
					</div>
					<p className="text-sm text-warning-content">
						Note: You are in multi-select mode, tag selections will be added to
						existing tags while split selections will override values
					</p>
				</div>
			)}
			<table className="table table-zebra table-sm table-pin-rows w-full">
				<thead>
					<tr>
						<th className="w-10">
							<input
								type="checkbox"
								className="checkbox checkbox-sm"
								aria-label="Select all transactions"
								checked={allSelected}
								ref={(el) => {
									if (el) {
										el.indeterminate = someSelected;
									}
								}}
								onChange={handleSelectAllChange}
								disabled={saved || !transactions.length}
							/>
						</th>
						<th className="w-24 xl:w-32">Transaction Date</th>
						<th className="min-w-[240px] xl:min-w-[400px]">Description</th>
						<th className="w-16 text-center">Currency</th>
						<th className="w-24 xl:w-28 text-right">Amount</th>
						<th className="min-w-[140px] xl:min-w-[200px]">Tags</th>
						<th className="w-20 xl:w-24 text-center">Split Transaction</th>
					</tr>
				</thead>
				<tbody>
					{transactions.map((t, idx) => {
						return (
							<TransactionViewerRow
								key={t.id}
								transaction={t}
								setTransactions={setTransactions}
								transactionIndex={idx}
								canEdit={!saved && !hasMultiSelect}
								hasSplit={!!transactionSplits.get(idx)}
								onTagEditorOpen={handleTagEditorOpen}
								onCheckboxChange={handleRowCheckboxChange}
								isSelected={selectState[idx]}
								onSplitModalOpen={handleSplitEditorOpen}
							/>
						);
					})}
				</tbody>
			</table>
			<TagPickerModal
				ref={tagModalRef}
				availableTags={tagData}
				selectedTags={selectedTags}
				onModalClose={handleTagPickerClose}
				onTagChange={handleTagChange}
				hint={
					hasMultiSelect
						? "Selections are added to the existing tags on the selected rows."
						: undefined
				}
			/>
			<TransactionSplitModal
				usersRes={usersRes}
				ref={splitModalRef}
				split={currentSplit}
				onSplitChange={handleSplitChange}
				onModalClose={handleSplitClose}
			/>
		</div>
	);
};

const TabContent = ({
	fileUploadRes,
	idx,
	transactions,
	tagData,
	usersRes: users,
	statementOwnerId,
	linkedEntityId,
	isSaved,
	savedStatementId,
	onSaved,
}: TransactionViewerTabContentProps) => {
	const { statementInfo, accountInfo, cardInfo, companyId } = fileUploadRes;

	const [saved, setSaved] = useState(isSaved);
	const [editableTransactions, setEditableTransactions] =
		useState(transactions);
	const [holdingRows, setHoldingRows] = useState(() =>
		toEditableHoldingRows(fileUploadRes.portfolio[idx] ?? []),
	);
	const { user } = useAuth();
	const { requestSuccess, error, onSuccess, onError, reset } =
		useRequestState();

	const isBroker = fileUploadRes.statementType === "broker";

	// Backfill linked entity ID so the save payload carries a real accountId/cardId
	const resolvedAccountInfo = accountInfo[idx]
		? {
				...accountInfo[idx],
				accountId: accountInfo[idx].accountId ?? linkedEntityId,
			}
		: undefined;
	const resolvedCardInfo = cardInfo[idx]
		? { ...cardInfo[idx], cardId: cardInfo[idx].cardId ?? linkedEntityId }
		: undefined;
	const entityBalance = cardInfo[idx]?.balance ?? accountInfo[idx]?.balance;

	const handleSaveTransactionsClick = async () => {
		if (statementOwnerId == null || !user?.id) throw new Error();
		reset();
		const accountId = resolvedAccountInfo?.accountId;
		const cardId = resolvedCardInfo?.cardId;
		try {
			const res = await backendRouteClient.api.transaction.$post({
				json: {
					// Every txn in a tab belongs to the tab's account/card. Fill the
					// id in when linking happened after parsing, otherwise validation
					// rejects rows with neither accountId nor cardId.
					transactions: editableTransactions.map((txn) => ({
						...txn,
						...(accountId ? { accountId } : {}),
						...(cardId ? { cardId } : {}),
					})),
					// Broker statements persist the parsed portfolio alongside
					// any money movements. Empty for card and account statements.
					holdings: toHoldingPayload(holdingRows),
					statementInfo: {
						statementDate: statementInfo.statementDate,
						statementOwnershipId: statementOwnerId,
					},
					cardInfo: resolvedCardInfo,
					accountInfo: resolvedAccountInfo,
					companyId,
					userId: user.id,
				},
			});
			if (!res.ok) {
				onError(await res.text());
			} else {
				const body = await res.json();
				setSaved(true);
				onSaved(idx, body.statementId);
				onSuccess();
			}
		} catch (e) {
			onError(e);
		}
	};

	const hasHoldings = holdingRows.length > 0;
	const hasTransactions = transactions.length > 0;
	const holdingsIncomplete = hasIncompleteHolding(
		toHoldingPayload(holdingRows),
	);
	const name =
		transactions[0]?.accountName ||
		accountInfo[idx]?.accountName ||
		cardInfo[idx]?.cardName;
	const saveLabel =
		isBroker && hasHoldings && hasTransactions
			? `Save ${holdingRows.length} holdings + ${transactions.length} transactions for ${name}`
			: isBroker && hasHoldings
				? `Save ${holdingRows.length} holdings for ${name}`
				: `Save ${transactions.length} transactions for ${name}`;

	return (
		<div className="flex flex-col gap-6">
			{entityBalance && (
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-sm font-medium">Statement balance check</span>
					<StatementBalanceBadge balance={entityBalance} />
					{entityBalance.status === "mismatch" &&
						entityBalance.openingBalance !== null &&
						entityBalance.closingBalance !== null && (
							<span className="text-xs text-base-content/70">
								Closing{" "}
								{formatStatementBalance(
									entityBalance.closingBalance,
									entityBalance.currency,
								)}{" "}
								− opening{" "}
								{formatStatementBalance(
									entityBalance.openingBalance,
									entityBalance.currency,
								)}{" "}
								={" "}
								{formatStatementBalance(
									entityBalance.closingBalance - entityBalance.openingBalance,
									entityBalance.currency,
								)}
								, parsed transactions total{" "}
								{formatStatementBalance(
									entityBalance.parsedTotal,
									entityBalance.currency,
								)}
							</span>
						)}
				</div>
			)}
			{isBroker && hasHoldings && (
				<PortfolioTable
					rows={holdingRows}
					setRows={setHoldingRows}
					canEdit={!saved}
				/>
			)}
			{hasTransactions && (
				<TransactionViewerTable
					transactions={editableTransactions}
					setTransactions={setEditableTransactions}
					tagData={tagData}
					usersRes={users}
					saved={saved}
				/>
			)}
			{/* Single sticky action bar at bottom */}
			<div className="sticky bottom-0 bg-base-100/95 backdrop-blur-sm py-3 border-t border-base-300 flex flex-col items-end gap-2">
				{holdingsIncomplete && (
					<div role="alert" className="alert alert-warning py-2 w-full">
						<span>Give every holding an instrument name before saving.</span>
					</div>
				)}
				{error && (
					<div role="alert" className="alert alert-error w-full">
						<span>{error}</span>
					</div>
				)}
				<div className="flex items-center gap-2">
					{saved && savedStatementId !== undefined && (
						<Link
							to="/inventory/statements/$statementId"
							params={{ statementId: `${savedStatementId}` }}
							className="btn btn-outline btn-sm xl:btn-md"
						>
							View statement
						</Link>
					)}
					<button
						type="button"
						className="btn btn-primary btn-sm xl:btn-md"
						disabled={
							saved ||
							requestSuccess ||
							holdingsIncomplete ||
							(!hasHoldings && !hasTransactions)
						}
						onClick={handleSaveTransactionsClick}
					>
						{saved ? "Saved" : saveLabel}
					</button>
				</div>
			</div>
		</div>
	);
};

export default function UploadViewer({
	fileUploadRes,
	tagData,
	companies,
	userId,
	usersRes,
}: TransactionViewerProps) {
	const [entitiesLinked, setEntitiesLinked] = useState(false);
	const [linkedEntities, setLinkedEntities] = useState<
		Map<number, { statementOwnerId: number; entityId: number }>
	>(new Map());
	const [savedStatements, setSavedStatements] = useState<Map<number, number>>(
		new Map(),
	);
	const [selectedTab, setSelectedTab] = useState(0);

	// Compute unlinked entities from the upload response
	const unlinkedEntities = fileUploadRes.statementInfo.statementOwnerIds
		.map((ownerId, idx) => {
			if (ownerId != null) return null;
			const isCard = !!fileUploadRes.cardInfo[idx];
			const name =
				fileUploadRes.accountInfo[idx]?.accountName ||
				fileUploadRes.cardInfo[idx]?.cardName;
			const type: "account" | "card" = isCard ? "card" : "account";
			const availableEntities = isCard
				? fileUploadRes.availableCards[idx]
				: fileUploadRes.availableAccounts[idx];
			return {
				index: idx,
				name: name ?? "Unknown",
				type,
				availableEntities: availableEntities ?? [],
				companyId: fileUploadRes.companyId,
			};
		})
		.filter((e): e is NonNullable<typeof e> => e !== null);

	const handleEntityLinked = (
		index: number,
		statementOwnerId: number,
		entityId: number,
	) => {
		setLinkedEntities((prev) => {
			const next = new Map(prev);
			next.set(index, { statementOwnerId, entityId });
			return next;
		});
	};

	const handleAllLinked = () => {
		setEntitiesLinked(true);
	};

	const handleTabSaved = (idx: number, statementId: number) => {
		setSavedStatements((prev) => {
			const next = new Map(prev);
			next.set(idx, statementId);
			return next;
		});
	};

	// If there are unlinked entities and we haven't linked them all yet, show the link panel
	if (!entitiesLinked && unlinkedEntities.length > 0) {
		return (
			<EntityLinkPanel
				unlinkedEntities={unlinkedEntities}
				companies={companies}
				userId={userId}
				onAllLinked={handleAllLinked}
				onEntityLinked={handleEntityLinked}
			/>
		);
	}

	const savedCount = savedStatements.size;
	const totalTabs = fileUploadRes.taggedTransactions.length;

	return (
		<div>
			<div className="tabs tabs-border overflow-x-auto" role="tablist">
				{fileUploadRes.taggedTransactions.map((transactionsPerAccount, idx) => {
					const uniqueKey =
						fileUploadRes.accountInfo[idx]?.accountName ||
						fileUploadRes.cardInfo[idx]?.cardName;
					const isCard = !!fileUploadRes.cardInfo[idx];
					const isBroker = fileUploadRes.statementType === "broker";
					const linked = linkedEntities.get(idx);
					const hasOwnerId =
						linked?.statementOwnerId ??
						fileUploadRes.statementInfo.statementOwnerIds[idx];
					const txnCount = transactionsPerAccount.length;
					const holdingCount = fileUploadRes.portfolio[idx]?.length ?? 0;
					const entityBalance =
						fileUploadRes.cardInfo[idx]?.balance ??
						fileUploadRes.accountInfo[idx]?.balance;

					const typeBadge = isBroker ? (
						<span className="badge badge-primary badge-xs ml-1">Broker</span>
					) : isCard ? (
						<span className="badge badge-secondary badge-xs ml-1">Card</span>
					) : (
						<span className="badge badge-accent badge-xs ml-1">Account</span>
					);

					const statusBadge = !hasOwnerId ? (
						<span className="badge badge-warning badge-xs ml-1">Unlinked</span>
					) : savedStatements.has(idx) ? (
						<span className="badge badge-success badge-xs ml-1">Saved</span>
					) : (
						<span className="badge badge-ghost badge-xs ml-1">Unsaved</span>
					);

					return (
						<button
							type="button"
							key={uniqueKey}
							role="tab"
							aria-selected={selectedTab === idx}
							className={`tab ${selectedTab === idx ? "tab-active" : ""}`}
							onClick={() => setSelectedTab(idx)}
						>
							{getTabIcon(isBroker ? "broker" : isCard ? "card" : "account")}
							<span className="truncate max-w-[200px]">{uniqueKey}</span>
							{typeBadge}
							{txnCount > 0 && (
								<span className="badge badge-ghost badge-xs ml-1">
									{txnCount} txns
								</span>
							)}
							{holdingCount > 0 && (
								<span className="badge badge-info badge-xs ml-1">
									{holdingCount} holdings
								</span>
							)}
							{entityBalance && (
								<span className="ml-1">
									<StatementBalanceBadge balance={entityBalance} />
								</span>
							)}
							{statusBadge}
						</button>
					);
				})}
				{totalTabs > 1 && (
					<div
						tabIndex={0}
						className="tab px-3 py-2 text-xs text-base-content/50 flex items-center gap-2"
						role="tab"
						aria-disabled="true"
					>
						{getTabIcon("progress")} {savedCount} of {totalTabs} saved
					</div>
				)}
			</div>
			{(() => {
				const transactionsPerAccount =
					fileUploadRes.taggedTransactions[selectedTab];
				const uniqueKey =
					fileUploadRes.accountInfo[selectedTab]?.accountName ||
					fileUploadRes.cardInfo[selectedTab]?.cardName;
				const linked = linkedEntities.get(selectedTab);
				return (
					<TabContent
						key={uniqueKey}
						fileUploadRes={fileUploadRes}
						tagData={tagData}
						usersRes={usersRes}
						transactions={transactionsPerAccount}
						idx={selectedTab}
						statementOwnerId={
							linked?.statementOwnerId ??
							fileUploadRes.statementInfo.statementOwnerIds[selectedTab]
						}
						linkedEntityId={linked?.entityId}
						isSaved={savedStatements.has(selectedTab)}
						savedStatementId={savedStatements.get(selectedTab)}
						onSaved={handleTabSaved}
					/>
				);
			})()}
		</div>
	);
}

function getTabIcon(type: "card" | "account" | "broker" | "progress") {
	switch (type) {
		case "card":
			return (
				<svg
					aria-label="card"
					className="w-4 h-4"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
					/>
				</svg>
			);
		case "account":
			return (
				<svg
					aria-label="account"
					className="w-4 h-4"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
					/>
				</svg>
			);
		case "broker":
			return (
				<svg
					aria-label="broker"
					className="w-4 h-4"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
					/>
				</svg>
			);
		case "progress":
			return (
				<svg
					aria-label="progress"
					className="w-4 h-4"
					fill="none"
					stroke="currentColor"
					viewBox="0 0 24 24"
				>
					<path
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth={2}
						d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
					/>
				</svg>
			);
	}
}
