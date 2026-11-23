import { createFileRoute } from "@tanstack/react-router";
import { type ChangeEventHandler, useState } from "react";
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

	if (!user?.id) return <div>Please login</div>;

	const handleClearClick = () => {
		setUploadInfo(undefined);
	};

	const handleFileStatementUploadInput: ChangeEventHandler<
		HTMLInputElement
	> = async (e) => {
		setUploadError("");
		const files = e.target.files;
		const userId = user.id;
		const targetFile = files?.[0];

		if (!userId) throw new Error("No user id!");
		if (!targetFile) throw new Error("No file found!");

		try {
			const res = await uiRouteClient.fileUpload.$post({
				form: {
					userId,
					file: files[0],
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
		}
	};

	return (
		<div className="flex flex-col items-center gap-4 w-full">
			<fieldset className="fieldset">
				<legend className="fieldset-legend">Upload a statement</legend>
				<div className="flex flex-row items-center gap-2">
					<input
						type="file"
						className="file-input file-input-sm"
						accept=".csv, .pdf, .xls, .xlsx"
						onChange={handleFileStatementUploadInput}
					/>
					<button
						type="button"
						className="btn btn-sm"
						onClick={handleClearClick}
						disabled={!uploadInfo}
					>
						Clear data
					</button>
				</div>
				<p className="label">Upload your monthly bank/account statements</p>
				{uploadError && <div className="alert alert-error">{uploadError}</div>}
			</fieldset>
			{uploadInfo && uploadInfo.taggedTransactions?.length > 0 && (
				<div className="p-3 w-full">
					<h2 className="text-xl xl:text-2xl font-bold mb-2 tabular-nums">
						Statement Date:{" "}
						{toLocaleDateString(uploadInfo.statementInfo.statementDate)}
					</h2>
					<UploadViewer
						fileUploadRes={uploadInfo}
						usersRes={usersRes}
						userId={user.id}
						tagData={tagData}
						companies={companyData}
					/>
				</div>
			)}
		</div>
	);
}
