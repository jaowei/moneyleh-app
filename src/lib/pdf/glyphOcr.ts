import * as mupdf from "mupdf";

const NORM_SIZE = 32;
const METRIC_WEIGHT = 6;
const MIN_EM_PX = 16;
const MAX_EM_PX = 90;
const EM_STEP = 0.25;
const NUM_EM_STEPS = Math.round((MAX_EM_PX - MIN_EM_PX) / EM_STEP) + 1;

type Bitmap = { w: number; h: number; data: Uint8Array };

type Template = {
	char: string;
	style: string;
	norm: Float32Array;
	wRatio: number;
	hRatio: number;
	bRatio: number;
	advanceRatio: number;
	leftBearingRatio: number;
};

type Glyph = {
	inkLeft: number;
	inkRight: number;
	boxBottom: number;
	heightPt: number;
	inkBottomY: number;
	key: string;
};

type KeyInfo = {
	w: number;
	h: number;
	top: Array<{ ti: number; sim: number; char: string }>;
};

export type OcrSegment = {
	x: number;
	right: number;
	y: number;
	text: string;
	fontSize: number;
};

export type OcrLine = {
	y: number;
	segments: OcrSegment[];
};

const cropBitmap = (bitmap: Bitmap) => {
	let minX = bitmap.w;
	let minY = bitmap.h;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < bitmap.h; y++) {
		for (let x = 0; x < bitmap.w; x++) {
			if (!bitmap.data[y * bitmap.w + x]) continue;
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}
	if (maxX < 0) return null;
	const w = maxX - minX + 1;
	const h = maxY - minY + 1;
	const data = new Uint8Array(w * h);
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			data[y * w + x] = bitmap.data[(y + minY) * bitmap.w + x + minX]!;
		}
	}
	return { bitmap: { w, h, data }, minX, minY, maxX, maxY };
};

const normalizeBitmap = (bitmap: Bitmap) => {
	const out = new Float32Array(NORM_SIZE * NORM_SIZE);
	const scale = NORM_SIZE / Math.max(bitmap.w, bitmap.h);
	const tw = Math.max(1, Math.round(bitmap.w * scale));
	const th = Math.max(1, Math.round(bitmap.h * scale));
	const ox = Math.floor((NORM_SIZE - tw) / 2);
	const oy = Math.floor((NORM_SIZE - th) / 2);
	for (let ty = 0; ty < th; ty++) {
		for (let tx = 0; tx < tw; tx++) {
			let sum = 0;
			for (let sy = 0; sy < 2; sy++) {
				for (let sx = 0; sx < 2; sx++) {
					const u = ((tx + (sx + 0.5) / 2) / tw) * bitmap.w;
					const v = ((ty + (sy + 0.5) / 2) / th) * bitmap.h;
					const ix = Math.min(bitmap.w - 1, Math.max(0, Math.floor(u)));
					const iy = Math.min(bitmap.h - 1, Math.max(0, Math.floor(v)));
					sum += bitmap.data[iy * bitmap.w + ix] ? 1 : 0;
				}
			}
			out[(oy + ty) * NORM_SIZE + (ox + tx)] = sum / 4;
		}
	}
	return out;
};

const similarity = (a: Float32Array, b: Float32Array) => {
	let dot = 0;
	let normA = 0;
	let normB = 0;
	for (let i = 0; i < a.length; i++) {
		const av = a[i]!;
		const bv = b[i]!;
		dot += av * bv;
		normA += av * av;
		normB += bv * bv;
	}
	return dot / (Math.sqrt(normA * normB) || 1);
};

