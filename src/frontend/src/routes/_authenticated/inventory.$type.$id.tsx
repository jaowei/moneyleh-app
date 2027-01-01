import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AccountCardChart } from "../../components/AccountCardChart.tsx";
import { AccountCardStats } from "../../components/AccountCardStats.tsx";
import { AccountCardTransactionRow } from "../../components/AccountCardTransactionRow.tsx";
import BulkUploadModal from "../../components/BulkUploadModal.tsx";
import { DismissableAlert } from "../../components/DismissableAlert.tsx";
import { TagPickerModal, type UiTag } from "../../components/TagPicker.tsx";
import { TransactionSplitModal } from "../../components/TransactionSplit.tsx";
import { EditableTransactionsTableHeader } from "../../components/TransactionsTableHeader.tsx";
import { useTagModal } from "../../hooks/useTagModal.ts";
import { useTransactionSplitModal } from "../../hooks/useTransactionSplitModal.ts";
import { fetchAllUsers } from "../../lib/auth-client.ts";
import {
	backendRouteClient,
	fetchTagData,
	type GetTransactionDataRes,
	type TransactionSplitUI,
} from "../../lib/backend-clients.ts";
import { toLocaleDateString } from "../../lib/date-utils.ts";
import { getBackendErrorResponse } from "../../lib/error.ts";

export const Route = createFileRoute("/_authenticated/inventory/$type/$id")({
	component: InventoryDataComponent,
	// The API caps rows at 100; ask for more only when the user asks for more.
	validateSearch: (
		search: Record<string, unknown>,
	): { limit: number; statementId?: number; transactionId?: number } => {
		const statementId = Number(search?.statementId);
		const transactionId = Number(search?.transactionId);
		return {
			limit: Number(search?.limit ?? 100),
			...(Number.isInteger(statementId) && statementId > 0
				? { statementId }
				: {}),
			...(Number.isInteger(transactionId) && transactionId > 0
				? { transactionId }
				: {}),
		};
	},
	loaderDeps: ({ search: { limit, statementId } }) => ({ limit, statementId }),
	loader: async ({ context, params, deps: { limit, statementId } }) => {
		const { auth } = context;
		if (!auth?.user?.id) {
			throw new Error();
		}

		let data: GetTransactionDataRes;

		const queryParamsId =
			params.type === "account"
				? { type: params.type, accountId: params.id }
				: { type: params.type, cardId: params.id };

		const res = await backendRouteClient.api.transaction[":userId"].$get({
			param: { userId: auth.user.id },
			query: {
				...queryParamsId,
				limit: `${limit}`,
				...(statementId ? { statementId: `${statementId}` } : {}),
			},
		});

		if (res.ok) {
			data = await res.json();
		} else {
			throw await getBackendErrorResponse(res);
		}

		const tagData = await fetchTagData();
		const { data: userData, error } = await fetchAllUsers(auth.user.id);
		if (error) {
			throw error;
		}

		return {
			data,
			tagData,
			crumb: data.displayName,
			userId: auth.user.id,
			usersRes: userData,
		};
	},
});

