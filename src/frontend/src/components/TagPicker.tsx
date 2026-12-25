import { useRouter } from "@tanstack/react-router";
import React, {
	type ChangeEvent,
	type FormEvent,
	useId,
	useState,
} from "react";
import { backendRouteClient, type Tag } from "../lib/backend-clients.ts";
import { ModalCloseFooterButton } from "./ModalCloseButton.tsx";

export type UiTag = Pick<Tag, "id" | "description">;

interface TagModalProps {
	ref: React.RefObject<HTMLDialogElement | null>;
	onTagChange: (selectedTags: UiTag[]) => void;
	onModalClose: () => void;
	selectedTags: UiTag[];
	availableTags: UiTag[];
	hint?: string;
}

interface TagPickerProps {
	onTagPickerClick: () => void;
	disabled?: boolean;
	forTable?: boolean;
}

const sortTags = (tags: UiTag[]) =>
	[...tags].sort((a, b) =>
		a.description.localeCompare(b.description, undefined, {
			sensitivity: "base",
		}),
	);

const matchesTag = (query: string) => (tag: UiTag) =>
	!query || tag.description.toLowerCase().includes(query);

const sortRecentFirst = (tags: UiTag[], recentIds: number[]) => {
	const sorted = sortTags(tags);
	if (!recentIds.length) return sorted;
	const recentRank = new Map(recentIds.map((id, idx) => [id, idx]));
	return sorted.sort((a, b) => {
		const rankA = recentRank.get(a.id);
		const rankB = recentRank.get(b.id);
		if (rankA !== undefined && rankB !== undefined) return rankA - rankB;
		if (rankA !== undefined) return -1;
		if (rankB !== undefined) return 1;
		return 0;
	});
};

