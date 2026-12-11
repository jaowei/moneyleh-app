import { ParsingErrors } from "../../../errors";
import { parseDateString } from "../../dayjs";
import {
	type BrokerHolding,
	type BrokerStatementData,
	brokerNames,
	type MuPdfStructuredLine,
	type MuPdfStructuredTextBlock,
	type MuPdfStructuredTextPage,
	type PdfFormat,
	type PdfFormatExtractor,
	type SecurityType,
} from "../pdf.type";
import { pageHasText } from "../pdf.utils";

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const ISO_DATE_PATTERN = /(\d{4}-\d{2}-\d{2})/;
const STATEMENT_PERIOD_PATTERN =
	/([A-Za-z]+ \d{1,2}, \d{4})\s*[-–—]\s*([A-Za-z]+ \d{1,2}, \d{4})/;
const STATEMENT_DATE_FORMATS = ["MMMM D, YYYY", "MMM D, YYYY"];
const TRANSACTION_DATE_FORMAT = "YYYY-MM-DD";

const ASSET_CLASSES = new Set([
	"Stocks",
	"Bonds",
	"ETFs",
	"Funds",
	"Options",
	"Futures",
	"Forex",
	"Cash",
]);

// Header cells used to recognise the repeated column headings. A real row
// never contains two of these as text, so this is enough to tell them apart.
const HEADER_LABELS = new Set([
	"Symbol",
	"Date",
	"Date/Time",
	"Description",
	"Amount",
	"Code",
	"Open",
	"Quantity",
	"Mult",
	"Cost Price",
	"Cost Basis",
	"Close Price",
	"Value",
	"Unrealized P/L",
	"T. Price",
	"C. Price",
	"Proceeds",
	"Comm/Fee",
	"Basis",
	"Realized P/L",
	"MTM P/L",
	"Comm in SGD",
	"MTM in SGD",
	"Report Date",
	"Award Date",
	"Vesting Date",
	"Price",
	"Conid",
	"Security ID",
	"Underlying",
	"Listing Exch",
	"Multiplier",
	"Type",
	"Ex Date",
	"Pay Date",
	"Tax",
	"Fee",
	"Gross Rate",
	"Gross Amount",
	"Net Amount",
	"Trade Price",
	"Total",
	"Securities",
	"Futures",
]);

// These are statement movements, not transactions.
const CASH_REPORT_SUMMARY_LABELS = new Set([
	"Starting Cash",
	"Ending Cash",
	"Ending Settled Cash",
	"Cash FX Translation Gain/Loss",
]);

const SECURITY_TYPES: Record<string, SecurityType> = {
	COMMON: "stock",
	ADR: "stock",
	STOCK: "stock",
	ETF: "etf",
	CORP: "bond",
	GOVT: "bond",
	BOND: "bond",
	FUND: "managedFund",
};

type Anchor = { label: string; x: number; right: number };

type ParsedRow = {
	cells: Record<string, string>;
	label: string;
	currency?: string;
	assetClass?: string;
	isTotal: boolean;
};

type AmountRows = {
	transactions: BrokerStatementData["transactions"];
	currencies: Set<string>;
};

type CashReportSection = {
	lines: Map<string, number>;
};

type HoldingDraft = {
	holding: BrokerHolding;
	code: string;
	key: string;
};

const sumOptional = (a?: number, b?: number) =>
	a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);