// atlas as in like a dictionary of characters
const renderAtlas = (fontName: string, style: string): Template[] => {
	const chars = Array.from({ length: 95 }, (_, i) =>
		String.fromCharCode(32 + i),
	).filter((char) => char !== " ");
	const cols = 12;
	const cellW = 90;
	const cellH = 130;
	const rows = Math.ceil(chars.length / cols);
	const pageW = cols * cellW;
	const pageH = rows * cellH;
	const pdf = new mupdf.PDFDocument();
	const font = new mupdf.Font(fontName);
	const fontObj = pdf.addSimpleFont(font);
	const fonts = pdf.newDictionary();
	fonts.put("F1", fontObj);
	const resources = pdf.newDictionary();
	resources.put("Font", fonts);
	const escapeChar = (char: string) =>
		char === "(" || char === ")" || char === "\\" ? `\\${char}` : char;
	const baselines: number[] = [];
	let content = "";
	chars.forEach((char, i) => {
		const col = i % cols;
		const row = Math.floor(i / cols);
		const x = col * cellW + 12;
		const y = pageH - row * cellH - 100;
		baselines[i] = pageH - y;
		content += `BT /F1 72 Tf ${x} ${y} Td (${escapeChar(char)}) Tj ET\n`;
	});
	const page = pdf.addPage(
		[0, 0, pageW, pageH],
		0,
		resources,
		new mupdf.Buffer(content),
	);
	pdf.insertPage(-1, page);
	const pdfPage = pdf.loadPage(0);
	const pixmap = pdfPage.toPixmap(
		mupdf.Matrix.scale(1, 1),
		mupdf.ColorSpace.DeviceGray,
		false,
		false,
	);
	const width = pixmap.getWidth();
	const height = pixmap.getHeight();
	const stride = pixmap.getStride();
	const pixels = pixmap.getPixels();
	const templates: Template[] = [];
	chars.forEach((char, i) => {
		const col = i % cols;
		const row = Math.floor(i / cols);
		const x0 = col * cellW;
		const y0 = row * cellH;
		const bitmap: Bitmap = {
			w: cellW,
			h: cellH,
			data: new Uint8Array(cellW * cellH),
		};
		for (let y = 0; y < cellH; y++) {
			for (let x = 0; x < cellW; x++) {
				const gx = x0 + x;
				const gy = y0 + y;
				if (gx < width && gy < height && pixels[gy * stride + gx]! < 128) {
					bitmap.data[y * cellW + x] = 1;
				}
			}
		}
		const cropped = cropBitmap(bitmap);
		if (!cropped) return;
		const absBottomEdge = y0 + cropped.maxY + 1;
		const baseline = baselines[i]!;
		const penX = x0 + 12;
		const absLeft = x0 + cropped.minX;
		const advance = font.advanceGlyph(font.encodeCharacter(char));
		templates.push({
			char,
			style,
			norm: normalizeBitmap(cropped.bitmap),
			wRatio: cropped.bitmap.w / 72,
			hRatio: cropped.bitmap.h / 72,
			bRatio: (absBottomEdge - baseline) / 72,
			advanceRatio: advance,
			leftBearingRatio: (absLeft - penX) / 72,
		});
	});
	pixmap.destroy();
	return templates;
};

let cachedTemplates: Template[] | null = null;
const getTemplates = () => {
	if (!cachedTemplates) {
		cachedTemplates = [
			...renderAtlas("Helvetica", "R"),
			...renderAtlas("Helvetica-Bold", "B"),
		];
	}
	return cachedTemplates;
};

const keyInfos = new Map<string, KeyInfo>();

const getKeyInfo = (bitmap: Bitmap): KeyInfo => {
	// key is computed by caller, but keep this helper focused on classification
	const cropped = cropBitmap(bitmap);
	if (!cropped) {
		return { w: 0, h: 0, top: [] };
	}
	const norm = normalizeBitmap(cropped.bitmap);
	const templates = getTemplates();
	const bestPerChar = new Map<
		string,
		{ ti: number; sim: number; char: string }
	>();
	templates.forEach((template, ti) => {
		const sim = similarity(norm, template.norm);
		const prev = bestPerChar.get(template.char);
		if (!prev || sim > prev.sim) {
			bestPerChar.set(template.char, {
				ti,
				sim,
				char: template.char,
			});
		}
	});
	const top = [...bestPerChar.values()]
		.sort((a, b) => b.sim - a.sim)
		.slice(0, 18);
	return { w: cropped.bitmap.w, h: cropped.bitmap.h, top };
};

