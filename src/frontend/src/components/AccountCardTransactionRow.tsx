import { Link, useRouter } from "@tanstack/react-router";
import { type Dispatch, type SetStateAction, useState } from "react";
import type { SplitEditorOpenHandler } from "../hooks/useTransactionSplitModal";
import {
	backendRouteClient,
	type GetTransactionDataRes,
} from "../lib/backend-clients";
import { toLocaleDateString } from "../lib/date-utils";
import {
	type EditableTransactionField,
	editableFields,
	editableFieldTypes,
	updateEditableField,
} from "../lib/editable-fields";
import { EditableCell } from "./EditableCell";
import type { UiTag } from "./TagPicker";
import { TagTableViewer } from "./TagTableViewer";
import { TransactionSplitButton } from "./TransactionSplit";

type Transaction = GetTransactionDataRes["transactions"][0];

interface TransactionRowProps {
	userId: string;
	transaction: Transaction;
	transactionIndex: number;
	highlighted?: boolean;
	onTagEditorOpen: (tags: UiTag[], currentIdxs: number[]) => void;
	onTransactionSplitOpen: SplitEditorOpenHandler;
	setTransactions: Dispatch<SetStateAction<Transaction[]>>;
	onActionError: (msg: string) => void;
	onActionSuccess: (msg: string) => void;
}

export const AccountCardTransactionRow = ({
	userId,
	transaction,
	transactionIndex,
	highlighted = false,
	onTagEditorOpen,
	onTransactionSplitOpen,
	setTransactions,
	onActionError,
	onActionSuccess,
}: TransactionRowProps) => {
	const [editRow, setEditRow] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	// Values to restore when the user cancels an edit.
	const [editSnapshot, setEditSnapshot] = useState<Transaction | null>(null);
	const router = useRouter();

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
	const handleEditClick = () => {
		setEditSnapshot({ ...transaction });
		setEditRow(true);
	};
	const handleSaveRowClick = async () => {
		try {
			const res = await backendRouteClient.api.transaction[":userId"].$patch({
				param: { userId },
				json: {
					transactions: [transaction],
				},
			});
			if (res.ok) {
				router.invalidate();
				setEditRow(false);
				setEditSnapshot(null);
				onActionSuccess(`Row edited!`);
			} else {
				const errText = await res.text();
				onActionError(`Failed to edit: ${errText}`);
			}
		} catch (error) {
			onActionError(`Failed to edit: ${error}`);
		}
	};
	const handleCancelRowClick = () => {
		if (editSnapshot) {
			setTransactions((existing) =>
				existing.map((txn) =>
					txn.id === editSnapshot.id ? editSnapshot : txn,
				),
			);
		}
		setEditSnapshot(null);
		setEditRow(false);
	};
	const handleTagPickerClick = () => {
		onTagEditorOpen(transaction.tags, [transactionIndex]);
	};
	const handleSplitModalClick = () => {
		onTransactionSplitOpen([transactionIndex], transaction.split);
	};
	const handleDeleteRowClick = async () => {
		try {
			const res = await backendRouteClient.api.transaction[":userId"][
				":transactionId"
			].$delete({
				param: {
					userId,
					transactionId: `${transaction.id}`,
				},
			});
			if (res.ok) {
				router.invalidate();
				setTransactions((existing) => {
					return existing.filter((t) => t.id !== transaction.id);
				});
				onActionSuccess("Row deleted!");
			} else {
				const errText = await res.text();
				onActionError(`Error deleting row: ${errText}`);
			}
		} catch (error) {
			onActionError(`Error deleting row: ${error}`);
		}
	};
	return (
		<tr
			id={`transaction-${transaction.id}`}
			className={highlighted ? "bg-warning/20" : undefined}
		>
			{editableFields.map((field) => (
				<EditableCell
					key={field}
					field={field}
					editing={editRow}
					type={editableFieldTypes[field]}
					value={transaction[field]}
					className={field === "currency" ? "hidden xl:table-cell" : ""}
					// The currency column is hidden on tablet-width screens,
					// so the amount carries the code there instead.
					currency={field === "amount" ? transaction.currency : undefined}
					onChange={(val) => handleCellChange(val, field)}
				/>
			))}
			<td>
				<div className="flex flex-wrap gap-1">
					{transaction.statements.length > 0 ? (
						transaction.statements.map((statement) => (
							<Link
								key={statement.id}
								to="/inventory/statements/$statementId"
								params={{ statementId: `${statement.id}` }}
								className="badge badge-outline badge-sm"
							>
								{toLocaleDateString(statement.statementDate)}
							</Link>
						))
					) : (
						<span className="badge badge-ghost badge-sm">Manual</span>
					)}
				</div>
			</td>
			<td>
				<TagTableViewer
					selectedTags={transaction.tags}
					canEdit={editRow}
					onTagChange={handleTagChange}
					onAddTagClick={handleTagPickerClick}
				/>
			</td>
			<td className="text-center">
				<TransactionSplitButton
					onClick={handleSplitModalClick}
					disabled={!editRow}
					hasSplit={!!transaction.split?.share}
					forTable
				/>
			</td>
			{/* No z-index here: daisyUI's pinned <thead> (z-1) must paint over it, or
			    the header's Actions cell is hidden by the body cells when scrolling. */}
			<td
				className={`sticky right-0 border-l border-base-300 ${
					transactionIndex % 2 === 0 ? "bg-base-100" : "bg-base-200"
				}`}
			>
				{confirmDelete ? (
					<div className="flex flex-row gap-2">
						<span className="text-xs">Delete?</span>
						<button
							type="button"
							className="btn btn-xs btn-error"
							onClick={handleDeleteRowClick}
						>
							yes
						</button>
						<button
							type="button"
							className="btn btn-xs btn-ghost"
							onClick={() => setConfirmDelete(false)}
						>
							cancel
						</button>
					</div>
				) : (
					<div className="flex flex-row gap-2">
						{editRow ? (
							<>
								<button
									type="button"
									className="btn btn-xs btn-secondary"
									onClick={handleSaveRowClick}
								>
									save
								</button>
								<button
									type="button"
									className="btn btn-xs btn-ghost"
									onClick={handleCancelRowClick}
								>
									cancel
								</button>
							</>
						) : (
							<button
								type="button"
								className="btn btn-xs btn-primary"
								onClick={handleEditClick}
							>
								edit
							</button>
						)}
						{!editRow && (
							<button
								type="button"
								className="btn btn-xs btn-error"
								onClick={() => setConfirmDelete(true)}
							>
								delete
							</button>
						)}
					</div>
				)}
			</td>
		</tr>
	);
};