const consolidateHoldings = (drafts: HoldingDraft[]) => {
	// IBKR prints an aggregate position row plus "Un;ST" rows that break the
	// same shares into unvested grant lots. When an aggregate exists, the lots
	// are a subset and must not be counted again.
	const hasAggregate = new Set<string>();
	for (const draft of drafts) {
		if (!draft.code.split(";").includes("Un")) {
			hasAggregate.add(draft.key);
		}
	}

	const merged = new Map<string, BrokerHolding>();
	for (const draft of drafts) {
		if (draft.code.split(";").includes("Un") && hasAggregate.has(draft.key)) {
			continue;
		}
		const existing = merged.get(draft.key);
		if (!existing) {
			merged.set(draft.key, { ...draft.holding });
			continue;
		}
		// Multiple remaining lots for one symbol still map to a single
		// security snapshot in this app.
		existing.units += draft.holding.units;
		existing.marketValue += draft.holding.marketValue;
		existing.costBasis = sumOptional(
			existing.costBasis,
			draft.holding.costBasis,
		);
		existing.unrealisedGain = sumOptional(
			existing.unrealisedGain,
			draft.holding.unrealisedGain,
		);
	}
	return [...merged.values()];
};

const cleanText = (text: string) =>
	text
		.replaceAll(/\u00a0/g, " ")
		.replaceAll(/\s+/g, " ")
		.trim();

const joinLines = (texts: string[]) => {
	let result = "";
	for (const raw of texts) {
		const text = cleanText(raw);
		if (!text) {
			continue;
		}
		if (!result) {
			result = text;
		} else if (result.endsWith("-")) {
			// Wrapped names in IBKR statements break after a hyphen
			// ("INTERACTIVE BROKERS GRO-" / "CL A").
			result += text;
		} else {
			result += ` ${text}`;
		}
	}
	return result;
};

const parseNumber = (raw?: string) => {
	const text = cleanText(raw ?? "").replaceAll(",", "");
	if (!text || text === "-" || text === "--") {
		return undefined;
	}
	const value = Number(text);
	return Number.isFinite(value) ? value : undefined;
};

const parseIsoDate = (raw?: string) => {
	const match = cleanText(raw ?? "").match(ISO_DATE_PATTERN);
	if (!match?.[1]) {
		return undefined;
	}
	return parseDateString(match[1], TRANSACTION_DATE_FORMAT);
};

const assertClose = (
	label: string,
	expected: number,
	actual: number,
	tolerance = 0.01,
) => {
	const diffCents = Math.abs(
		Math.round(expected * 100) - Math.round(actual * 100),
	);
	if (diffCents > Math.round(tolerance * 100)) {
		throw ParsingErrors.reconciliation(
			`${label}: expected ${expected}, got ${actual}`,
		);
	}
};

const isFooterBlock = (block: MuPdfStructuredTextBlock) =>
	block.lines.every((line) => line.font.size <= 6) ||
	cleanText(block.lines[0]?.text ?? "").startsWith("Activity Statement");

const isHeaderBlock = (block: MuPdfStructuredTextBlock) =>
	block.lines.filter((line) => HEADER_LABELS.has(cleanText(line.text)))
		.length >= 2;

const buildAnchors = (block: MuPdfStructuredTextBlock): Anchor[] => {
	const sorted = [...block.lines].sort((a, b) => a.x - b.x || a.y - b.y);
	const groups: { x: number; lines: MuPdfStructuredLine[] }[] = [];
	for (const line of sorted) {
		const group = groups.find((item) => Math.abs(item.x - line.x) <= 12);
		if (group) {
			group.lines.push(line);
		} else {
			groups.push({ x: line.x, lines: [line] });
		}
	}
	return groups.map((group) => ({
		x: group.x,
		right: Math.max(...group.lines.map((line) => line.x + line.bbox.w)),
		label: joinLines(
			group.lines.sort((a, b) => a.y - b.y).map((line) => line.text),
		),
	}));
};

// Header labels are left-aligned while numeric cells are right-aligned, so a
// value matches whichever edge of the header cell it lines up with.
const nearestAnchor = (anchors: Anchor[], line: MuPdfStructuredLine) => {
	const right = line.x + line.bbox.w;
	let best = anchors[0];
	if (!best) {
		return undefined;
	}
	const distance = (anchor: Anchor) =>
		Math.min(Math.abs(anchor.x - line.x), Math.abs(anchor.right - right));
	for (const anchor of anchors) {
		if (distance(anchor) < distance(best)) {
			best = anchor;
		}
	}
	return best;
};

