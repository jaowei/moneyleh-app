import { ParsingErrors } from "../../../errors";
import { extendedDayjs, parseDateString } from "../../dayjs";
import type {
	CardStatementData,
	MuPdfStructuredTextBlock,
	PdfFormat,
	PdfFormatExtractor,
	StatementData,
} from "../pdf.type";
import { pageHasText, parseTxnDate } from "../pdf.utils";
import { buildStatementBalance, parseBalanceAmount } from "../statementBalance";

type ProcessedPdfBlockCiti = MuPdfStructuredTextBlock & { text: string };

// for statement/due dates in summary, header
const parseCitiStatementDate = (dateToParse: string) => {
	return parseDateString(dateToParse, "MMMM DD, YYYY");
};

const getDateFromSummary = (
	processed: ProcessedPdfBlockCiti[],
	searchText: "Statement Date" | "Payment Due Date",
) => {
	const dateBlock = processed.find(
		(block) => block.text.includes(searchText) && block.text.length < 35,
	);

	const dateToParse = dateBlock?.text.replace(searchText, "").trim();
	if (!dateToParse) {
		if (searchText === "Statement Date") {
			throw ParsingErrors.statementDate;
		}
		throw ParsingErrors.dueDate;
	}
	const parsedDate = parseCitiStatementDate(dateToParse);
	if (!parsedDate) {
		if (searchText === "Statement Date") {
			throw ParsingErrors.statementDate;
		}
		throw ParsingErrors.dueDate;
	}
	return parsedDate;
};

const getCreditLimit = (processed: ProcessedPdfBlockCiti[]) => {
	const searchText = "Credit Limit";
	const creditLimitBlock = processed.find((block) =>
		block.text.includes(searchText),
	);
	const limitToParse = creditLimitBlock?.text.replace(searchText, "").trim();
	if (!limitToParse) {
		throw ParsingErrors.creditLimit;
	}
	try {
		return Number(limitToParse.replace("$", "").replace(",", ""));
	} catch {
		throw ParsingErrors.creditLimit;
	}
};

const getCardDetails = (processed: ProcessedPdfBlockCiti[]) => {
	const headerEndIdx = processed.findIndex((block) =>
		block.text.includes("TOTAL POINTSAVAILABLE"),
	);
	const tableEndIdx = processed.findIndex((block) =>
		block.text.includes("PAYMENT SLIP"),
	);
	if (headerEndIdx < 0 || tableEndIdx < 0) {
		throw ParsingErrors.cardDetails;
	}
	const cardDetails: CardStatementData["cards"] = {};
	const cardPointsDetails: CardStatementData["points"] = {};
	processed.slice(headerEndIdx + 1, tableEndIdx).forEach((block) => {
		const matches = block.text.match(
			/([a-zA-Z\s]*)([\d,]*.\d{2})[\d.]*[a-zA-Z\s]*([\d,]*)/,
		);
		if (!matches?.[1] || !matches[2] || !matches[3]) {
			throw ParsingErrors.cardDetails;
		}
		try {
			const cardName = matches[1];
			const cardTotalDue = Number(matches[2].replace("$", "").replace(",", ""));
			const cardPoints = parseInt(matches[3].replace(",", ""), 10);
			cardDetails[cardName] = {
				transactions: [],
				total: cardTotalDue,
				cardNumber: "",
				balance: buildStatementBalance({
					currency: "SGD",
					openingBalance: null,
					closingBalance: null,
					transactions: [],
				}),
			};
			cardPointsDetails[cardName] = {
				startBalance: 0,
				earned: 0,
				redeemed: 0,
				expiring: 0,
				endBalance: cardPoints,
			};
		} catch {
			throw ParsingErrors.cardDetails;
		}
	});

	const paymentTableStartIdx = processed.findIndex((block) =>
		block.text.includes("CREDIT CARD TYPE"),
	);
	const paymentTableText = processed
		.slice(paymentTableStartIdx)
		.map((b) => b.text);
	Object.keys(cardDetails).forEach((cardName) => {
		const details = paymentTableText.find((t) =>
			t.replaceAll(" ", "").includes(cardName.replaceAll(" ", "")),
		);
		const cardNumber = details?.match(/\d{16}/);
		if (cardNumber && cardDetails[cardName]) {
			cardDetails[cardName].cardNumber = cardNumber[0];
		}
	});
	return { cardDetails, cardPointsDetails };
};

const walkLines = (block: ProcessedPdfBlockCiti, xCoordThreshold = 35) => {
	const results = [];
	let prevX = block.bbox.x; // start of the block, should match first line x coord
	let accm = "";
	for (const [idx, line] of block.lines.entries()) {
		const currDiff = line.x - prevX;
		// a large jump in either direction starts a new column, e.g. the card
		// number wrapped after the amount on some rows
		if (Math.abs(currDiff) > xCoordThreshold) {
			results.push(accm);
			accm = line.text;
		} else if (idx === block.lines.length - 1) {
			results.push(accm + line.text);
		} else {
			accm += line.text;
		}
		prevX = line.x;
	}
	return results;
};

