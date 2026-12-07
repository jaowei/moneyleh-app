import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type {
	GetCompanyRes,
	PostAccountRes,
	PostCardRes,
} from "../lib/backend-clients";
import { uiRouteClient } from "../lib/backend-clients";
import { getBackendErrorResponse } from "../lib/error";
import {
	type AccountFormProps,
	AddAccountForm,
	AddCardForm,
} from "./AddAccountCardForm";
import { AddButton } from "./AddButton";
import { ModalCloseTopRightButton } from "./ModalCloseButton";

export type Entities = {
	id: number;
	companyName: string;
	name: string;
}[];

interface UnlinkedEntity {
	index: number;
	name: string;
	type: "account" | "card";
	availableEntities: Entities;
	companyId: number;
}

interface EntityLinkPanelProps {
	unlinkedEntities: UnlinkedEntity[];
	companies: GetCompanyRes["data"];
	userId: string;
	onAllLinked: () => void;
	onEntityLinked: (
		index: number,
		statementOwnerId: number,
		entityId: number,
	) => void;
}

const AllListModalBox = ({ children }: { children: React.ReactNode }) => {
	return <div className="modal-box max-w-[80vw]">{children}</div>;
};

function EntityLinkDialog({
	ref,
	entityType,
	companyData,
	userId,
	onModalClose,
	onFormSuccess,
	entitiesToAdd,
	handleSelection,
	selectionError,
	formInitialValues,
}: {
	ref: React.Ref<HTMLDialogElement>;
	entityType: "account" | "card";
	companyData: GetCompanyRes["data"];
	userId: string;
	onModalClose: () => void;
	onFormSuccess?: (created: PostAccountRes | PostCardRes) => void;
	entitiesToAdd: Entities;
	handleSelection: (id: number) => void;
	selectionError: string;
	formInitialValues?: AccountFormProps["initialValues"];
}) {
	const [searchTerm, setSearchTerm] = useState("");
	const router = useRouter();

	const tableName = entityType === "account" ? "Accounts" : "Cards";

	const filteredEntities = entitiesToAdd.filter((ent) => {
		const targetSearchName = `${ent.companyName.toLowerCase()} ${ent.name.toLowerCase()}`;
		const matchSearchTerm = searchTerm
			? targetSearchName.includes(searchTerm)
			: true;
		return matchSearchTerm;
	});
	const handleEntitySearchInputChange: React.ChangeEventHandler<
		HTMLInputElement
	> = (e) => {
		setSearchTerm(e.target.value.toLowerCase());
	};
	const handleAddEntityClick = (id: number) => {
		handleSelection(id);
	};
	const handleFormSuccess = (created: PostAccountRes | PostCardRes) => {
		onFormSuccess?.(created);
		router.invalidate();
	};
	return (
		<dialog ref={ref} className="modal">
			<AllListModalBox>
				<ModalCloseTopRightButton onModalClose={onModalClose} />
				<input
					className="input"
					placeholder="search accounts"
					onChange={handleEntitySearchInputChange}
				/>
				{entityType === "account" ? (
					<AddAccountForm
						companies={companyData}
						userId={userId}
						onFormSubmitSuccess={handleFormSuccess}
						initialValues={formInitialValues}
					/>
				) : (
					<AddCardForm
						companies={companyData}
						userId={userId}
						onFormSubmitSuccess={handleFormSuccess}
						initialValues={formInitialValues}
					/>
				)}
				<table className="table">
					<thead>
						<tr>
							<th colSpan={3} align="center">
								{tableName}
							</th>
						</tr>
					</thead>
					<thead>
						<tr>
							<th>Company name</th>
							<th>{tableName} name</th>
							<th>Add</th>
						</tr>
					</thead>
					<tbody>
						{filteredEntities.map((acc) => (
							<tr key={acc.id}>
								<td>{acc.companyName}</td>
								<td>{acc.name}</td>
								<td>
									<AddButton onClick={() => handleAddEntityClick(acc.id)} />
								</td>
							</tr>
						))}
					</tbody>
				</table>
				{selectionError && (
					<div className="alert alert-error">{selectionError}</div>
				)}
				<div className="modal-action">
					<form method="dialog">
						<button type="button" className="btn" onClick={onModalClose}>
							Close
						</button>
					</form>
				</div>
			</AllListModalBox>
		</dialog>
	);
}