const mapRow = (block: MuPdfStructuredTextBlock, anchors: Anchor[]) => {
	const minAnchorX = Math.min(...anchors.map((anchor) => anchor.x));
	const labelLines: MuPdfStructuredLine[] = [];
	const grouped = new Map<string, MuPdfStructuredLine[]>();
	for (const line of block.lines) {
		// Cash Report values start far to the right of their labels.
		if (line.x < minAnchorX - 20) {
			labelLines.push(line);
			continue;
		}
		const anchor = nearestAnchor(anchors, line);
		if (!anchor) {
			continue;
		}
		const lines = grouped.get(anchor.label) ?? [];
		lines.push(line);
		grouped.set(anchor.label, lines);
	}
	const cells: Record<string, string> = {};
	for (const [label, lines] of grouped) {
		cells[label] = joinLines(
			lines.sort((a, b) => a.y - b.y).map((line) => line.text),
		);
	}
	const label = labelLines.length
		? joinLines(labelLines.sort((a, b) => a.y - b.y).map((line) => line.text))
		: cleanText(block.lines[0]?.text ?? "");
	return { cells, label };
};

const readRows = (blocks: MuPdfStructuredTextBlock[]): ParsedRow[] => {
	const rows: ParsedRow[] = [];
	let anchors: Anchor[] = [];
	let currency: string | undefined;
	let assetClass: string | undefined;

	for (const block of blocks) {
		if (isFooterBlock(block)) {
			continue;
		}
		const singleLine = block.lines.length === 1 ? block.lines[0] : undefined;
		const singleText = singleLine ? cleanText(singleLine.text) : undefined;
		if (singleText && CURRENCY_PATTERN.test(singleText)) {
			currency = singleText;
			continue;
		}
		if (singleText && ASSET_CLASSES.has(singleText)) {
			assetClass = singleText;
			currency = undefined;
			continue;
		}
		if (isHeaderBlock(block)) {
			anchors = buildAnchors(block);
			continue;
		}
		if (!anchors.length) {
			continue;
		}
		const { cells, label } = mapRow(block, anchors);
		if (!label) {
			continue;
		}
		rows.push({
			cells,
			label,
			currency,
			assetClass,
			isTotal: label.startsWith("Total"),
		});
	}
	return rows;
};

const getSections = (pages: MuPdfStructuredTextPage[]) => {
	const sections = new Map<string, MuPdfStructuredTextBlock[]>();
	let current: string | undefined;
	for (const block of pages.flatMap((page) => page.blocks)) {
		const heading =
			block.lines.length === 1 &&
			block.lines[0] &&
			block.lines[0].font.size >= 9
				? cleanText(block.lines[0].text)
				: undefined;
		if (heading) {
			current = heading;
			if (!sections.has(heading)) {
				sections.set(heading, []);
			}
			continue;
		}
		if (current) {
			sections.get(current)?.push(block);
		}
	}
	return sections;
};

const getStatementDate = (pages: MuPdfStructuredTextPage[]) => {
	for (const page of pages) {
		for (const block of page.blocks) {
			for (const line of block.lines) {
				const match = cleanText(line.text).match(STATEMENT_PERIOD_PATTERN);
				if (!match?.[2]) {
					continue;
				}
				const statementDate = parseDateString(match[2], STATEMENT_DATE_FORMATS);
				if (statementDate) {
					return statementDate;
				}
			}
		}
	}
	throw ParsingErrors.statementDate;
};

const findNavNumbers = (blocks: MuPdfStructuredTextBlock[], label: string) => {
	for (const block of blocks) {
		if (isFooterBlock(block)) {
			continue;
		}
		if (cleanText(block.lines[0]?.text ?? "") !== label) {
			continue;
		}
		const numbers = block.lines
			.map((line) => parseNumber(line.text))
			.filter((value): value is number => value !== undefined);
		// Header rows such as "Total / Long / Short" have no numbers.
		if (numbers.length) {
			return numbers;
		}
	}
	return undefined;
};