const getOpeningBalance = (
	blocks: ProcessedPdfBlockCiti[],
	startIdx: number,
	endIdx: number,
) => {
	for (let i = startIdx + 1; i < endIdx; i++) {
		const compact = blocks[i]?.text.replace(/\s+/g, "") ?? "";
		const match = compact.match(/BALANCEPREVIOUSSTATEMENT(-?[\d,]+\.\d{2})/i);
		if (match?.[1]) {
			return parseBalanceAmount(match[1]);
		}
	}
	return undefined;
};

const processCardTransactions = (
	blocks: ProcessedPdfBlockCiti[],
	cardDetails: CardStatementData["cards"],
	statementDate: string,
	userId: string,
	defaultOpening?: number,
) => {
	const currency = "SGD";
	const openings: Record<string, number | undefined> = {};

	const splitBlockToTxn = (block: ProcessedPdfBlockCiti) => {
		const txn = walkLines(block);

		try {
			// the amount is not always the last line, some rows append the card number
			const amountIdx = txn.findLastIndex((t) =>
				/^\(?[\d,]+\.\d{2}\)?$/.test(t.trim()),
			);
			const desc =
				txn.slice(1, amountIdx < 0 ? txn.length - 1 : amountIdx).join(" ") ||
				"";
			let amount = 0;
			const amountItem = amountIdx < 0 ? undefined : txn[amountIdx];
			if (amountItem) {
				const sign = amountItem.includes("(") ? 1 : -1;
				const cleanStr = amountItem
					.replace(",", "")
					.replace("(", "")
					.replace(")", "");
				amount = Number(cleanStr) * sign;
			}
			return {
				desc,
				amount,
			};
		} catch {
			throw ParsingErrors.transactionAmt;
		}
	};

	Object.keys(cardDetails).forEach((cardName) => {
		const startIdx = blocks.findIndex((block) =>
			block.text.includes(`TRANSACTIONS FOR ${cardName}`),
		);
		if (startIdx < 0) return;
		const endIdx = blocks.findIndex(
			(block, idx) => block.text.includes("GRAND TOTAL") && idx > startIdx,
		);
		if (endIdx < 0) return;
		openings[cardName] = getOpeningBalance(blocks, startIdx, endIdx);
		const txns = blocks.slice(startIdx + 1, endIdx).reduce(
			(prev, block) => {
				const txnDate = parseTxnDate(block.text.slice(0, 6), statementDate);
				if (!txnDate) return prev;
				const { desc, amount } = splitBlockToTxn(block);
				prev.push({
					transactionDate: txnDate,
					description: desc,
					currency,
					amount,
					userId,
				});
				return prev;
			},
			[] as CardStatementData["cards"][0]["transactions"],
		);

		if (cardDetails[cardName]) {
			cardDetails[cardName].transactions = txns;
		}
	});
	for (const [cardName, card] of Object.entries(cardDetails)) {
		card.balance = buildStatementBalance({
			currency,
			openingBalance: openings[cardName] ?? defaultOpening ?? null,
			closingBalance: card.total,
			transactions: card.transactions,
		});
	}
};

const processCardPoints = (
	blocks: ProcessedPdfBlockCiti[],
	pointsDetails: CardStatementData["points"],
) => {
	const pointsStartIdx = blocks.findIndex((block) =>
		block.text.includes("YOUR CITI THANKYOU POINTS"),
	);
	const pointsEndIdx = blocks.findIndex(
		(block, idx) =>
			block.text.includes("TOTALAVAILABLE") && idx > pointsStartIdx,
	);
	const pointsBlock = blocks.at(pointsEndIdx + 1);
	if (!pointsBlock) throw ParsingErrors.points;
	// const points = walkLines(pointsBlock)
	// TODO: figure out how to match points to card
	pointsDetails;
};
const consolidateBlockLines = (
	block: MuPdfStructuredTextBlock,
): ProcessedPdfBlockCiti => {
	const text = block.lines
		.map((line) => line.text)
		.join("")
		.trim();
	return {
		...block,
		text,
	};
};

const extractDataCard: PdfFormatExtractor = (dataToExtract, userId) => {
	const extractedData: StatementData = {
		type: "card",
		dueDate: "",
		statementDate: "",
		creditLimit: 0,
		cards: {},
		points: {},
	};
	const firstPage = dataToExtract.at(0);
	if (!firstPage) {
		throw ParsingErrors.page;
	}
	const processed = firstPage.blocks.map(consolidateBlockLines);

	extractedData.statementDate = getDateFromSummary(processed, "Statement Date");
	extractedData.creditLimit = getCreditLimit(processed);
	extractedData.dueDate = getDateFromSummary(processed, "Payment Due Date");
	const { cardDetails, cardPointsDetails } = getCardDetails(processed);
	extractedData.cards = cardDetails;
	extractedData.points = cardPointsDetails;

	const remainingPages = dataToExtract
		.slice(1)
		.flatMap((data) => data.blocks.map(consolidateBlockLines));
	processCardTransactions(
		remainingPages,
		cardDetails,
		extractedData.statementDate,
		userId,
	);
	processCardPoints(remainingPages, cardPointsDetails);

	return extractedData;
};