type ExtractedPage = {
	glyphs: Glyph[];
	pxPerPt: number;
};

const extractGlyphs = (page: mupdf.Page): ExtractedPage => {
	const glyphs: Glyph[] = [];
	const scales: number[] = [];
	page.toStructuredText("preserve-images").walk({
		onImageBlock(_bbox, transform, image) {
			if (!image.getImageMask() || image.getBitsPerComponent() !== 1) return;
			const nativeW = image.getWidth();
			const nativeH = image.getHeight();
			if (nativeW > 100 || nativeH > 100) return;
			const pixmap = image.toPixmap();
			const pixW = pixmap.getWidth();
			const pixH = pixmap.getHeight();
			const stride = pixmap.getStride();
			const comps = pixmap.getNumberOfComponents();
			const pixels = pixmap.getPixels();
			const bitmap: Bitmap = {
				w: pixW,
				h: pixH,
				data: new Uint8Array(pixW * pixH),
			};
			let minX = pixW;
			let minY = pixH;
			let maxX = -1;
			let maxY = -1;
			for (let y = 0; y < pixH; y++) {
				for (let x = 0; x < pixW; x++) {
					const value = pixels[y * stride + x * comps]!;
					if (value <= 128) continue;
					bitmap.data[y * pixW + x] = 1;
					if (x < minX) minX = x;
					if (x > maxX) maxX = x;
					if (y < minY) minY = y;
					if (y > maxY) maxY = y;
				}
			}
			pixmap.destroy();
			if (maxX < 0) return;

			const x = transform[4];
			const topY = transform[5];
			const displayW = transform[0];
			const displayH = transform[3];
			if (displayW <= 0 || displayH <= 0) return;
			scales.push(pixH / displayH);

			const cropW = maxX - minX + 1;
			const cropH = maxY - minY + 1;
			const croppedData = new Uint8Array(cropW * cropH);
			for (let y = 0; y < cropH; y++) {
				for (let xx = 0; xx < cropW; xx++) {
					croppedData[y * cropW + xx] =
						bitmap.data[(y + minY) * pixW + xx + minX]!;
				}
			}
			const key = `${cropW}x${cropH}:${Buffer.from(croppedData).toString("base64")}`;
			if (!keyInfos.has(key)) {
				keyInfos.set(key, getKeyInfo(bitmap));
			}
			const bottomPaddingPx = pixH - 1 - maxY;
			const inkBottomY = topY + displayH - bottomPaddingPx * (displayH / pixH);
			const ptPerPxX = displayW / pixW;
			glyphs.push({
				inkLeft: x + minX * ptPerPxX,
				inkRight: x + (maxX + 1) * ptPerPxX,
				boxBottom: topY + displayH,
				heightPt: displayH,
				inkBottomY,
				key,
			});
		},
	});
	const sortedScales = [...scales].sort((a, b) => a - b);
	const pxPerPt = sortedScales[Math.floor(sortedScales.length / 2)] ?? 300 / 72;
	return { glyphs, pxPerPt };
};

type ClassifiedGlyph = Glyph & {
	char: string;
	fontSizePx: number;
	score: number;
	advanceRatio: number;
	leftBearingRatio: number;
};

const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const computeBaseline = (glyphs: Glyph[]) => {
	const sorted = [...glyphs].sort((a, b) => a.inkBottomY - b.inkBottomY);
	let bestCluster: number[] = [];
	let current: number[] = [];
	for (const glyph of sorted) {
		const last = current.at(-1);
		if (last !== undefined && glyph.inkBottomY - last > 0.4) {
			if (current.length > bestCluster.length) bestCluster = current;
			current = [];
		}
		current.push(glyph.inkBottomY);
	}
	if (current.length > bestCluster.length) bestCluster = current;
	const cluster = bestCluster.length
		? bestCluster
		: sorted.map((g) => g.inkBottomY);
	return cluster.reduce((sum, value) => sum + value, 0) / cluster.length;
};

