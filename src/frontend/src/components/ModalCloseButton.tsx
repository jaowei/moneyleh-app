interface ModalCloseButtonProps {
	onModalClose: () => void;
}

interface ModalCloseFooterButtonProps extends ModalCloseButtonProps {
	label?: string;
	variant?: "error" | "neutral";
}

export const ModalCloseTopRightButton = ({
	onModalClose,
}: ModalCloseButtonProps) => (
	<form method="dialog">
		<button
			type="button"
			className="btn btn-sm btn-circle btn-ghost absolute right-2 top-2"
			onClick={onModalClose}
		>
			✕
		</button>
	</form>
);

export const ModalCloseFooterButton = ({
	onModalClose,
	label = "Close",
	variant = "error",
}: ModalCloseFooterButtonProps) => (
	<form method="dialog">
		<button
			type="button"
			className={`btn ${variant === "error" ? "btn-error" : "btn-neutral"}`}
			onClick={onModalClose}
		>
			{label}
		</button>
	</form>
);
