export const ERROR_MESSAGES = {
	GENERIC: "Something goofed! Please contact developer",
	NOT_AUTHORISED: "You are not authorised, please login again",
};

export const getBackendErrorResponse = async (res: {
	text: () => Promise<string>;
}) => {
	return new Error(`Backend returned an error: ${await res.text()}`);
};
