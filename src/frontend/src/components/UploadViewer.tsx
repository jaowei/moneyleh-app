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
	statementOwnerId: number | undefined;
	linkedEntityId: number | undefined;
	isSaved: boolean;
	onSaved: (idx: number) => void;
}

interface TransactionsTableProps {
	transactions: FileUploadRes["taggedTransactions"][0];
	holdings: FileUploadRes["portfolio"][0];
	statementInfo: Omit<FileUploadRes["statementInfo"], "statementOwnerIds"> & {
		statementOwnershipId: number | null | undefined;
	};
	accountInfo?: FileUploadRes["accountInfo"][0];
	cardInfo?: FileUploadRes["cardInfo"][0];
	tagData: Tag[];
	saveDisabled: boolean;
	companyId: number;
	usersRes: UsersResponse;
	onSaveSuccess?: () => void;
	saveLabel?: string;
	hideActionBar?: boolean;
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
	holdings,
	statementInfo,
	accountInfo,
	cardInfo,
	tagData,
	saveDisabled,
	companyId,
	usersRes,
	onSaveSuccess,
	saveLabel: saveLabelProp,
	hideActionBar,
}: TransactionsTableProps) => {
	const { user } = useAuth();
	const [editableTransactions, setEditableTransactions] =
		useState(transactions);
	const [selectState, setSelectState] = useState(
		Array(transactions.length).fill(false),
	);
	const { requestSuccess, error, onSuccess, onError, reset } =
		useRequestState();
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

	const userId = user?.id;
	const name =
		transactions[0]?.accountName ||
		accountInfo?.accountName ||
		cardInfo?.cardName;
	const hasMultiSelect = selectState.some((val) => val === true);
	const allSelected =
		selectState.length > 0 && selectState.every((val) => val === true);
	const someSelected = hasMultiSelect && !allSelected;
	const hasAnythingToSave =
		editableTransactions.length > 0 || holdings.length > 0;
	const holdingsIncomplete = hasIncompleteHolding(holdings);
	const saveLabel =
		saveLabelProp ??
		(holdings.length
			? editableTransactions.length > 0
				? `Save holdings and transactions for ${name}`
				: `Save holdings for ${name}`
			: `Save transactions for ${name}`);

	const handleSaveTransactionsClick = async () => {
		if (!statementInfo.statementOwnershipId) throw new Error();
		reset();
		const accountId = accountInfo?.accountId;
		const cardId = cardInfo?.cardId;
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
					holdings,
					statementInfo: {
						...statementInfo,
						statementOwnershipId: statementInfo.statementOwnershipId,
					},
					cardInfo,
					accountInfo,
					companyId,
					userId,
				},
			});
			if (!res.ok) {
				onError(await res.text());
			} else {
				onSaveSuccess?.();
				onSuccess();
			}
		} catch (e) {
			onError(e);
		}
	};
	if (!userId) {
		return <div>Please sign in again</div>;
	}

	const handleTagChange = (selectedTags: UiTag[]) => {
		const isAppending = baseTags.size > 0;
		setEditableTransactions((existing) =>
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
		setEditableTransactions((existing) =>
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
		setSelectState(Array(editableTransactions.length).fill(e.target.checked));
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
			selectedIdxs.map((idx) => [idx, editableTransactions[idx].tags]),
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
			{!hideActionBar && (
				<div className="flex flex-col items-center sticky top-0 bg-base-100 z-10 w-full py-2 shadow gap-2">
					<button
						type="button"
						className="btn btn-primary btn-sm xl:btn-md "
						disabled={
							saveDisabled ||
							requestSuccess ||
							!hasAnythingToSave ||
							holdingsIncomplete
						}
						onClick={handleSaveTransactionsClick}
					>
						{saveLabel}
					</button>
					{holdingsIncomplete && (
						<div role="alert" className="alert alert-warning py-2">
							<span>Give every holding an instrument name before saving.</span>
						</div>
					)}
					{error && (
						<div role="alert" className="alert alert-error">
							<span>{error}</span>
						</div>
					)}
					{hasMultiSelect && (
						<div className="flex flex-col gap-2 items-center">
							<div className="flex flex-row gap-3 items-center">
								<TagPicker onTagPickerClick={handleMultiSelectTagPickerOpen} />
								<TransactionSplitButton onClick={handleMultiSelectSplitOpen} />
							</div>
							<p className="text-sm text-warning-content">
								Note: You are in multi-select mode, tag selections will be added
								to existing tags while split selections will override values
							</p>
						</div>
					)}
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
								disabled={requestSuccess || !editableTransactions.length}
							/>
						</th>
						<th className="w-32">Transaction Date</th>
						<th className="min-w-[280px]">Description</th>
						<th className="w-16 text-center">Currency</th>
						<th className="w-28 text-right">Amount</th>
						<th className="min-w-[200px]">Tags</th>
						<th className="w-24 text-center">Split Transaction</th>
					</tr>
				</thead>
				<tbody>
					{editableTransactions.map((t, idx) => {
						return (
							<TransactionViewerRow
								key={t.id}
								transaction={t}
								setTransactions={setEditableTransactions}
								transactionIndex={idx}
								canEdit={!requestSuccess && !hasMultiSelect}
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
	onSaved,
}: TransactionViewerTabContentProps) => {
	const { statementInfo, accountInfo, cardInfo, companyId } = fileUploadRes;

	const [saved, setSaved] = useState(isSaved);
	const [holdingRows, setHoldingRows] = useState(() =>
		toEditableHoldingRows(fileUploadRes.portfolio[idx] ?? []),
	);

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

	const handleSaveSuccess = () => {
		setSaved(true);
		onSaved(idx);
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
			{isBroker && hasHoldings && (
				<PortfolioTable
					rows={holdingRows}
					setRows={setHoldingRows}
					canEdit={!saved}
				/>
			)}
			{hasTransactions && (
				<TransactionViewerTable
					transactions={transactions}
					holdings={toHoldingPayload(holdingRows)}
					statementInfo={{
						statementDate: statementInfo.statementDate,
						statementOwnershipId: statementOwnerId,
					}}
					accountInfo={resolvedAccountInfo}
					cardInfo={resolvedCardInfo}
					tagData={tagData}
					saveDisabled={holdingsIncomplete}
					companyId={companyId}
					usersRes={users}
					onSaveSuccess={handleSaveSuccess}
					saveLabel={saveLabel}
					hideActionBar
				/>
			)}
			{/* Single sticky action bar at bottom */}
			<div className="sticky bottom-0 bg-base-100/95 backdrop-blur-sm py-3 border-t border-base-300 flex justify-end">
				<button
					type="button"
					className="btn btn-primary btn-sm xl:btn-md"
					disabled={
						saved || holdingsIncomplete || (!hasHoldings && !hasTransactions)
					}
					onClick={() => {}}
				>
					{saved ? "Saved" : saveLabel}
				</button>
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
	const [savedTabs, setSavedTabs] = useState<Set<number>>(new Set());
	const [selectedTab, setSelectedTab] = useState(0);

	// Compute unlinked entities from the upload response
	const unlinkedEntities = fileUploadRes.statementInfo.statementOwnerIds
		.map((ownerId, idx) => {
			if (ownerId !== undefined) return null;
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

	const handleTabSaved = (idx: number) => {
		setSavedTabs((prev) => {
			const next = new Set(prev);
			next.add(idx);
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

	const savedCount = savedTabs.size;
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

					const typeBadge = isBroker ? (
						<span className="badge badge-primary badge-xs ml-1">Broker</span>
					) : isCard ? (
						<span className="badge badge-secondary badge-xs ml-1">Card</span>
					) : (
						<span className="badge badge-accent badge-xs ml-1">Account</span>
					);

					const statusBadge = !hasOwnerId ? (
						<span className="badge badge-warning badge-xs ml-1">Unlinked</span>
					) : savedTabs.has(idx) ? (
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
							(fileUploadRes.statementInfo.statementOwnerIds[selectedTab] as
								| number
								| undefined)
						}
						linkedEntityId={linked?.entityId}
						isSaved={savedTabs.has(selectedTab)}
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
