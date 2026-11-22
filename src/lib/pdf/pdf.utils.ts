import type { Page, PDFPage } from "mupdf";
import { extendedDayjs, parseDateString } from "../dayjs.ts";

/**
 * Case-insensitive text search for a page.
 *
 * MuPDF >= 1.28.6 makes `search` case-sensitive by default, whereas earlier
 * versions matched case-insensitively. Statement format detection relies on
 * the old behaviour (e.g. "standard chartered" vs "Standard Chartered"), so
 * set the option explicitly to keep it stable across MuPDF upgrades.
 */
export const pageHasText = (page: PDFPage | Page, needle: string) =>
	page.search(needle, { "ignore-case": true }).length > 0;

/**
 * @param dateStr we expect transaction dates to only contain day and month
 * @param statementDate a statement date in ISO format
 * @returns either a date in ISO string format or undefined if unable to parse
 */
export const parseTxnDate = (dateStr: string, statementDate: string) => {
	const statementDateDayjs = extendedDayjs(statementDate);
	let txnYear = statementDateDayjs.year();
	const isJanStatement = statementDateDayjs.month() === 0;

	// match "02 MAY", 1st group will be 02, 2nd group will be MAY
	const allCapDateMatch = dateStr.match(/(\d{1,2}) ([A-Z]{3})/);
	if (allCapDateMatch && allCapDateMatch[1] && allCapDateMatch[2]) {
		const txnMonth =
			allCapDateMatch[2].charAt(0) + allCapDateMatch[2].slice(1).toLowerCase();
		if (isJanStatement && txnMonth.toLowerCase() === "dec") {
			txnYear -= 1;
		}
		const date = `${allCapDateMatch[1]} ${txnMonth} ${txnYear}`;
		const parsed = parseDateString(date, ["DD MMM YYYY", "D MMM YYYY"]);
		return parsed;
	} else {
		const txnDate = extendedDayjs(dateStr, ["D MMM", "DD MMM"]).utc(true);
		if (txnDate.isValid()) {
			if (isJanStatement && txnDate.month() === 11) {
				txnYear -= 1;
			}
			return txnDate.year(txnYear).toISOString();
		}
	}
};
