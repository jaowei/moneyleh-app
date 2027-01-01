import { useRouter } from "@tanstack/react-router";
import { type ChangeEvent, useState } from "react";
import { backendRouteClient } from "../lib/backend-clients.ts";
import { DismissableAlert } from "./DismissableAlert.tsx";

export const BackfillStatementBalance = ({
	statementId,
	hasBalance,
}: {
	statementId: number;
	hasBalance: boolean;
}) => {
	const router = useRouter();
	const [isUploading, setIsUploading] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		setError("");
		setSuccess("");
		setIsUploading(true);
		try {
			const res = await backendRouteClient.api.admin.statement[
				":statementId"
			].recheck.$post({
				param: { statementId: `${statementId}` },
				form: { file },
			});
			if (!res.ok) {
				setError(await res.text());
				return;
			}
			const body = await res.json();
			setSuccess(
				body.data.balance.status === "balanced"
					? "Balance check saved: balanced."
					: "Balance check saved.",
			);
			router.invalidate();
		} catch (err) {
			setError(err instanceof Error ? err.message : JSON.stringify(err));
		} finally {
			setIsUploading(false);
		}
	};

	return (
		<div className="flex flex-wrap items-center gap-2">
			<label className="btn btn-outline btn-sm cursor-pointer">
				{isUploading
					? "Checking PDF..."
					: hasBalance
						? "Re-check balance from PDF"
						: "Backfill balance from PDF"}
				<input
					type="file"
					accept=".pdf,application/pdf"
					className="hidden"
					onChange={handleFileChange}
					disabled={isUploading}
				/>
			</label>
			{error && (
				<DismissableAlert
					message={error}
					type="error"
					onDismiss={() => setError("")}
				/>
			)}
			{success && (
				<DismissableAlert
					message={success}
					type="success"
					onDismiss={() => setSuccess("")}
				/>
			)}
		</div>
	);
};