export const TagPickerModal = ({
	ref,
	selectedTags,
	availableTags,
	onTagChange,
	onModalClose,
	hint,
}: TagModalProps) => {
	const [newTagName, setNewTagName] = useState("");
	const [tagSearchQuery, setTagSearchQuery] = useState("");
	const [tagCreationError, setTagCreationError] = useState("");
	const [isCreating, setIsCreating] = useState(false);
	const [recentTagIds, setRecentTagIds] = useState<number[]>([]);
	const titleId = useId();
	const router = useRouter();

	const normalizedQuery = tagSearchQuery.trim().toLowerCase();
	const selectedIds = new Set(selectedTags.map((tag) => tag.id));
	const filteredSelectedTags = sortTags(selectedTags).filter(
		matchesTag(normalizedQuery),
	);
	const filteredRemainingTags = sortRecentFirst(
		availableTags.filter((tag) => !selectedIds.has(tag.id)),
		recentTagIds,
	).filter(matchesTag(normalizedQuery));
	const hasResults =
		filteredSelectedTags.length > 0 || filteredRemainingTags.length > 0;

	const handleCreateTagSubmit = async (e: FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		const description = newTagName.trim();
		if (!description || isCreating) return;
		setIsCreating(true);
		setTagCreationError("");
		try {
			const res = await backendRouteClient.api.tag.$post({
				json: { tags: [{ description }] },
			});
			if (!res.ok) {
				setTagCreationError(res.statusText || "Could not create tag.");
				return;
			}
			const { created } = await res.json();
			if (!created.length) {
				setTagCreationError(`"${description}" already exists.`);
				return;
			}
			const createdTag = created[0];
			onTagChange([
				...selectedTags,
				{ id: createdTag.id, description: createdTag.description },
			]);
			setNewTagName("");
			router.invalidate();
		} catch {
			setTagCreationError(
				"Could not create tag. Check your connection and try again.",
			);
		} finally {
			setIsCreating(false);
		}
	};

	const handleTagToggle =
		(tag: UiTag) => (e: ChangeEvent<HTMLInputElement>) => {
			setRecentTagIds((prev) =>
				[tag.id, ...prev.filter((id) => id !== tag.id)].slice(0, 5),
			);
			if (e.target.checked) {
				onTagChange([...selectedTags, tag]);
			} else {
				onTagChange(
					selectedTags.filter((existingTag) => tag.id !== existingTag.id),
				);
			}
		};

	const handleNewTagNameInput = (e: ChangeEvent<HTMLInputElement>) => {
		setNewTagName(e.target.value);
		setTagCreationError("");
	};

	const handleSearchInput = (e: ChangeEvent<HTMLInputElement>) => {
		setTagSearchQuery(e.target.value);
	};

	return (
		<dialog
			ref={ref}
			className="modal"
			aria-labelledby={titleId}
			onCancel={(e) => {
				e.preventDefault();
				onModalClose();
			}}
		>
			<div className="modal-box flex max-h-[85vh] max-w-xl flex-col gap-3 overflow-hidden">
				<h2 id={titleId} className="text-lg font-semibold">
					Tags
				</h2>
				{hint && <p className="text-sm text-base-content/70">{hint}</p>}
				<div className="flex flex-col gap-2 sm:flex-row sm:items-start">
					<form
						className="flex min-w-0 flex-1 flex-col gap-1"
						onSubmit={handleCreateTagSubmit}
					>
						<div className="join w-full">
							<input
								type="text"
								className="input input-sm join-item w-full"
								placeholder="New tag name"
								aria-label="New tag name"
								maxLength={60}
								value={newTagName}
								onChange={handleNewTagNameInput}
							/>
							<button
								type="submit"
								className="btn btn-sm join-item"
								disabled={isCreating || !newTagName.trim()}
							>
								{isCreating ? "Adding..." : "Add tag"}
							</button>
						</div>
						{tagCreationError && (
							<p role="alert" className="text-sm text-error">
								{tagCreationError}
							</p>
						)}
					</form>
					<div className="join w-full sm:w-72">
						<input
							type="search"
							className="input input-sm join-item w-full"
							placeholder="Search tags"
							aria-label="Search tags"
							autoFocus
							value={tagSearchQuery}
							onChange={handleSearchInput}
						/>
						<button
							type="button"
							className="btn btn-sm join-item"
							disabled={!tagSearchQuery}
							onClick={() => setTagSearchQuery("")}
						>
							Clear all
						</button>
					</div>
				</div>
				<div className="min-h-0 flex-1 overflow-y-auto rounded-box border border-base-300">
					{hasResults ? (
						<>
							{filteredSelectedTags.length > 0 && (
								<section
									aria-labelledby={`${titleId}-selected`}
									className="sticky top-0 z-20 border-b border-base-300 bg-base-100 shadow-sm"
								>
									<h3
										id={`${titleId}-selected`}
										className="bg-base-200 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-base-content/70"
									>
										Selected ({selectedTags.length})
									</h3>
									<ul className="max-h-48 divide-y divide-base-200 overflow-y-auto">
										{filteredSelectedTags.map((tag) => (
											<li key={tag.id}>
												<label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-base-200">
													<input
														type="checkbox"
														className="checkbox checkbox-sm checkbox-success"
														checked
														onChange={handleTagToggle(tag)}
													/>
													<span className="min-w-0 flex-1 break-words">
														{tag.description}
													</span>
												</label>
											</li>
										))}
									</ul>
								</section>
							)}
							{filteredRemainingTags.length > 0 && (
								<section aria-labelledby={`${titleId}-available`}>
									<h3
										id={`${titleId}-available`}
										className="bg-base-200 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-base-content/70"
									>
										Available ({filteredRemainingTags.length})
									</h3>
									<ul className="divide-y divide-base-200">
										{filteredRemainingTags.map((tag) => (
											<li key={tag.id}>
												<label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-base-200">
													<input
														type="checkbox"
														className="checkbox checkbox-sm"
														checked={false}
														onChange={handleTagToggle(tag)}
													/>
													<span className="min-w-0 flex-1 break-words">
														{tag.description}
													</span>
												</label>
											</li>
										))}
									</ul>
								</section>
							)}
						</>
					) : (
						<div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-base-content/70">
							{normalizedQuery ? (
								<>
									<p>No tags match "{tagSearchQuery.trim()}".</p>
									<button
										type="button"
										className="btn btn-xs"
										onClick={() => setTagSearchQuery("")}
									>
										Clear all
									</button>
								</>
							) : (
								<p>No tags yet. Create one above.</p>
							)}
						</div>
					)}
				</div>
				<div className="modal-action mt-0">
					<ModalCloseFooterButton
						onModalClose={onModalClose}
						label="Done"
						variant="neutral"
					/>
				</div>
			</div>
		</dialog>
	);
};

export const TagPicker = ({
	onTagPickerClick,
	disabled = false,
	forTable = false,
}: TagPickerProps) => {
	return (
		<div className="flex items-center justify-center flex-wrap gap-2 max-w-[35vw]">
			<button
				type="button"
				className={`btn ${forTable ? "btn-xs" : "btn-sm"} btn-accent`}
				disabled={disabled}
				aria-label={forTable ? "Apply tags" : undefined}
				onClick={onTagPickerClick}
			>
				{!forTable && "Apply Tags"}
				<span
					aria-hidden="true"
					className="icon-[fluent--tag-48-regular]"
				></span>
			</button>
		</div>
	);
};