const currentNavTotal = (numbers?: number[]) =>
	// The NAV table prints prior Total/Long/Short, then current Total, then
	// Change. Index 3 is the current period total.
	numbers ? (numbers[3] ?? numbers.at(-1)) : undefined;

const readCashReport = (blocks: MuPdfStructuredTextBlock[]) => {
	const report = new Map<string, CashReportSection>();
	let anchors: Anchor[] = [];
	let currency: string | undefined;
	let inBaseSummary = false;

	for (const block of blocks) {
		if (isFooterBlock(block)) {
			continue;
		}
		const singleLine = block.lines.length === 1 ? block.lines[0] : undefined;
		const singleText = singleLine ? cleanText(singleLine.text) : undefined;
		if (singleText === "Base Currency Summary") {
			inBaseSummary = true;
			currency = undefined;
			continue;
		}
		if (singleText && CURRENCY_PATTERN.test(singleText)) {
			inBaseSummary = false;
			currency = singleText;
			if (!report.has(currency)) {
				report.set(currency, { lines: new Map() });
			}
			continue;
		}
		if (isHeaderBlock(block)) {
			anchors = buildAnchors(block);
			continue;
		}
		if (inBaseSummary || !currency || !anchors.length) {
			continue;
		}
		const { cells, label } = mapRow(block, anchors);
		const amount = parseNumber(cells.Total);
		if (!label || amount === undefined) {
			continue;
		}
		report.get(currency)?.lines.set(label, amount);
	}
	return report;
};

const readHoldings = (blocks: MuPdfStructuredTextBlock[]) => {
	const drafts: HoldingDraft[] = [];
	const perCurrencyTotals = new Map<string, number>();
	let baseTotal: number | undefined;
	let fallbackBaseTotal: number | undefined;

	for (const row of readRows(blocks)) {
		const value = parseNumber(row.cells.Value);

		if (
			row.label === "Total" &&
			row.assetClass === "Stocks" &&
			row.currency &&
			value !== undefined
		) {
			perCurrencyTotals.set(row.currency, value);
			continue;
		}
		if (row.label === "Total Stocks in SGD" && value !== undefined) {
			baseTotal = value;
			continue;
		}
		if (row.label === "Total in SGD" && value !== undefined) {
			fallbackBaseTotal = value;
			continue;
		}
		if (row.isTotal || row.assetClass !== "Stocks" || !row.currency) {
			continue;
		}

		const symbol = cleanText(row.cells.Symbol ?? row.label);
		const units = parseNumber(row.cells.Quantity);
		const price = parseNumber(row.cells["Close Price"]);
		const marketValue = parseNumber(row.cells.Value);
		if (
			!symbol ||
			units === undefined ||
			price === undefined ||
			marketValue === undefined
		) {
			continue;
		}

		const holding: BrokerHolding = {
			instrumentName: symbol,
			instrumentSymbol: symbol,
			units,
			price,
			marketValue,
			currency: row.currency,
		};
		const costBasis = parseNumber(row.cells["Cost Basis"]);
		if (costBasis !== undefined) {
			holding.costBasis = costBasis;
		}
		const unrealisedGain = parseNumber(row.cells["Unrealized P/L"]);
		if (unrealisedGain !== undefined) {
			holding.unrealisedGain = unrealisedGain;
		}
		drafts.push({
			holding,
			code: cleanText(row.cells.Code ?? ""),
			key: `${row.currency}:${symbol}`,
		});
	}

	return {
		holdings: consolidateHoldings(drafts),
		perCurrencyTotals,
		// "Total in SGD" is the grand total only when there is a single
		// currency group; multi-currency statements have "Total Stocks in SGD".
		baseTotal:
			baseTotal ??
			(perCurrencyTotals.size === 1 ? fallbackBaseTotal : undefined),
	};
};