const groupLines = (glyphs: Glyph[]) => {
	const sorted = [...glyphs].sort(
		(a, b) => a.boxBottom - b.boxBottom || a.inkLeft - b.inkLeft,
	);
	const lines: Array<{
		glyphs: Glyph[];
		baseline: number;
		maxHeight: number;
	}> = [];
	for (const glyph of sorted) {
		let matched:
			| { glyphs: Glyph[]; baseline: number; maxHeight: number }
			| undefined;
		for (let i = lines.length - 1; i >= 0; i--) {
			const line = lines[i]!;
			const tolerance = Math.max(
				2.6,
				0.45 * Math.max(glyph.heightPt, line.maxHeight),
			);
			if (Math.abs(glyph.boxBottom - line.baseline) <= tolerance) {
				matched = line;
				break;
			}
		}
		if (matched) {
			matched.glyphs.push(glyph);
			if (glyph.heightPt > matched.maxHeight) {
				matched.maxHeight = glyph.heightPt;
			}
			matched.baseline = median(matched.glyphs.map((item) => item.boxBottom));
		} else {
			lines.push({
				glyphs: [glyph],
				baseline: glyph.boxBottom,
				maxHeight: glyph.heightPt,
			});
		}
	}
	return lines;
};

const classifyGlyphGroup = (
	lineGlyphs: Glyph[],
	pxPerPt: number,
	templates: Template[],
): ClassifiedGlyph[] => {
	const baselineY = computeBaseline(lineGlyphs);
	const items = lineGlyphs.map((glyph) => {
		const info = keyInfos.get(glyph.key)!;
		const bottomPx = (glyph.inkBottomY - baselineY) * pxPerPt;
		return { glyph, info, bottomPx };
	});

	let bestScore = -Infinity;
	let bestEmPx = MIN_EM_PX;
	const scoresByItem: Float32Array[] = [];
	for (const item of items) {
		const scores = new Float32Array(NUM_EM_STEPS);
		for (let si = 0; si < NUM_EM_STEPS; si++) {
			const em = MIN_EM_PX + si * EM_STEP;
			let maxScore = -Infinity;
			for (const candidate of item.info.top) {
				const template = templates[candidate.ti]!;
				const errW = item.info.w / em - template.wRatio;
				const errH = item.info.h / em - template.hRatio;
				const errB = item.bottomPx / em - template.bRatio;
				const score =
					candidate.sim -
					METRIC_WEIGHT * (errW * errW + errH * errH + errB * errB);
				if (score > maxScore) maxScore = score;
			}
			scores[si] = maxScore;
		}
		scoresByItem.push(scores);
	}
	for (let si = 0; si < NUM_EM_STEPS; si++) {
		let total = 0;
		for (const scores of scoresByItem) total += scores[si]!;
		if (total > bestScore) {
			bestScore = total;
			bestEmPx = MIN_EM_PX + si * EM_STEP;
		}
	}

	return items.map((item) => {
		let best = {
			char: "?",
			score: -Infinity,
			advanceRatio: 0.5,
			leftBearingRatio: 0.05,
		};
		for (const candidate of item.info.top) {
			const template = templates[candidate.ti]!;
			const errW = item.info.w / bestEmPx - template.wRatio;
			const errH = item.info.h / bestEmPx - template.hRatio;
			const errB = item.bottomPx / bestEmPx - template.bRatio;
			const score =
				candidate.sim -
				METRIC_WEIGHT * (errW * errW + errH * errH + errB * errB);
			if (score > best.score) {
				best = {
					char: candidate.char,
					score,
					advanceRatio: template.advanceRatio,
					leftBearingRatio: template.leftBearingRatio,
				};
			}
		}
		return {
			...item.glyph,
			char: best.char,
			fontSizePx: bestEmPx,
			score: best.score,
			advanceRatio: best.advanceRatio,
			leftBearingRatio: best.leftBearingRatio,
		};
	});
};