function InventoryDataComponent() {
	const { data, tagData, userId, usersRes } = Route.useLoaderData();
	const { id, type } = Route.useParams();
	const { limit, statementId, transactionId } = Route.useSearch();
	const router = useRouter();
	const navigate = Route.useNavigate();
	const {
		tagModalRef,
		indexsEditing,
		selectedTags,
		handleTagEditorClose,
		handleTagEditorOpen,
		handleTagEditorChange,
	} = useTagModal();
	const {
		splitModalRef,
		currentSplit,
		txnSplitIdx,
		handleSplitEditorChange,
		handleSplitEditorClose,
		handleSplitEditorOpen,
	} = useTransactionSplitModal();
	const [editableTransactions, setEditableTransactions] = useState(
		data.transactions,
	);
	useEffect(() => {
		setEditableTransactions(data.transactions);
		if (!transactionId) return;
		const frame = requestAnimationFrame(() => {
			document
				.getElementById(`transaction-${transactionId}`)
				?.scrollIntoView({ block: "center" });
		});
		return () => cancelAnimationFrame(frame);
	}, [data.transactions, transactionId]);
	const [rowActionError, setRowActionError] = useState("");
	const [rowActionSuccess, setRowActionSuccess] = useState("");

	const handleTagChange = (tags: UiTag[]) => {
		setEditableTransactions((existing) =>
			existing.map((txn, idx) => {
				if (indexsEditing.includes(idx)) {
					return {
						...txn,
						tags,
					};
				} else {
					return txn;
				}
			}),
		);
		handleTagEditorChange(tags);
	};
	const handleTransactionSplitChange = (newShare?: TransactionSplitUI) => {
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
	const handleRowActionError = (msg: string) => {
		setRowActionError(msg);
	};
	const handleRowActionSuccess = (msg: string) => {
		setRowActionSuccess(msg);
	};
	const handleAlertDismiss = () => {
		setRowActionError("");
		setRowActionSuccess("");
	};

	const isCard = type === "card";
	// Card purchases are stored negative, so the amount still owed is the negated sum.
	const balances = Object.fromEntries(
		Object.entries(data.valueByCurrency).map(([currency, value]) => [
			currency,
			isCard ? -value : value,
		]),
	);

	return (
		<div className="flex h-full min-h-0 flex-col gap-3 px-4 pb-3 lg:px-6">
			{/* The layout already renders this name as the page <h1>. */}
			<div className="flex w-full shrink-0 flex-col items-start gap-3 lg:flex-row lg:items-center lg:gap-5">
				<div className="flex w-full flex-col items-center gap-3 lg:w-auto lg:gap-5">
					<AccountCardStats
						numTransactions={data.transactionCount}
						currentBalance={balances}
						latestTransactionDate={data.transactions[0]?.transactionDate}
						balanceLabel={isCard ? "Outstanding" : "Net movement"}
						balanceHint={
							isCard
								? "Sum of the card transactions imported so far — not your bank's billed balance."
								: "Sum of the transactions imported so far — not your bank balance."
						}
					/>
					<BulkUploadModal
						accountName={type === "account" ? data.displayName : undefined}
						accountId={type === "account" ? Number(id) : undefined}
						tagData={tagData}
						onAddSuccess={() => {
							router.invalidate();
						}}
						cardName={type === "card" ? data.displayName : undefined}
						cardId={type === "card" ? Number(id) : undefined}
					/>
				</div>
				<AccountCardChart chartData={data.chartData} isCard={isCard} />
			</div>
			{rowActionError && (
				<DismissableAlert
					type="error"
					message={rowActionError}
					onDismiss={handleAlertDismiss}
				/>
			)}
			{rowActionSuccess && (
				<DismissableAlert
					type="success"
					message={rowActionSuccess}
					onDismiss={handleAlertDismiss}
				/>
			)}
			<div className="flex shrink-0 flex-wrap items-center gap-2">
				<label className="flex items-center gap-2 text-sm">
					Statement
					<select
						className="select select-bordered select-sm"
						value={statementId ?? ""}
						onChange={(e) => {
							const value = e.target.value;
							navigate({
								search: (prev) => ({
									...prev,
									statementId: value ? Number(value) : undefined,
								}),
								replace: true,
							});
						}}
					>
						<option value="">All statements</option>
						{data.statementOptions.map((statement) => (
							<option key={statement.id} value={statement.id}>
								{toLocaleDateString(statement.statementDate)}
							</option>
						))}
					</select>
				</label>
				{statementId && (
					<Link
						to="/inventory/statements/$statementId"
						params={{ statementId: `${statementId}` }}
						className="btn btn-outline btn-xs"
					>
						Open statement
					</Link>
				)}
			</div>
			<div className="min-h-0 w-full flex-1 overflow-auto overscroll-contain rounded-sm border border-neutral-content">
				{data.transactions.length > 0 ? (
					<table className="table table-zebra table-sm table-pin-rows">
						<caption className="sr-only">
							Transactions for {data.displayName}
						</caption>
						<EditableTransactionsTableHeader />
						<tbody>
							{editableTransactions.map((t, idx) => (
								<AccountCardTransactionRow
									key={t.id}
									userId={userId}
									transaction={t}
									highlighted={transactionId === t.id}
									transactionIndex={idx}
									onTagEditorOpen={handleTagEditorOpen}
									onTransactionSplitOpen={handleSplitEditorOpen}
									setTransactions={setEditableTransactions}
									onActionError={handleRowActionError}
									onActionSuccess={handleRowActionSuccess}
								/>
							))}
						</tbody>
					</table>
				) : (
					<div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
						<h2 className="text-xl font-semibold">No transactions yet</h2>
						<p className="max-w-md text-base-content/70">
							Upload the {type} statement this {type} appears on, or import a
							CSV of its transactions.
						</p>
						<Link to="/inventory/upload" className="btn btn-primary btn-sm">
							Upload statement
						</Link>
					</div>
				)}
			</div>
			{data.transactions.length > 0 && (
				<div className="flex shrink-0 items-center justify-between gap-2 text-sm text-base-content/70">
					<span>
						Showing {data.transactions.length} of {data.transactionCount}{" "}
						transactions
					</span>
					{data.transactionCount > limit && (
						<Link
							from={Route.fullPath}
							search={(prev) => ({ ...prev, limit: prev.limit + 100 })}
							className="btn btn-xs btn-outline"
						>
							Load more
						</Link>
					)}
				</div>
			)}
			<TagPickerModal
				ref={tagModalRef}
				availableTags={tagData}
				selectedTags={selectedTags}
				onModalClose={handleTagEditorClose}
				onTagChange={handleTagChange}
			/>
			<TransactionSplitModal
				usersRes={usersRes}
				ref={splitModalRef}
				split={currentSplit}
				onSplitChange={handleTransactionSplitChange}
				onModalClose={handleSplitEditorClose}
			/>
		</div>
	);
}