const readInstrumentInfo = (blocks: MuPdfStructuredTextBlock[]) => {
	const info = new Map<
		string,
		{ name: string; isin?: string; securityType: SecurityType }
	>();
	for (const row of readRows(blocks)) {
		if (row.isTotal) {
			continue;
		}
		const symbol = cleanText(row.cells.Symbol ?? row.label);
		if (!symbol) {
			continue;
		}
		const description = cleanText(row.cells.Description ?? "");
		const isin = cleanText(row.cells["Security ID"] ?? "");
		const typeCode = cleanText(row.cells.Type ?? "").toUpperCase();
		info.set(symbol.toUpperCase(), {
			name: description || symbol,
			isin: isin || undefined,
			securityType: SECURITY_TYPES[typeCode] ?? "stock",
		});
	}
	return info;
};

const enrichHoldings = (
	holdings: BrokerHolding[],
	info: ReturnType<typeof readInstrumentInfo>,
) =>
	holdings.map((holding) => {
		const metadata = holding.instrumentSymbol
			? info.get(holding.instrumentSymbol.toUpperCase())
			: undefined;
		return {
			...holding,
			instrumentName: metadata?.name ?? holding.instrumentName,
			...(metadata?.isin ? { instrumentIsin: metadata.isin } : {}),
			securityType: metadata?.securityType ?? "stock",
		};
	});

const readTrades = (blocks: MuPdfStructuredTextBlock[], userId: string) => {
	const transactions: BrokerStatementData["transactions"] = [];
	const currencies = new Set<string>();

	for (const row of readRows(blocks)) {
		if (row.isTotal) {
			continue;
		}
		const symbol = cleanText(row.cells.Symbol ?? row.label);
		const transactionDate = parseIsoDate(row.cells["Date/Time"]);
		const quantityText = cleanText(row.cells.Quantity ?? "");
		const priceText = cleanText(row.cells["T. Price"] ?? "");
		const quantity = parseNumber(quantityText);
		const amount = parseNumber(row.cells.Proceeds);
		if (
			!symbol ||
			!transactionDate ||
			quantity === undefined ||
			amount === undefined
		) {
			continue;
		}

		const side = quantity < 0 ? "Sell" : "Buy";
		const description = `${symbol} ${side} ${quantityText} @ ${priceText}`;

		if (row.assetClass === "Forex") {
			// A forex trade moves cash in two currencies: the quantity is the
			// base leg and Proceeds is the quote leg.
			const [base, quoteFromSymbol] = symbol.split(".");
			const quote = row.currency ?? quoteFromSymbol;
			if (quote && CURRENCY_PATTERN.test(quote)) {
				transactions.push({
					transactionDate,
					description: `${description} (${quote})`,
					amount,
					currency: quote,
					userId,
				});
				currencies.add(quote);
			}
			if (base && CURRENCY_PATTERN.test(base)) {
				transactions.push({
					transactionDate,
					description: `${description} (${base})`,
					amount: quantity,
					currency: base,
					userId,
				});
				currencies.add(base);
			}
			continue;
		}

		if (!row.currency) {
			continue;
		}
		transactions.push({
			transactionDate,
			description,
			amount,
			currency: row.currency,
			userId,
		});
		currencies.add(row.currency);
	}

	return { transactions, currencies };
};

const readAmountRows = (
	blocks: MuPdfStructuredTextBlock[],
	userId: string,
): AmountRows => {
	const transactions: BrokerStatementData["transactions"] = [];
	const currencies = new Set<string>();
	for (const row of readRows(blocks)) {
		if (row.isTotal) {
			continue;
		}
		const transactionDate = parseIsoDate(row.cells.Date);
		const amount = parseNumber(row.cells.Amount);
		const currency = row.currency;
		if (!transactionDate || amount === undefined || amount === 0 || !currency) {
			continue;
		}
		transactions.push({
			transactionDate,
			description: cleanText(row.cells.Description ?? row.label),
			amount,
			currency,
			userId,
		});
		currencies.add(currency);
	}
	return { transactions, currencies };
};

