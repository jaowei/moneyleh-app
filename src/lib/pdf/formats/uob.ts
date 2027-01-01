import type { TransactionsInsertSchema } from "../../../db/schema";
import { ParsingErrors } from "../../../errors";
import { parseDateString } from "../../dayjs";
import { appLogger } from "../../logger";
import type {
	AccountStatementData,
	CardStatementData,
	MuPdfStructuredLine,
	MuPdfStructuredTextBlock,
	MuPdfStructuredTextPage,
	PdfFormat,
	PdfFormatExtractor,
} from "../pdf.type";
import { pageHasText, parseTxnDate } from "../pdf.utils";
import { buildStatementBalance, parseBalanceAmount } from "../statementBalance";

const extractDataCard: PdfFormatExtractor = (dataToExtract, userId) => {
	const parseCreditLimitAmount = (amount: string) => {
		const cleaned = amount.trim().replaceAll(",", "").slice(4);
		try {
			return Number(cleaned);
		} catch {
			return undefined;
		}
	};

	const parseTxnAmountBlock = (amountBlock: MuPdfStructuredTextBlock) => {
		try {
			if (!amountBlock.lines[0]) return;
			const cleanAmt = amountBlock.lines[0].text.replaceAll(",", "").trim();
			if (amountBlock?.lines?.[1]?.text.includes("CR")) {
				return Number(cleanAmt);
			} else {
				return -1 * Number(cleanAmt);
			}
		} catch {
			return undefined;
		}
	};

	const parseTxnAmountLines = (amountLines: MuPdfStructuredLine[]) => {
		try {
			let sign = -1;
			if (amountLines.at(-1)?.text.includes("CR")) {
				sign = 1;
			}
			if (amountLines[0]) {
				return sign * Number(amountLines[0].text.replaceAll(",", "").trim());
			}
		} catch {
			return undefined;
		}
	};

	const getParsableUOBDate = (dateString: string) => {
		// format is 12  DEC  2025, note there are 2 spaces and month is all caps
		return dateString.replace(
			/[A-Z]{3}/,
			(match) => match.at(0) + match.slice(1).toLowerCase(),
		);
	};

	const getStatementDate = (blocks: MuPdfStructuredTextBlock[]) => {
		const dateBlock = blocks.find((block) =>
			block.lines.find((line) => line.text.includes("Statement Date")),
		);
		if (!dateBlock?.lines[1]) {
			throw ParsingErrors.statementDate;
		}
		const parsableDate = getParsableUOBDate(dateBlock.lines[1].text);
		const parsedDate = parseDateString(parsableDate, "DD  MMM  YYYY");
		if (parsedDate) {
			return parsedDate;
		} else {
			throw ParsingErrors.statementDate;
		}
	};
	const getTotalCreditLimit = (blocks: MuPdfStructuredTextBlock[]) => {
		const creditLimitBlock = blocks.find((block) =>
			block.lines.find((line) => line.text.includes("Total Credit Limit")),
		);
		if (!creditLimitBlock?.lines[1]) {
			throw ParsingErrors.creditLimit;
		}
		const parsedLimt = parseCreditLimitAmount(creditLimitBlock.lines[1].text);
		if (parsedLimt) {
			return parsedLimt;
		} else {
			throw ParsingErrors.creditLimit;
		}
	};
	const getDueDate = (blocks: MuPdfStructuredTextBlock[]) => {
		const dateBlock = blocks.find((block) =>
			block.lines.find((line) => line.text.includes("Due Date")),
		);
		if (!dateBlock?.lines[1]) {
			throw ParsingErrors.dueDate;
		}
		const parsableDate = getParsableUOBDate(dateBlock.lines[1].text);
		const parsedDate = parseDateString(parsableDate, "DD  MMM  YYYY");
		if (parsedDate) {
			return parsedDate;
		} else {
			throw ParsingErrors.dueDate;
		}
	};

	const extractedData: CardStatementData = {
		type: "card",
		statementDate: "",
		cards: {},
		dueDate: "",
		creditLimit: 0,
		points: {},
	};
	let currentCard: string | undefined;
	let currency = "SGD";
	const cardCurrencies: Record<string, string> = {};
	const openingBalances: Record<string, number | undefined> = {};

	const firstPageBlocks = dataToExtract[0]?.blocks;
	if (!firstPageBlocks) {
		throw ParsingErrors.page;
	}
	extractedData.statementDate = getStatementDate(firstPageBlocks);
	extractedData.creditLimit = getTotalCreditLimit(firstPageBlocks);
	extractedData.dueDate = getDueDate(firstPageBlocks);

	dataToExtract.forEach((page) => {
		page.blocks.forEach((block, blockIdx) => {
			const firstLine = block.lines[0];
			if (!firstLine) return;

			const startOfTxnBlock =
				block.lines.length === 2 && firstLine.text === "Post";
			if (startOfTxnBlock) {
				const cardNumBlock = page.blocks.at(blockIdx - 1);
				const cardNameBlock = page.blocks.at(blockIdx - 2);
				const currencyBlock = page.blocks.at(blockIdx + 3);
				if (currencyBlock && currencyBlock.lines[0]?.text) {
					currency = currencyBlock.lines[0].text;
				}
				if (cardNameBlock) {
					const cardName = cardNameBlock.lines[0]?.text;
					if (cardName && !extractedData.cards[cardName]?.cardNumber) {
						extractedData.cards[cardName] = {
							transactions: [],
							total: 0,
							cardNumber: "",
							balance: buildStatementBalance({
								currency,
								openingBalance: null,
								closingBalance: null,
								transactions: [],
							}),
						};
						cardCurrencies[cardName] = currency;
						if (cardNumBlock) {
							const cardNum = cardNumBlock.lines[0]?.text;
							if (cardNum) {
								extractedData.cards[cardName].cardNumber = cardNum;
							}
						}
						currentCard = cardName;
					}
				}
				// skip to next block, list of txns
				return;
			}

			if (currentCard) {
				if (firstLine.text.toUpperCase().startsWith("PREVIOUS BALANCE")) {
					const opening = parseBalanceAmount(block.lines.at(-1)?.text);
					if (opening !== undefined) {
						openingBalances[currentCard] = opening;
					}
					return;
				}
				if (firstLine.text === "SUB TOTAL") {
					currentCard = undefined;
					return;
				}
				const postDate = parseTxnDate(
					firstLine.text,
					extractedData.statementDate,
				);
				if (!postDate) return;

				const secondLine = block.lines[1];
				if (!secondLine) return;

				const transactionDate = parseTxnDate(
					secondLine.text,
					extractedData.statementDate,
				);
				const blockHasNoAmount = block.lines.find((l) =>
					l.text.includes("Ref"),
				);

				let amount = 0;
				let description = "";
				if (blockHasNoAmount) {
					const amountBlock = page.blocks.at(blockIdx + 1);
					if (!amountBlock) return;
					amount = parseTxnAmountBlock(amountBlock) || 0;
					description = block.lines
						.slice(2)
						.map((l) => l.text)
						.join(" ");
				} else {
					description = block.lines[2]?.text || "";
					const amountLines = block.lines.slice(3);
					if (!amountLines) return;
					amount = parseTxnAmountLines(amountLines) || 0;
				}

				const cardData = extractedData.cards[currentCard];

				if (transactionDate && cardData) {
					if (amount < 0) {
						cardData.total += amount;
					}
					cardData.transactions.push({
						transactionDate,
						description,
						currency,
						userId,
						amount,
					});
				}
			}
		});
	});

	const allBlocks = dataToExtract.flatMap((page) => page.blocks);
	for (const [cardName, card] of Object.entries(extractedData.cards)) {
		const closingBlock = allBlocks.find((block) => {
			const firstLine = block.lines[0]?.text.toUpperCase() ?? "";
			return (
				firstLine.startsWith("TOTAL BALANCE FOR ") &&
				firstLine.includes(cardName.toUpperCase())
			);
		});
		const closing = parseBalanceAmount(closingBlock?.lines.at(-1)?.text);
		card.balance = buildStatementBalance({
			currency: cardCurrencies[cardName] ?? currency,
			openingBalance: openingBalances[cardName] ?? null,
			closingBalance: closing ?? null,
			transactions: card.transactions,
		});
	}
	return extractedData;
};

