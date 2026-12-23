import { ParsingErrors } from "../../../errors";
import { parseDateString } from "../../dayjs";
import {
	type OcrLine,
	type OcrSegment,
	ocrLinesText,
	ocrPdfPage,
} from "../glyphOcr";
import type {
	CardStatementData,
	PdfFormat,
	PdfFormatExtractor,
	PointsData,
} from "../pdf.type";
import { parseTxnDate } from "../pdf.utils";

const DATE_SEGMENT_RE = /^\d{1,2}\s+[A-Za-z]{3}$/;
const AMOUNT_RE = /((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(CR)?/i;
const FULL_CARD_RE = /\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}/;
const MASKED_CARD_RE = /\d{4}(?:-\d{4}|-X{4}){3}/i;

const MONTH_NAMES = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

const normalizeOcrMonth = (month: string) => {
	const cleaned = month
		.toLowerCase()
		.replace(/[il1|]/g, "l")
		.replace(/0/g, "o")
		.replace(/5/g, "s");
	return MONTH_NAMES.find((name) => name.toLowerCase() === cleaned);
};

const parseHsbcDate = (text: string) => {
	const match = text.match(/(\d{1,2})\s+([A-Za-z0-9|]{3,4})\s+(\d{4})/);
	if (!match?.[1] || !match[2] || !match[3]) return;
	const month = normalizeOcrMonth(match[2]) ?? match[2];
	return parseDateString(`${match[1]} ${month} ${match[3]}`, [
		"DD MMM YYYY",
		"D MMM YYYY",
	]);
};

const parseMoneyText = (text: string) => {
	const match = text.replace(/\s+/g, "").match(AMOUNT_RE);
	if (!match?.[1]) return;
	const value = Number(match[1].replaceAll(",", ""));
	return Number.isFinite(value) ? value : undefined;
};

const parseSignedAmount = (text: string) => {
	const match = text.replace(/\s+/g, "").match(AMOUNT_RE);
	if (!match?.[1]) return;
	const value = Number(match[1].replaceAll(",", ""));
	if (!Number.isFinite(value)) return;
	return match[2] ? value : -value;
};

const parsePointsValue = (text: string) => {
	const match = text.replace(/\s+/g, "").match(/([\d,]+)/);
	if (!match?.[1]) return;
	const value = Number(match[1].replaceAll(",", ""));
	return Number.isFinite(value) ? value : undefined;
};

const normalizeCardName = (name: string) =>
	name
		.replace(/\s+/g, " ")
		.trim()
		.replace(/([A-Z])l(?=[A-Z])/g, "$1I");

type LabeledValue = {
	labelLine: OcrLine;
	label: OcrSegment;
	value: OcrSegment;
};

const findLabeledValue = (
	lines: OcrLine[],
	labelPattern: RegExp,
	parseValue: (segment: OcrSegment) => unknown,
	maxDy = 40,
): LabeledValue | undefined => {
	for (const [lineIndex, line] of lines.entries()) {
		for (const label of line.segments) {
			if (!labelPattern.test(label.text)) continue;
			const sameLine = line.segments.find(
				(segment) =>
					segment !== label &&
					segment.x > label.right &&
					parseValue(segment) !== undefined,
			);
			if (sameLine) {
				return { labelLine: line, label, value: sameLine };
			}
			for (const nextLine of lines.slice(lineIndex + 1)) {
				if (nextLine.y - line.y > maxDy) break;
				const candidate = nextLine.segments.find(
					(segment) =>
						Math.abs(segment.x - label.x) <= 40 &&
						parseValue(segment) !== undefined,
				);
				if (candidate) {
					return { labelLine: line, label, value: candidate };
				}
			}
		}
	}
};

const getCardName = (lines: OcrLine[]) => {
	for (const line of lines) {
		for (const segment of line.segments) {
			if (
				segment.x < 260 &&
				/^HSBC\s+/i.test(segment.text) &&
				!/\bbank\b/i.test(segment.text)
			) {
				return normalizeCardName(segment.text);
			}
		}
	}
	throw ParsingErrors.cardDetails;
};

const getCardNumber = (lines: OcrLine[]) => {
	const segments = lines.flatMap((line) => line.segments);
	const full = segments
		.map((segment) => segment.text.match(FULL_CARD_RE)?.[0])
		.find(Boolean);
	if (full) {
		const digits = full.replace(/\D/g, "");
		if (digits.length === 16) {
			return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8, 12)}-${digits.slice(12)}`;
		}
	}
	const masked = segments
		.map((segment) => segment.text.match(MASKED_CARD_RE)?.[0])
		.find(Boolean);
	if (masked) return masked.replace(/\s+/g, "");
	throw ParsingErrors.cardDetails;
};

const getStatementDates = (lines: OcrLine[]) => {
	const segments = lines.flatMap((line) => line.segments);
	const periodSegment = segments
		.map((segment) => segment.text)
		.map((text) =>
			text.match(
				/from\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\s+[tf]o\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})/i,
			),
		)
		.find(Boolean);
	if (!periodSegment?.[1] || !periodSegment[2]) {
		throw ParsingErrors.statementDate;
	}
	const statementDate = parseHsbcDate(periodSegment[2]);
	if (!statementDate) throw ParsingErrors.statementDate;

	const dueDateValue = findLabeledValue(
		lines,
		/payment\s+due\s+date/i,
		(segment) => parseHsbcDate(segment.text),
	);
	const dueDate = dueDateValue
		? parseHsbcDate(dueDateValue.value.text)
		: undefined;
	if (!dueDate) throw ParsingErrors.dueDate;
	return { statementDate, dueDate };
};

const getCreditLimit = (lines: OcrLine[]) => {
	for (const line of lines) {
		const hasLabel = line.segments.some((segment) =>
			/cred[il1][tf]?\s+lim[il1][tf]?/i.test(segment.text),
		);
		if (!hasLabel) continue;
		const value = line.segments
			.map((segment) => parseMoneyText(segment.text))
			.find((amount) => amount !== undefined);
		if (value !== undefined) return value;
	}
	throw ParsingErrors.creditLimit;
};

const getPoints = (
	lines: OcrLine[],
	summaryX: number,
): PointsData | undefined => {
	const heading = lines.find((line) =>
		line.segments.some((segment) => /rewards\s+summary/i.test(segment.text)),
	);
	if (!heading) return;
	const values: Record<string, number> = {};
	let totalY = Number.POSITIVE_INFINITY;
	let expiringSum = 0;
	for (const line of lines) {
		if (line.y <= heading.y) continue;
		const rightSegments = line.segments
			.filter((segment) => segment.x >= summaryX - 2)
			.sort((a, b) => a.x - b.x);
		if (!rightSegments.length) continue;
		const lineText = rightSegments.map((segment) => segment.text).join(" ");
		const valueSegment = rightSegments.at(-1);
		if (!valueSegment) continue;
		const value = parsePointsValue(valueSegment.text);
		if (value === undefined) continue;

		if (/carried\s+forward/i.test(lineText)) {
			values.startBalance = value;
		} else if (/po[il1]n[tf]?s\s+earned/i.test(lineText)) {
			values.earned = value;
		} else if (/bonus/i.test(lineText)) {
			values.bonus = value;
		} else if (/redeemed/i.test(lineText)) {
			values.redeemed = value;
		} else if (/po[il1]n[tf]?s\s+ad/i.test(lineText)) {
			values.adjusted = value;
		} else if (/po[il1]n[tf]?s\s+ava[il1]/i.test(lineText)) {
			values.endBalance = value;
			totalY = line.y;
		} else if (line.y > totalY && /po[il1]n[tf]?s\s+ex/i.test(lineText)) {
			expiringSum += value;
		}
	}
	if (values.startBalance === undefined && values.endBalance === undefined) {
		return;
	}
	return {
		startBalance: values.startBalance ?? 0,
		earned: (values.earned ?? 0) + (values.bonus ?? 0) + (values.adjusted ?? 0),
		redeemed: values.redeemed ?? 0,
		expiring: expiringSum,
		endBalance: values.endBalance ?? 0,
	};
};

type ParsedSummary = {
	previousBalance?: number;
	payments?: number;
	purchases?: number;
	gstCharges?: number;
	gstReversals?: number;
	totalBalance?: number;
};

const parseSummaryLabel = (
	lines: OcrLine[],
	summaryX: number,
	pattern: RegExp,
) => {
	for (const [lineIndex, line] of lines.entries()) {
		const rightSegments = line.segments.filter(
			(segment) => segment.x >= summaryX - 2,
		);
		const label = rightSegments.find((segment) => pattern.test(segment.text));
		if (!label) continue;
		const sameLineValue = rightSegments.find(
			(segment) =>
				segment !== label &&
				segment.x > label.right &&
				parseMoneyText(segment.text) !== undefined,
		);
		if (sameLineValue) return parseMoneyText(sameLineValue.text);
		for (const nextLine of lines.slice(lineIndex + 1)) {
			if (nextLine.y - line.y > 20) break;
			const valueSegment = nextLine.segments.find(
				(segment) =>
					segment.x >= summaryX - 2 &&
					parseMoneyText(segment.text) !== undefined,
			);
			if (valueSegment) return parseMoneyText(valueSegment.text);
		}
	}
};

const getSummary = (lines: OcrLine[], summaryX: number): ParsedSummary => ({
	previousBalance: parseSummaryLabel(
		lines,
		summaryX,
		/previous\s+statement\s+ba[il1]ance/i,
	),
	payments: parseSummaryLabel(
		lines,
		summaryX,
		/pay[il1]?men[ft]s?\s*&\s*cred[il1]?[ft]s?/i,
	),
	purchases: parseSummaryLabel(
		lines,
		summaryX,
		/purchases?\s*&\s*deb[il1]?[ft]s?/i,
	),
	gstCharges: parseSummaryLabel(lines, summaryX, /gst\s+charg/i),
	gstReversals: parseSummaryLabel(lines, summaryX, /gst\s+reversals?/i),
	totalBalance: parseSummaryLabel(
		lines,
		summaryX,
		/tota[il1]\s+account\s+ba[il1]ance/i,
	),
});

const getTransactions = (
	pagesLines: OcrLine[][],
	statementDate: string,
	summaryX: number,
	userId: string,
) => {
	const transactions: CardStatementData["cards"][string]["transactions"] = [];
	let current:
		| {
				transaction: (typeof transactions)[number];
				lastY: number;
				fontSize: number;
				tranRight: number;
				amountX: number;
		  }
		| undefined;
	const headerLine = pagesLines[0]?.find((line) =>
		line.segments.some((segment) => /account\s+summary/i.test(segment.text)),
	);
	const headerY = headerLine?.y ?? -Infinity;

	for (const [pageIndex, lines] of pagesLines.entries()) {
		for (const line of lines) {
			if (pageIndex === 0 && line.y <= headerY) continue;
			const leftSegments = line.segments
				.filter((segment) => segment.x < summaryX - 2)
				.sort((a, b) => a.x - b.x);
			const dateSegments = leftSegments.filter((segment) =>
				DATE_SEGMENT_RE.test(segment.text.trim()),
			);
			if (dateSegments.length >= 2) {
				const postDateSegment = dateSegments[0]!;
				const tranDateSegment = dateSegments[1]!;
				const amountSegment = [...leftSegments]
					.reverse()
					.find((segment) => parseSignedAmount(segment.text) !== undefined);
				if (!amountSegment) {
					throw ParsingErrors.transactionAmt;
				}
				const transactionDateText = tranDateSegment.text
					.trim()
					.replace(
						/(\d{1,2})\s+([A-Za-z0-9|]{3})/,
						(_match, day: string, month: string) =>
							`${day} ${normalizeOcrMonth(month) ?? month}`,
					);
				const transactionDate = parseTxnDate(
					transactionDateText,
					statementDate,
				);
				if (!transactionDate) {
					throw ParsingErrors.transactionDate;
				}
				const amount = parseSignedAmount(amountSegment.text);
				if (amount === undefined) throw ParsingErrors.transactionAmt;
				const description = leftSegments
					.filter(
						(segment) =>
							segment !== postDateSegment &&
							segment !== tranDateSegment &&
							segment !== amountSegment &&
							segment.x > tranDateSegment.x,
					)
					.map((segment) => segment.text.trim())
					.join(" ")
					.trim();
				const transaction = {
					transactionDate,
					currency: "SGD",
					amount,
					userId,
					description,
				};
				transactions.push(transaction);
				current = {
					transaction,
					lastY: line.y,
					fontSize: Math.max(
						...line.segments.map((segment) => segment.fontSize),
					),
					tranRight: tranDateSegment.right,
					amountX: amountSegment.x,
				};
				continue;
			}
			if (!current) continue;
			if (line.y - current.lastY > current.fontSize * 1.7) continue;
			const continuation = leftSegments
				.filter(
					(segment) =>
						segment.x > current!.tranRight &&
						segment.x < current!.amountX &&
						parseSignedAmount(segment.text) === undefined,
				)
				.map((segment) => segment.text.trim())
				.filter(Boolean);
			if (continuation.length) {
				current.transaction.description = [
					current.transaction.description,
					...continuation,
				]
					.filter(Boolean)
					.join(" ");
				current.lastY = line.y;
			}
		}
	}
	return transactions;
};

const extractDataCard: PdfFormatExtractor = (_dataToExtract, userId, doc) => {
	if (!doc) throw ParsingErrors.page;
	const firstNameSegments = ocrPdfPage(doc, 0);
	if (!firstNameSegments.length) throw ParsingErrors.page;

	const cardName = getCardName(firstNameSegments);
	const cardNumber = getCardNumber(firstNameSegments);
	const { statementDate, dueDate } = getStatementDates(firstNameSegments);
	const creditLimit = getCreditLimit(firstNameSegments);

	const totalDueValue = findLabeledValue(
		firstNameSegments,
		/tota[il1]\s+due\b/i,
		(segment) => parseMoneyText(segment.text),
	);
	const totalDue = totalDueValue
		? parseMoneyText(totalDueValue.value.text)
		: undefined;
	if (totalDue === undefined) throw ParsingErrors.transactionAmt;

	const summaryX =
		firstNameSegments
			.flatMap((line) => line.segments)
			.find((segment) => /account\s+summary/i.test(segment.text))?.x ?? 385;

	const pageCountMatch = firstNameSegments
		.flatMap((line) => line.segments)
		.map((segment) => segment.text.match(/page\s+1\s+of\s+(\d+)/i))
		.find(Boolean);
	const declaredPages = pageCountMatch?.[1] ? Number(pageCountMatch[1]) : 1;
	const statementPageCount = Math.max(
		1,
		Math.min(declaredPages, doc.countPages()),
	);
	const pagesLines: OcrLine[][] = [firstNameSegments];
	for (let pageIndex = 1; pageIndex < statementPageCount; pageIndex++) {
		pagesLines.push(ocrPdfPage(doc, pageIndex));
	}

	const transactions = getTransactions(
		pagesLines,
		statementDate,
		summaryX,
		userId,
	);
	const summary = getSummary(firstNameSegments, summaryX);
	if (
		summary.payments !== undefined &&
		summary.purchases !== undefined &&
		summary.gstCharges === 0 &&
		summary.gstReversals === 0
	) {
		const expectedNet = summary.payments - summary.purchases;
		const actualNet = transactions.reduce(
			(sum, transaction) => sum + transaction.amount,
			0,
		);
		if (Math.abs(expectedNet - actualNet) > 0.01) {
			throw ParsingErrors.reconciliation(
				"HSBC transactions do not match statement summary",
			);
		}
		if (
			summary.previousBalance !== undefined &&
			summary.totalBalance !== undefined &&
			Math.abs(summary.previousBalance + expectedNet - summary.totalBalance) >
				0.01
		) {
			throw ParsingErrors.reconciliation(
				"HSBC statement balances do not reconcile",
			);
		}
	}

	const points = getPoints(firstNameSegments, summaryX);
	return {
		type: "card",
		statementDate,
		dueDate,
		creditLimit,
		cards: {
			[cardName]: {
				transactions,
				total: totalDue,
				cardNumber,
			},
		},
		points: points ? { [cardName]: points } : {},
	};
};

export const hsbcCard: PdfFormat = {
	searchString: "",
	searchFn: (_page, doc) => {
		if (!doc) return false;
		const lines = ocrPdfPage(doc, 0);
		return /\bHSBC\b/i.test(ocrLinesText(lines));
	},
	extractData: extractDataCard,
};