const readAccruals = (blocks: MuPdfStructuredTextBlock[]) => {
	let starting: number | undefined;
	let ending: number | undefined;
	let total: number | undefined;
	let fallbackTotal: number | undefined;

	for (const row of readRows(blocks)) {
		if (row.label.startsWith("Starting Dividend Accruals")) {
			starting = parseNumber(row.cells["Net Amount"]);
		} else if (row.label.startsWith("Ending Dividend Accruals")) {
			ending = parseNumber(row.cells["Net Amount"]);
		} else if (row.label === "Total in SGD") {
			total = parseNumber(row.cells["Net Amount"]);
		} else if (row.label === "Total") {
			fallbackTotal = parseNumber(row.cells["Net Amount"]);
		}
	}

	return { starting, ending, total: total ?? fallbackTotal };
};

const readCashReportTransactions = (
	report: Map<string, CashReportSection>,
	detailCurrencies: {
		trades: Set<string>;
		deposits: Set<string>;
		dividends: Set<string>;
		withholding: Set<string>;
	},
	userId: string,
	statementDate: string,
) => {
	const transactions: BrokerStatementData["transactions"] = [];

	for (const [currency, section] of report) {
		for (const [label, amount] of section.lines) {
			if (CASH_REPORT_SUMMARY_LABELS.has(label) || amount === 0) {
				continue;
			}

			let skip = false;
			let description = `${label} (${currency})`;
			if (label === "Commissions") {
				description = `Commissions (${currency})`;
			} else if (label === "Sales Tax") {
				description = `Sales tax / GST (${currency})`;
			} else if (label === "Trades (Sales)" || label === "Trades (Purchase)") {
				skip = detailCurrencies.trades.has(currency);
			} else if (label === "Deposits") {
				skip = detailCurrencies.deposits.has(currency);
				description = `Deposits (${currency})`;
			} else if (
				label === "Dividends" ||
				label === "Payment In Lieu of Dividends"
			) {
				skip = detailCurrencies.dividends.has(currency);
				description = `${label} (${currency})`;
			} else if (label === "Withholding Tax") {
				skip = detailCurrencies.withholding.has(currency);
				description = `Withholding tax (${currency})`;
			}
			if (skip) {
				continue;
			}

			transactions.push({
				transactionDate: statementDate,
				description,
				amount,
				currency,
				userId,
			});
		}
	}

	return transactions;
};

const reconcileCash = (
	report: Map<string, CashReportSection>,
	cashFlows: Map<string, number>,
) => {
	for (const [currency, section] of report) {
		const starting = section.lines.get("Starting Cash");
		const ending = section.lines.get("Ending Cash");
		const fx = section.lines.get("Cash FX Translation Gain/Loss") ?? 0;
		if (starting === undefined || ending === undefined) {
			continue;
		}
		assertClose(
			`cash ${currency}`,
			ending - starting - fx,
			cashFlows.get(currency) ?? 0,
		);
	}
	for (const currency of cashFlows.keys()) {
		if (!report.has(currency)) {
			throw ParsingErrors.reconciliation(
				`cash ${currency}: missing cash report section`,
			);
		}
	}
};

const reconcileStocks = (
	holdings: BrokerHolding[],
	perCurrencyTotals: Map<string, number>,
	baseTotal: number | undefined,
	navStockTotal: number | undefined,
) => {
	const holdingsByCurrency = new Map<string, number>();
	for (const holding of holdings) {
		holdingsByCurrency.set(
			holding.currency,
			(holdingsByCurrency.get(holding.currency) ?? 0) + holding.marketValue,
		);
	}

	for (const [currency, total] of perCurrencyTotals) {
		assertClose(
			`stocks ${currency}`,
			total,
			holdingsByCurrency.get(currency) ?? 0,
		);
	}
	for (const [currency, total] of holdingsByCurrency) {
		if (!perCurrencyTotals.has(currency)) {
			throw ParsingErrors.reconciliation(
				`stocks ${currency}: missing total row (parsed ${total})`,
			);
		}
	}
	if (baseTotal !== undefined && navStockTotal !== undefined) {
		assertClose("stocks base", navStockTotal, baseTotal);
	}
	for (const holding of holdings) {
		assertClose(
			`holding ${holding.instrumentSymbol ?? holding.instrumentName}`,
			holding.marketValue,
			holding.units * holding.price,
			0.02,
		);
	}
};

