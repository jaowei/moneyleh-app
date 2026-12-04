import { useRouter } from "@tanstack/react-router";
import React, {
	type ChangeEvent,
	type Dispatch,
	type SetStateAction,
	useState,
} from "react";
import { useAuth } from "../context/auth.tsx";
import { useAccountCardModal } from "../hooks/useAccountCardModal.ts";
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
	type PostAccountRes,
	type PostCardRes,
	type Tag,
	type TransactionSplitUI,
	uiRouteClient,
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
import { getBackendErrorResponse } from "../lib/error.ts";
import { AccountCardDialog } from "./AccountCardDialog.tsx";
import { EditableCell } from "./EditableCell.tsx";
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

interface TransactionViewerTabContentProps extends TransactionViewerProps {
	transactions: FileUploadRes["taggedTransactions"][0];
	idx: number;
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
	const saveLabel = holdings.length
		? editableTransactions.length > 0
			? `Save holdings and transactions for ${name}`
			: `Save holdings for ${name}`
		: `Save transactions for ${name}`;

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
	companies,
	tagData,
	usersRes: users,
	userId,
}: TransactionViewerTabContentProps) => {
	const router = useRouter();
	const {
		statementInfo,
		accountInfo,
		cardInfo,
		companyId,
		availableAccounts,
		availableCards,
	} = fileUploadRes;

	const {
		dialogRef,
		addingError,
		setAddingError,
		handleModalClose,
		handleModalOpen,
	} = useAccountCardModal();

	const statementIsNotLinked = !statementInfo.statementOwnerIds[idx];
	const [isUnlinked, setIsUnlinked] = useState(statementIsNotLinked);
	const [newStatementOwnerId, setNewStatementOwnerId] = useState<number>();
	const [linkedEntityId, setLinkedEntityId] = useState<number>();
	const [saved, setSaved] = useState(false);
	const [holdingRows, setHoldingRows] = useState(() =>
		toEditableHoldingRows(fileUploadRes.portfolio[idx] ?? []),
	);
	const [entitiesToLink, setEntitiesToLink] = useState(
		availableAccounts[idx] || availableCards[idx] || [],
	);

	const isCard = cardInfo[idx]?.cardName;
	const isAccount = accountInfo[idx]?.accountName;
	const title = isCard ? "Card" : "Account";
	const name =
		transactions[0]?.accountName ||
		accountInfo[idx]?.accountName ||
		cardInfo[idx]?.cardName;
	const initialValues = {
		name,
		companyId: `${companyId}`,
	};

	// A freshly linked account/card only updates `newStatementOwnerId`; the
	// upload response still has the entity id as undefined. Backfill it so the
	// save payload carries a real accountId/cardId.
	const resolvedAccountInfo = accountInfo[idx]
		? {
				...accountInfo[idx],
				accountId: accountInfo[idx].accountId ?? linkedEntityId,
			}
		: undefined;
	const resolvedCardInfo = cardInfo[idx]
		? { ...cardInfo[idx], cardId: cardInfo[idx].cardId ?? linkedEntityId }
		: undefined;

	const handleDialogAddClick = async (id: number) => {
		const data = isAccount
			? { accountData: [{ accountId: id, userId }] }
			: { cardData: [{ cardId: id, userId }] };
		const assignRes = await uiRouteClient.assignTo[":userId"].$post({
			param: { userId },
			json: data,
		});
		const linkRes = await uiRouteClient.linkStatement.$post({
			json: {
				identifier: name,
				...(isAccount ? { accountId: id } : { cardId: id }),
			},
		});
		if (assignRes.ok && linkRes.ok) {
			dialogRef.current?.close();
			router.invalidate();
			setIsUnlinked(false);
			const linked = await linkRes.json();
			setNewStatementOwnerId(linked.data.id);
			setLinkedEntityId(
				linked.data.accountId ?? linked.data.cardId ?? undefined,
			);
		} else if (!assignRes.ok) {
			setAddingError((await getBackendErrorResponse(assignRes)).message);
		} else {
			setAddingError((await getBackendErrorResponse(linkRes)).message);
		}
	};

	const handleLinkFormSuccess = (created: PostAccountRes | PostCardRes) => {
		const { id, name, companyId } = created;
		const targetCompany = companies.find((company) => company.id === companyId);
		if (!targetCompany) throw new Error("Could not find company");
		const companyName = targetCompany.name;
		const newEntity = { id, name, companyName };
		setEntitiesToLink((prev) => [...prev, newEntity]);
	};

	return (
		<>
			<input
				type="radio"
				name="transactions-tabs"
				className="tab"
				aria-label={`${name}`}
				defaultChecked={idx === 0}
			/>
			<div className="tab-content border-base-300 bg-base-100 max-h-[58vh] xl:max-h-[65vh] overflow-auto">
				{isUnlinked && (
					<div>
						<h2 className="text-xl xl:text-2xl">New {title} detected</h2>
						<p>
							{name} is not associated with any {title}, link to existing or
							create a new {title}
						</p>
						<button
							type="button"
							className="btn btn-sm btn-accent"
							onClick={handleModalOpen}
						>
							Link or add {title}
						</button>
					</div>
				)}
				{fileUploadRes.statementType === "broker" && (
					<PortfolioTable
						rows={holdingRows}
						setRows={setHoldingRows}
						canEdit={!saved && !isUnlinked}
					/>
				)}
				<TransactionViewerTable
					transactions={transactions}
					holdings={toHoldingPayload(holdingRows)}
					statementInfo={{
						statementDate: statementInfo.statementDate,
						statementOwnershipId:
							statementInfo.statementOwnerIds[idx] || newStatementOwnerId,
					}}
					accountInfo={resolvedAccountInfo}
					cardInfo={resolvedCardInfo}
					tagData={tagData}
					saveDisabled={isUnlinked}
					companyId={companyId}
					usersRes={users}
					onSaveSuccess={() => setSaved(true)}
				/>
				<AccountCardDialog
					ref={dialogRef}
					entityType={isAccount ? "account" : "card"}
					companyData={companies}
					userId={userId}
					onModalClose={handleModalClose}
					handleSelection={handleDialogAddClick}
					entitiesToAdd={entitiesToLink}
					selectionError={addingError}
					formInitialValues={initialValues}
					onFormSuccess={handleLinkFormSuccess}
				/>
			</div>
		</>
	);
};

export default function UploadViewer({
	fileUploadRes,
	tagData,
	companies,
	userId,
	usersRes,
}: TransactionViewerProps) {
	return (
		<div className="tabs tabs-border">
			{fileUploadRes.taggedTransactions.map((transactionsPerAccount, idx) => {
				const uniqueKey =
					fileUploadRes.accountInfo[idx]?.accountName ||
					fileUploadRes.cardInfo[idx]?.cardName;
				return (
					<TabContent
						key={uniqueKey}
						fileUploadRes={fileUploadRes}
						tagData={tagData}
						companies={companies}
						userId={userId}
						usersRes={usersRes}
						transactions={transactionsPerAccount}
						idx={idx}
					/>
				);
			})}
		</div>
	);
}