export const EntityLinkPanel = ({
	unlinkedEntities,
	companies,
	userId,
	onAllLinked,
	onEntityLinked,
}: EntityLinkPanelProps) => {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const [activeEntity, setActiveEntity] = useState<UnlinkedEntity | null>(null);
	const [addingError, setAddingError] = useState("");
	const [entitiesToLink, setEntitiesToLink] = useState<Entities>([]);
	const [linkedCount, setLinkedCount] = useState(0);

	const handleModalClose = () => {
		dialogRef.current?.close();
		setActiveEntity(null);
		setAddingError("");
		setEntitiesToLink([]);
	};
	const handleModalOpen = (entity: UnlinkedEntity) => {
		setActiveEntity(entity);
		setEntitiesToLink(entity.availableEntities);
		dialogRef.current?.showModal();
	};

	const handleDialogAddClick = async (id: number) => {
		if (!activeEntity) return;
		const { index, name, type } = activeEntity;
		const data =
			type === "account"
				? { accountData: [{ accountId: id, userId }] }
				: { cardData: [{ cardId: id, userId }] };
		const assignRes = await uiRouteClient.assignTo[":userId"].$post({
			param: { userId },
			json: data,
		});
		const linkRes = await uiRouteClient.linkStatement.$post({
			json: {
				identifier: name,
				...(type === "account" ? { accountId: id } : { cardId: id }),
			},
		});
		if (assignRes.ok && linkRes.ok) {
			const linked = await linkRes.json();
			handleModalClose();
			const entityId = linked.data.accountId ?? linked.data.cardId;
			if (entityId != null) {
				onEntityLinked(index, linked.data.id, entityId);
				setLinkedCount((c) => c + 1);
			}
		} else if (!assignRes.ok) {
			setAddingError((await getBackendErrorResponse(assignRes)).message);
		} else {
			setAddingError((await getBackendErrorResponse(linkRes)).message);
		}
	};

	const handleFormSuccess = (created: PostAccountRes | PostCardRes) => {
		const { id, name, companyId } = created;
		const targetCompany = companies.find((company) => company.id === companyId);
		if (!targetCompany) throw new Error("Could not find company");
		const companyName = targetCompany.name;
		const newEntity = { id, name, companyName };
		setEntitiesToLink((prev) => [...prev, newEntity]);
	};

	const allLinked = linkedCount === unlinkedEntities.length;

	return (
		<>
			<div className="card card-border bg-base-100 mb-4">
				<div className="card-body">
					<h2 className="card-title">Link Accounts & Cards</h2>
					<p className="text-sm text-base-content/70 mb-4">
						{unlinkedEntities.length}{" "}
						{unlinkedEntities.length === 1 ? "entity" : "entities"} from this
						statement need to be linked to your accounts or cards.
					</p>
					<div className="space-y-3">
						{unlinkedEntities.map((entity) => (
							<div
								key={entity.index}
								className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-base-200 rounded"
							>
								<div className="flex items-center gap-3">
									<span
										className={`badge badge-primary ${entity.type === "card" ? "badge-secondary" : ""}`}
									>
										{entity.type === "card" ? "Card" : "Account"}
									</span>
									<span className="font-medium">{entity.name}</span>
								</div>
								<button
									type="button"
									className="btn btn-sm btn-accent"
									onClick={() => handleModalOpen(entity)}
								>
									Link or add {entity.type}
								</button>
							</div>
						))}
					</div>
					{allLinked && (
						<div className="mt-4 flex justify-end">
							<button
								type="button"
								className="btn btn-primary"
								onClick={onAllLinked}
							>
								Continue to review
							</button>
						</div>
					)}
				</div>
			</div>
			<EntityLinkDialog
				ref={dialogRef}
				entityType={activeEntity?.type ?? "account"}
				companyData={companies}
				userId={userId}
				onModalClose={handleModalClose}
				onFormSuccess={handleFormSuccess}
				entitiesToAdd={entitiesToLink}
				handleSelection={handleDialogAddClick}
				selectionError={addingError}
				formInitialValues={
					activeEntity
						? {
								name: activeEntity.name,
								companyId: String(activeEntity.companyId),
							}
						: undefined
				}
			/>
		</>
	);
};