const classifyLine = (
	lineGlyphs: Glyph[],
	pxPerPt: number,
	templates: Template[],
): ClassifiedGlyph[] => {
	const sorted = [...lineGlyphs].sort((a, b) => a.inkLeft - b.inkLeft);
	const medianHeight = median(sorted.map((glyph) => glyph.heightPt));
	const columnGap = Math.max(18, medianHeight * 3);
	const groups: Glyph[][] = [];
	let current: Glyph[] = [];
	let previousRight = -Infinity;
	for (const glyph of sorted) {
		if (current.length && glyph.inkLeft - previousRight > columnGap) {
			groups.push(current);
			current = [];
		}
		current.push(glyph);
		previousRight = glyph.inkRight;
	}
	if (current.length) groups.push(current);
	return groups
		.flatMap((group) => classifyGlyphGroup(group, pxPerPt, templates))
		.sort((a, b) => a.inkLeft - b.inkLeft);
};

const buildSegments = (glyphs: ClassifiedGlyph[], pxPerPt: number) => {
	const sorted = [...glyphs].sort((a, b) => a.inkLeft - b.inkLeft);
	if (!sorted.length) return [];
	const emPt = median(sorted.map((g) => g.fontSizePx)) / pxPerPt;
	const spaceWidth = 0.278 * emPt;
	const baselineY = median(sorted.map((g) => g.inkBottomY));
	const segments: OcrSegment[] = [];
	let currentText = "";
	let segmentX = 0;
	let segmentRight = 0;
	let prev: ClassifiedGlyph | undefined;

	const flush = () => {
		const text = currentText.trim();
		if (!text) return;
		segments.push({
			x: segmentX,
			right: segmentRight,
			y: baselineY,
			text,
			fontSize: emPt,
		});
		currentText = "";
	};

	for (const glyph of sorted) {
		if (prev) {
			const expectedDelta =
				(prev.advanceRatio - prev.leftBearingRatio + glyph.leftBearingRatio) *
				emPt;
			const residual = glyph.inkLeft - prev.inkLeft - expectedDelta;
			if (residual > spaceWidth * 2.2) {
				flush();
				segmentX = glyph.inkLeft;
			} else if (residual > spaceWidth * 0.45) {
				currentText += " ".repeat(
					Math.max(1, Math.min(3, Math.round(residual / spaceWidth))),
				);
			}
		}
		if (!currentText) segmentX = glyph.inkLeft;
		currentText += glyph.char;
		segmentRight = glyph.inkRight;
		prev = glyph;
	}
	flush();
	return segments;
};

const pageCache = new WeakMap<object, Map<number, OcrLine[]>>();

export const ocrPdfPage = (
	doc: mupdf.Document,
	pageIndex: number,
): OcrLine[] => {
	let pages = pageCache.get(doc);
	if (!pages) {
		pages = new Map();
		pageCache.set(doc, pages);
	}
	const cached = pages.get(pageIndex);
	if (cached) return cached;

	const page = doc.loadPage(pageIndex);
	const templates = getTemplates();
	const { glyphs, pxPerPt } = extractGlyphs(page);
	const lines: OcrLine[] = [];
	for (const line of groupLines(glyphs)) {
		const classified = classifyLine(line.glyphs, pxPerPt, templates);
		const segments = buildSegments(classified, pxPerPt);
		if (!segments.length) continue;
		lines.push({
			y: median(segments.map((segment) => segment.y)),
			segments,
		});
	}
	lines.sort((a, b) => a.y - b.y);
	pages.set(pageIndex, lines);
	return lines;
};

export const ocrLinesText = (lines: OcrLine[]) =>
	lines
		.map((line) => line.segments.map((segment) => segment.text).join("   "))
		.join("\n");