const getNoHeaderBalances = (processed: ProcessedPdfBlockCiti[]) => {
	const currentBalanceIdx = processed.findIndex((block) =>
		block.text.replace(/\s+/g, "").toUpperCase().startsWith("CURRENTBALANCE"),
	);
	if (currentBalanceIdx < 0) return {};
	for (let i = currentBalanceIdx + 1; i < processed.length; i++) {
		const compact = processed[i]?.text.replace(/\s+/g, "") ?? "";
		const amounts = compact.match(/[\d,]+\.\d{2}/g);
		if (amounts && amounts.length >= 2) {
			return {
				openingBalance: Number(amounts[0]?.replaceAll(",", "")),
				closingBalance: Number(amounts.at(-1)?.replaceAll(",", "")),
			};
		}
	}
	return {};
};

const getCardDetailsNoHeader = (processed: ProcessedPdfBlockCiti[]) => {
	const header = processed[3];
	if (!header?.text.includes("Payment Due Date"))
		throw ParsingErrors.cardDetails;

	const matched = header.text.match(
		/([\w\s]*) (\d{4} \d{4} \d{4} \d{4})Payment Due Date: (.*)/,
	);
	const cardDetails: CardStatementData["cards"] = {};
	let dueDate = "";
	let statementDate = "";
	const { openingBalance, closingBalance } = getNoHeaderBalances(processed);
	if (matched?.[1] && matched?.[2]) {
		cardDetails[matched[1]] = {
			transactions: [],
			total: closingBalance ?? 0,
			cardNumber: matched[2],
			balance: buildStatementBalance({
				currency: "SGD",
				openingBalance: null,
				closingBalance: null,
				transactions: [],
			}),
		};
	} else {
		throw ParsingErrors.cardDetails;
	}
	const dueDateText = matched?.[3]?.trim();
	// Citi prints "---" when nothing is due, so there is no date to derive from
	if (dueDateText && dueDateText !== "---") {
		const date = parseCitiStatementDate(dueDateText);
		if (date) {
			dueDate = date;
			statementDate = extendedDayjs(date).subtract(25, "d").utc().toISOString();
		} else {
			throw ParsingErrors.dueDate;
		}
	}
	return { cardDetails, dueDate, statementDate, openingBalance };
};

// the statement has no year, so assume the latest past occurrence of each date
const getLatestTransactionDate = (processed: ProcessedPdfBlockCiti[]) => {
	const now = extendedDayjs().utc();
	let latest: ReturnType<typeof extendedDayjs> | undefined;
	for (const block of processed) {
		if (!/^\d{1,2} [A-Z]{3}/.test(block.text)) continue;
		const parsed = parseTxnDate(block.text.slice(0, 6), now.toISOString());
		if (!parsed) continue;
		let date = extendedDayjs(parsed).utc();
		if (date.isAfter(now)) {
			date = date.subtract(1, "year");
		}
		if (!latest || date.isAfter(latest)) {
			latest = date;
		}
	}
	return latest?.toISOString();
};

const extractDataCardNoHeader: PdfFormatExtractor = (dataToExtract, userId) => {
	const extractedData: StatementData = {
		type: "card",
		dueDate: "",
		statementDate: "",
		creditLimit: 0,
		cards: {},
		points: {},
	};
	const firstPage = dataToExtract.at(0);
	if (!firstPage) {
		throw ParsingErrors.page;
	}
	const processed = dataToExtract.flatMap((data) =>
		data.blocks.map(consolidateBlockLines),
	);

	const {
		cardDetails,
		dueDate,
		statementDate,
		openingBalance: summaryOpening,
	} = getCardDetailsNoHeader(processed);
	extractedData.cards = cardDetails;
	extractedData.dueDate = dueDate;
	extractedData.statementDate = statementDate;

	// no due date (e.g. zero balance): use the latest transaction date instead
	if (!dueDate) {
		const latestTxnDate = getLatestTransactionDate(processed);
		if (!latestTxnDate) {
			throw ParsingErrors.dueDate;
		}
		extractedData.statementDate = latestTxnDate;
	}

	processCardTransactions(
		processed,
		cardDetails,
		extractedData.dueDate || extractedData.statementDate,
		userId,
		summaryOpening,
	);

	return extractedData;
};

export const citiCard: PdfFormat = {
	searchString: "YOUR CITIBANK CARDS",
	extractData: extractDataCard,
};
export const citiCardNoHeader: PdfFormat = {
	searchString: "",
	searchFn: (page) => {
		const hasCompanyName = pageHasText(page, "CITI");
		const hasCardSummary = pageHasText(page, "Payments & Credits");
		return hasCardSummary && hasCompanyName;
	},
	extractData: extractDataCardNoHeader,
};
