import type { UiTag } from "./TagPicker";

interface TagTableViewerProps {
	selectedTags: UiTag[];
	canEdit: boolean;
	onTagChange: (selectedTags: UiTag[]) => void;
	onAddTagClick?: () => void;
}

export const TagTableViewer = ({
	selectedTags,
	canEdit,
	onTagChange,
	onAddTagClick,
}: TagTableViewerProps) => {
	const handleTagRemoval = (tag: UiTag) => {
		return () => {
			onTagChange(
				selectedTags.filter((existingTag) => tag.id !== existingTag.id),
			);
		};
	};
	const hasTags = selectedTags.length > 0;
	return (
		<div className="flex flex-row flex-wrap items-center gap-1">
			{selectedTags.map((t) =>
				canEdit ? (
					<button
						key={t.id}
						type="button"
						className="btn btn-soft btn-sm max-w-44 gap-1 font-normal"
						aria-label={`Remove ${t.description}`}
						title={`Remove ${t.description}`}
						onClick={handleTagRemoval(t)}
					>
						<span className="truncate">{t.description}</span>
						<span
							aria-hidden="true"
							className="icon-[iwwa--delete] opacity-70"
						/>
					</button>
				) : (
					<span
						key={t.id}
						className="badge badge-soft badge-sm max-w-48 whitespace-normal text-left leading-tight"
						title={t.description}
					>
						{t.description}
					</span>
				),
			)}
			{canEdit && onAddTagClick && (
				<button
					type="button"
					className="btn btn-ghost btn-outline border-dashed btn-sm px-2 text-base-content/70 hover:text-base-content transition-colors"
					onClick={onAddTagClick}
					title={hasTags ? "Add more tags" : "Add tag"}
					aria-label={hasTags ? "Add more tags" : "Add tag"}
				>
					<span
						aria-hidden="true"
						className="icon-[fluent--tag-20-regular] text-xs"
					></span>
					{hasTags ? (
						<span aria-hidden="true" className="text-xs ml-0.5">
							+
						</span>
					) : (
						<span className="text-xs font-normal ml-1">Add tag</span>
					)}
				</button>
			)}
		</div>
	);
};