const extractDataAccount: PdfFormatExtractor = (dataToExtract, userId) => {
	const extractedData: AccountStatementData = {
		type: "account",
		accounts: {},
		statementDate: "",
	};
	let currency = "SGD";

	const getAccountDetails = (firstPage: MuPdfStructuredTextPage) => {
		const depositHeaderIdx = firstPage.blocks.findIndex(
			(block) =>
				block.lines.length === 1 && block.lines[0]?.text === "Deposits",
		);
		if (depositHeaderIdx > 0) {
			const accountNameBlock = firstPage.blocks.at(depositHeaderIdx + 2);
			return {
				accountName: accountNameBlock?.lines.at(1)?.text,
				accountNumber: accountNameBlock?.lines.at(-1)?.text,
			};
		}
	};

	const getStatementDate = (firstPage: MuPdfStructuredTextPage) => {
		const periodBlock = firstPage.blocks.find((block) =>
			block.lines.find((line) => line.text.includes("Statement of Account")),
		);
		const periodLine = periodBlock?.lines.at(-1);
		if (!periodLine) return;
		const endPeriod = periodLine.text.slice(-11);
		return parseDateString(endPeriod, "DD MMM YYYY");
	};

	const getCurrencyFromBlock = (block?: MuPdfStructuredTextBlock) => {
		return block?.lines[0]?.text.trim().toUpperCase();
	};

	const getTransactionFromBlock = (
		block?: MuPdfStructuredTextBlock,
		nextBlock?: MuPdfStructuredTextBlock,
	): TransactionsInsertSchema | undefined => {
		if (!block) return;
		const firstLine = block.lines[0];
		if (!firstLine) return;

		const firstLineIsDate = !!parseDateString(firstLine.text, "DD MMM");
		if (!firstLineIsDate) return;

		const splitOver2Blocks =
			firstLineIsDate && block.lines.at(-1)?.text !== "  ";

		const parseAmountLine = (line?: MuPdfStructuredLine) => {
			if (!line) {
				appLogger("WARN: There is no amount line");
				return 0;
			}
			const isWithdrawal = line.x < 430;
			const sign = isWithdrawal ? -1 : 1;

			try {
				const cleanStr = line.text.trim().replaceAll(",", "");
				return Number(cleanStr) * sign;
			} catch (error) {
				appLogger(`Error parsing amount`);
				return 0;
			}
		};

		const transactionDate = parseTxnDate(
			firstLine.text,
			extractedData.statementDate,
		);
		if (!transactionDate) return;
		let description: string;
		let amount: number;
		if (!splitOver2Blocks) {
			description =
				block.lines
					.slice(1, block.lines.length - 3)
					.map((l) => l.text)
					.join(" ") || "";
			amount = parseAmountLine(block.lines.at(-3));
		} else {
			description = block.lines
				.slice(1)
				.map((l) => l.text)
				.join(" ");
			if (!nextBlock) {
				appLogger("No next block, skipping txn parsing...");
				return;
			}
			const amountLine = nextBlock.lines[0];
			amount = parseAmountLine(amountLine);
		}
		return {
			transactionDate,
			description,
			currency,
			userId,
			amount,
		};
	};

	const firstPage = dataToExtract[0];
	const remainingBlocks = dataToExtract.slice(1).flatMap((p) => p.blocks);
	if (!firstPage) {
		appLogger("WARN: No first page!");
	} else {
		const accountDetails = getAccountDetails(firstPage);
		if (accountDetails?.accountName && accountDetails?.accountNumber) {
			extractedData.accounts[accountDetails.accountName] = {
				transactions: [],
				accountNumber: accountDetails.accountNumber,
				balance: buildStatementBalance({
					currency: "SGD",
					openingBalance: null,
					closingBalance: null,
					transactions: [],
				}),
			};
		}
		const statementDate = getStatementDate(firstPage);
		if (!statementDate) {
			appLogger("WARN: Statement date not found");
		} else {
			extractedData.statementDate = statementDate;
		}
	}

	Object.keys(extractedData.accounts).forEach((accountName) => {
		const accountHeaderIdx = remainingBlocks.findIndex((block) =>
			block.lines.find((l) => l.text.includes(accountName)),
		);

		const currencyIdx = accountHeaderIdx + 2;
		const currencyBlock = remainingBlocks.at(currencyIdx);
		currency = getCurrencyFromBlock(currencyBlock) || currency;

		const transactionsStartIdx = accountHeaderIdx + 8;
		const transactionEndIdx = remainingBlocks.findIndex(
			(block, findingIdx) =>
				findingIdx > accountHeaderIdx &&
				block.lines.find((line) => line.text.includes("Total")),
		);

		for (let i = transactionsStartIdx; i < transactionEndIdx; i++) {
			const transactionBlock = remainingBlocks[i];
			const txn = getTransactionFromBlock(
				transactionBlock,
				remainingBlocks[i + 1],
			);
			if (txn) {
				extractedData.accounts[accountName]?.transactions.push(txn);
			}
		}

		const lastAmountFromLines = (lines: MuPdfStructuredLine[] | undefined) => {
			if (!lines) return undefined;
			for (let i = lines.length - 1; i >= 0; i--) {
				const amount = parseBalanceAmount(lines[i]?.text);
				if (amount !== undefined) return amount;
			}
			return undefined;
		};
		const openingBlock = remainingBlocks
			.slice(accountHeaderIdx, transactionEndIdx)
			.find((block) =>
				block.lines.some((line) => line.text.includes("BALANCE B/F")),
			);
		const opening = lastAmountFromLines(openingBlock?.lines);
		const closing = lastAmountFromLines(
			remainingBlocks[transactionEndIdx]?.lines,
		);
		const account = extractedData.accounts[accountName];
		if (account) {
			account.balance = buildStatementBalance({
				currency,
				openingBalance: opening ?? null,
				closingBalance: closing ?? null,
				transactions: account.transactions,
				netMovementSign: 1,
			});
		}
	});

	return extractedData;
};

export const uobCard: PdfFormat = {
	searchString: "",
	searchFn: (page) => {
		const hasCreditCard = pageHasText(page, "Credit Card");
		const hasPaymentSummary = pageHasText(page, "Payment Summary");
		const hasUobName = pageHasText(page, "uobgroup");
		return hasCreditCard && hasUobName && hasPaymentSummary;
	},
	extractData: extractDataCard,
};
export const uobAccount: PdfFormat = {
	searchString: "",
	searchFn: (page) => {
		const hasAccountHeader = pageHasText(page, "Statement of Account");
		const hasUobName = pageHasText(page, "uobgroup");
		return hasAccountHeader && hasUobName;
	},
	extractData: extractDataAccount,
};
