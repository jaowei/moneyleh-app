import { createFileRoute } from "@tanstack/react-router";
import { type ChangeEventHandler, useState } from "react";
import { DismissableAlert } from "../../components/DismissableAlert.tsx";
import UploadViewer from "../../components/UploadViewer";
import { useAuth } from "../../context/auth";
import { fetchAllUsers } from "../../lib/auth-client";
import {
	type FileUploadRes,
	fetchCompanies,
	fetchTagData,
	uiRouteClient,
} from "../../lib/backend-clients";
import { toLocaleDateString } from "../../lib/date-utils";
import { ERROR_MESSAGES, getBackendErrorResponse } from "../../lib/error";

export const Route = createFileRoute("/_authenticated/inventory/upload")({
	component: RouteComponent,
	loader: async ({ context: { auth } }) => {
		const userId = auth.user?.id;

		if (!userId) throw new Error(ERROR_MESSAGES.NOT_AUTHORISED);

		const tagData = await fetchTagData();
		const companyData = await fetchCompanies();
		const { data, error } = await fetchAllUsers(userId);

		if (error) {
			throw error;
		}

		return {
			tagData,
			companyData,
			usersRes: data,
			crumb: "Upload",
		};
	},
});

function RouteComponent() {
	const { tagData, companyData, usersRes } = Route.useLoaderData();
	const { user } = useAuth();

	const [uploadInfo, setUploadInfo] = useState<FileUploadRes | undefined>();
	const [uploadError, setUploadError] = useState("");
	const [isUploading, setIsUploading] = useState(false);

	if (!user?.id) return <div>Please login</div>;

	const handleClearClick = () => {
		setUploadInfo(undefined);
		setUploadError("");
	};

	const handleFileStatementUploadInput: ChangeEventHandler<
		HTMLInputElement
	> = async (e) => {
		setUploadError("");
		const targetFile = e.target.files?.[0];
		const userId = user.id;

		if (!userId) throw new Error("No user id!");
		if (!targetFile) throw new Error("No file found!");

		// Clear previous statement and allow re-uploading the same file
		setUploadInfo(undefined);
		e.target.value = "";
		setIsUploading(true);

		try {
			const res = await uiRouteClient.fileUpload.$post({
				form: {
					userId,
					file: targetFile,
				},
			});
			if (res.ok) {
				const resData = await res.json();
				setUploadInfo(resData);
			} else {
				throw await getBackendErrorResponse(res);
			}
		} catch (error) {
			if (error instanceof Error) {
				setUploadError(`${error}`);
			} else {
				setUploadError(JSON.stringify(error));
			}
		} finally {
			setIsUploading(false);
		}
	};

	return (
		<div className="w-full max-w-5xl mx-auto">
			<div className="flex flex-col gap-4">
				{!uploadInfo ? (
					<div className="card card-border bg-base-100">
						<div className="card-body flex flex-col items-center text-center">
							<h1 className="card-title">Upload Statement</h1>
							<p className="text-sm text-base-content/60 max-w-md">
								Drag a PDF bank/broker statement here. We'll parse transactions,
								suggest tags, and let you review before saving.
							</p>
							<div className="mt-4 w-full max-w-xs">
								<input
									type="file"
									className="file-input file-input-bordered file-input-primary w-full"
									accept=".pdf"
									onChange={handleFileStatementUploadInput}
									disabled={isUploading}
								/>
							</div>
							{isUploading && (
								<div className="mt-2 flex items-center justify-center gap-2 text-sm text-base-content/70">
									<span className="loading loading-spinner loading-sm" />
									<span>Parsing...</span>
								</div>
							)}
							{uploadError && (
								<DismissableAlert
									message={uploadError}
									type="error"
									onDismiss={() => setUploadError("")}
								/>
							)}
						</div>
					</div>
				) : (
					<>
						<div className="card card-border bg-base-100">
							<div className="card-body">
								<div className="flex flex-wrap items-center gap-3 text-sm">
									<span className="badge badge-primary">
										{uploadInfo.statementType}
									</span>
									<span className="font-medium">
										{companyData.find((c) => c.id === uploadInfo.companyId)
											?.name ?? "Unknown"}
									</span>
									<span className="text-base-content/50">•</span>
									<time>
										{toLocaleDateString(uploadInfo.statementInfo.statementDate)}
									</time>
									<span className="text-base-content/50">•</span>
									<span>
										{uploadInfo.taggedTransactions.reduce(
											(sum, txns) => sum + txns.length,
											0,
										)}{" "}
										transactions
									</span>
									{uploadInfo.portfolio.some((h) => h.length > 0) && (
										<>
											<span className="text-base-content/50">•</span>
											<span>
												{uploadInfo.portfolio.reduce(
													(sum, h) => sum + h.length,
													0,
												)}{" "}
												holdings
											</span>
										</>
									)}
									<span className="ml-auto badge badge-outline">
										{
											uploadInfo.statementInfo.statementOwnerIds.filter(
												(id) => id === undefined,
											).length
										}{" "}
										unlinked
									</span>
								</div>
								<div className="card-actions justify-end mt-4">
									<button
										type="button"
										className="btn btn-ghost btn-sm"
										onClick={handleClearClick}
									>
										Start over
									</button>
								</div>
							</div>
						</div>
						<UploadViewer
							fileUploadRes={uploadInfo}
							usersRes={usersRes}
							userId={user.id}
							tagData={tagData}
							companies={companyData}
						/>
					</>
				)}
			</div>
		</div>
	);
}