const extractData: PdfFormatExtractor = (dataToExtract, userId) => {
	const sections = getSections(dataToExtract);
	const statementDate = getStatementDate(dataToExtract);

	const navBlocks = sections.get("Net Asset Value") ?? [];
	const navStockTotal = currentNavTotal(findNavNumbers(navBlocks, "Stock"));
	const navAccrualsTotal = currentNavTotal(
		findNavNumbers(navBlocks, "Dividend Accruals"),
	);
	const portfolioValue = currentNavTotal(findNavNumbers(navBlocks, "Total"));
	const otherFx =
		findNavNumbers(navBlocks, "Other FX Translations")?.at(-1) ?? 0;

	const cashReport = readCashReport(sections.get("Cash Report") ?? []);
	const { holdings, perCurrencyTotals, baseTotal } = readHoldings(
		sections.get("Open Positions") ?? [],
	);
	const instrumentInfo = readInstrumentInfo(
		sections.get("Financial Instrument Information") ?? [],
	);
	const portfolio = enrichHoldings(holdings, instrumentInfo);

	const trades = readTrades(sections.get("Trades") ?? [], userId);
	// Grant Activity is a non-cash acquisition. Its shares and cost basis are
	// already captured by Open Positions, so no transaction is emitted.
	const deposits = readAmountRows(
		sections.get("Deposits & Withdrawals") ?? [],
		userId,
	);
	const dividends = readAmountRows(sections.get("Dividends") ?? [], userId);
	const withholding = readAmountRows(
		sections.get("Withholding Tax") ?? [],
		userId,
	);
	const cashReportTransactions = readCashReportTransactions(
		cashReport,
		{
			trades: trades.currencies,
			deposits: deposits.currencies,
			dividends: dividends.currencies,
			withholding: withholding.currencies,
		},
		userId,
		statementDate,
	);

	const transactions = [
		...trades.transactions,
		...deposits.transactions,
		...dividends.transactions,
		...withholding.transactions,
		...cashReportTransactions,
	].sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));

	// Every transaction returned by this parser is a cash movement. Grant
	// Activity is deliberately not emitted: its shares are already in Open
	// Positions. Summing the final list here makes the cash check fail if a
	// non-cash transaction is ever added back.
	const cashFlows = new Map<string, number>();
	for (const transaction of transactions) {
		cashFlows.set(
			transaction.currency,
			(cashFlows.get(transaction.currency) ?? 0) + transaction.amount,
		);
	}

	reconcileCash(cashReport, cashFlows);
	reconcileStocks(portfolio, perCurrencyTotals, baseTotal, navStockTotal);

	const accruals = readAccruals(
		sections.get("Change in Dividend Accruals") ?? [],
	);
	if (
		accruals.starting !== undefined &&
		accruals.ending !== undefined &&
		accruals.total !== undefined
	) {
		assertClose(
			"dividend accruals",
			accruals.ending,
			accruals.starting + accruals.total + otherFx,
		);
		if (navAccrualsTotal !== undefined) {
			assertClose("dividend accruals NAV", navAccrualsTotal, accruals.ending);
		}
	}

	return {
		type: "broker",
		name: brokerNames.ibkr,
		statementDate,
		transactions,
		portfolio,
		portfolioValue,
	};
};

export const ibkr: PdfFormat = {
	searchString: "Interactive Brokers",
	searchFn: (page) =>
		pageHasText(page, "Interactive Brokers") &&
		pageHasText(page, "Activity Statement"),
	extractData,
};
