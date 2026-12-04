export const alreadyExistsResponse = new Response("Already Exists", {
	status: 409,
});

export const ParsingErrors = {
	statementDate: new Error("Format error: Unable to parse statement date"),
	dueDate: new Error("Format error: Unable to parse due date"),
	page: new Error("Unknown format: Page not found"),
	transactionDate: new Error("Format error: Unable to parse transaction date"),
	cardDetails: new Error(
		"Format error: Unable to detect card names and numbers",
	),
	creditLimit: new Error("Format error: Unable to get credit limit"),
	transactionAmt: new Error("Format error: Unable to parse transaction amount"),
	points: new Error("Format error: Unable to parse points"),
	accountTransactions: new Error("Unable to parse account transactions"),
	portfolio: new Error("Format error: Unable to parse portfolio items"),
	reconciliation: (detail: string) =>
		new Error(`Format error: Statement movements do not reconcile (${detail})`),
};
