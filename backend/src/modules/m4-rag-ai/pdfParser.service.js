const fs = require('fs');

let pdfjsPromise = null;

async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsPromise;
}

const ROMAN_RE = /^(?=[ivxlcdm]+$)m{0,4}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;

/**
 * Reconstruct readable lines from pdf.js text items using (x, y) coordinates.
 */
function buildLinesFromTextItems(items = [], pageHeight = 800) {
  const positioned = items
    .map((item) => {
      const str = typeof item.str === 'string' ? item.str : '';
      const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
      return {
        str,
        x: Number(transform[4]) || 0,
        y: Number(transform[5]) || 0,
        hasEOL: Boolean(item.hasEOL),
      };
    })
    .filter((item) => item.str.trim().length > 0 || item.hasEOL);

  // Group into lines by approximate Y coordinate (within 3pt tolerance)
  const lines = [];
  for (const item of positioned) {
    if (!item.str.trim()) continue;
    let line = lines.find((l) => Math.abs(l.y - item.y) <= 3);
    if (!line) {
      line = { y: item.y, items: [] };
      lines.push(line);
    }
    line.items.push(item);
  }

  // Top-to-bottom (higher Y first in PDF coordinates), left-to-right within each line
  lines.sort((a, b) => b.y - a.y);

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    const text = line.items
      .map((i) => i.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      text,
      y: line.y,
      isHeaderOrFooter: line.y <= pageHeight * 0.14 || line.y >= pageHeight * 0.88,
    };
  });
}

/**
 * Parse a printed page label candidate from header/footer text.
 */
function parsePageLabelCandidate(raw = '') {
  const cleaned = String(raw || '')
    .replace(/[|•·\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 32) return '';

  // Match "Trang 12", "Page iv", "Trang iv / 120", "- 12 -", "12"
  const explicitMatch = cleaned.match(
    /^(?:trang|page|p\.?)\s*([ivxlcdm]+|\d+)(?:\s*(?:\/|of|trên)\s*\d+)?$/i
  );
  if (explicitMatch) {
    const val = explicitMatch[1];
    if (/^\d+$/.test(val)) return String(Number(val));
    if (ROMAN_RE.test(val)) return val.toLowerCase();
  }

  const dashMatch = cleaned.match(/^[-–—\s]*([ivxlcdm]+|\d{1,4})[-–—\s]*$/i);
  if (dashMatch) {
    const val = dashMatch[1];
    if (/^\d+$/.test(val) && Number(val) > 0 && Number(val) < 5000) {
      return String(Number(val));
    }
    if (ROMAN_RE.test(val) && val.length <= 7) {
      return val.toLowerCase();
    }
  }

  const fractionMatch = cleaned.match(/^(\d{1,4})\s*\/\s*\d{1,4}$/);
  if (fractionMatch) {
    return String(Number(fractionMatch[1]));
  }

  return '';
}

const HEADING_START_RE =
  /^(?:chương|chuong|chapter|phần|phan|bài|bai|tuần|tuan|week|hình|hinh|bảng|bang|mục|muc|\d+(?:\.\d+)*[.)]\s|\(\d+\)\s)/i;

const BLOCK_START_RE =
  /^(?:chương|chuong|chapter|phần|phan|bài|bai|tuần|tuan|week|hình|hinh|bảng|bang|mục|muc|\d+(?:\.\d+)*[.)]\s|\(\d+\)\s|[-•*–—]\s)/i;

function normalizeEdgeKey(text = '') {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isStandalonePageNumberLine(text = '') {
  return Boolean(parsePageLabelCandidate(text));
}

/**
 * Identify running headers/footers that repeat identically in the top/bottom edge across multiple pages.
 */
function detectRepeatingEdgeLines(rawPages = []) {
  const totalPages = rawPages.length;
  if (totalPages < 2) return new Set();

  const edgeCounts = new Map();
  for (const p of rawPages) {
    const lines = p.positionedLines || [];
    if (lines.length === 0) continue;
    const seenOnPage = new Set();
    lines.forEach((line, idx) => {
      const isEdge =
        line.isHeaderOrFooter || idx === 0 || idx === lines.length - 1;
      if (!isEdge) return;
      const key = normalizeEdgeKey(line.text);
      if (!key || key.length > 140) return;
      if (!seenOnPage.has(key)) {
        seenOnPage.add(key);
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
      }
    });
  }

  const minPages = totalPages >= 4 ? Math.max(3, Math.ceil(totalPages * 0.45)) : 2;
  const repeating = new Set();
  for (const [key, count] of edgeCounts.entries()) {
    if (count >= minPages) {
      repeating.add(key);
    }
  }
  return repeating;
}

/**
 * Reconstruct clean paragraphs by joining wrapped lines while keeping headings, bullets, and paragraph breaks intact.
 */
function joinWrappedBodyLines(bodyLines = []) {
  if (!Array.isArray(bodyLines) || bodyLines.length === 0) return '';
  if (bodyLines.length === 1) return bodyLines[0].text;

  // Estimate typical intra-paragraph line spacing via lower-half median gap
  const positiveGaps = [];
  for (let i = 1; i < bodyLines.length; i += 1) {
    const gap = bodyLines[i - 1].y - bodyLines[i].y;
    if (gap > 2 && gap < 80) {
      positiveGaps.push(gap);
    }
  }
  positiveGaps.sort((a, b) => a - b);
  const baseLineGap =
    positiveGaps.length > 0
      ? positiveGaps[Math.floor(positiveGaps.length * 0.4)]
      : 16;

  const paragraphs = [];
  let current = bodyLines[0].text;

  for (let i = 1; i < bodyLines.length; i += 1) {
    const prev = bodyLines[i - 1];
    const curr = bodyLines[i];
    const gap = prev.y - curr.y;

    const prevText = prev.text.trim();
    const currText = curr.text.trim();
    const isLargeGap = baseLineGap > 0 && gap > baseLineGap * 1.45;
    const currStartsBlock = BLOCK_START_RE.test(currText);
    const currStartsLowercase = /^[a-zà-ỹ]/.test(currText);
    const prevIsBulletItem = /^[-•*–—]\s/.test(prevText);
    const prevLooksLikeHeading =
      !prevIsBulletItem &&
      !currStartsLowercase &&
      prevText.length <= 90 &&
      !/[.!?,;:]$/.test(prevText) &&
      (HEADING_START_RE.test(prevText) ||
        (prevText === prevText.toUpperCase() && /[A-ZÀ-Ỹ]/.test(prevText)) ||
        (/^[A-ZÀ-Ỹ0-9][^.!?,;]*$/.test(prevText) && gap > baseLineGap * 1.15));
    const prevEndsSentenceAndNewHeading =
      /[.!?]$/.test(prevText) &&
      currText.length <= 80 &&
      !/[.!?]$/.test(currText) &&
      HEADING_START_RE.test(currText);
    const isTocDotted = /\.{3,}\s*[ivxlcdm\d]+\s*$/i.test(prevText) || /\.{3,}\s*[ivxlcdm\d]+\s*$/i.test(currText);

    if (isLargeGap || currStartsBlock || prevLooksLikeHeading || prevEndsSentenceAndNewHeading || isTocDotted) {
      paragraphs.push(current.trim());
      current = currText;
    } else if (/[A-Za-zÀ-ỹ]-$/.test(current) && /^[a-zà-ỹ]/.test(currText)) {
      current = `${current.slice(0, -1)}${currText}`;
    } else {
      current = `${current} ${currText}`;
    }
  }

  if (current.trim()) {
    paragraphs.push(current.trim());
  }

  return paragraphs.join('\n\n').trim();
}
function detectPrintedPageLabel(lines = [], nativeLabel = '') {
  // Check bottom-most and top-most header/footer lines first
  const edgeLines = [
    ...lines.filter((l) => l.isHeaderOrFooter).reverse(),
    ...lines.slice(-2).reverse(),
    ...lines.slice(0, 2),
  ];

  for (const line of edgeLines) {
    const candidate = parsePageLabelCandidate(line.text);
    if (candidate) {
      return candidate;
    }
  }

  if (nativeLabel && String(nativeLabel).trim()) {
    return String(nativeLabel).trim();
  }
  return '';
}

async function resolveOutlineDestPage(pdf, dest) {
  try {
    let resolvedDest = dest;
    if (typeof resolvedDest === 'string') {
      resolvedDest = await pdf.getDestination(resolvedDest);
    }
    if (!Array.isArray(resolvedDest) || !resolvedDest[0]) {
      return null;
    }
    const pageIndex = await pdf.getPageIndex(resolvedDest[0]);
    return Number.isInteger(pageIndex) ? pageIndex + 1 : null;
  } catch (err) {
    return null;
  }
}

/**
 * Extract page-by-page text (1-based physical pdfPageNumber + printedPageLabel) and PDF outline.
 */
async function extractPdfPagesAndOutline(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Không tìm thấy file PDF tại: ${filePath}`);
  }

  const buffer = await fs.promises.readFile(filePath);
  const data = new Uint8Array(buffer);
  const pdfjsLib = await getPdfJs();

  const loadingTask = pdfjsLib.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableWorker: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages || 0;
    const pageLabels = await pdf.getPageLabels().catch(() => null);
    const rawOutline = await pdf.getOutline().catch(() => null);

    const outlineChapters = [];
    if (Array.isArray(rawOutline) && rawOutline.length > 0) {
      for (const item of rawOutline) {
        const title = String(item?.title || '').trim();
        if (!title) continue;
        const pageNum = await resolveOutlineDestPage(pdf, item.dest);
        if (pageNum && pageNum >= 1 && pageNum <= pageCount) {
          outlineChapters.push({ title, pdfPageStart: pageNum });
        }
      }
    }

    const rawPages = [];
    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();
      const positionedLines = buildLinesFromTextItems(
        textContent?.items || [],
        viewport?.height || 800
      );
      const nativeLabel = Array.isArray(pageLabels) ? pageLabels[pageNum - 1] || '' : '';
      const printedPageLabel = detectPrintedPageLabel(positionedLines, nativeLabel);

      rawPages.push({
        pdfPageNumber: pageNum,
        printedPageLabel,
        positionedLines,
      });
    }

    const repeatingEdgeKeys = detectRepeatingEdgeLines(rawPages);

    const pages = rawPages.map((rp) => {
      const allLines = rp.positionedLines || [];
      const rawLines = allLines.map((l) => l.text).filter(Boolean);
      const rawText = rawLines.join('\n').trim();

      const bodyPositioned = allLines.filter((line, idx) => {
        const isEdge = line.isHeaderOrFooter || idx === 0 || idx === allLines.length - 1;
        if (isEdge && isStandalonePageNumberLine(line.text)) {
          return false;
        }
        if (isEdge && repeatingEdgeKeys.has(normalizeEdgeKey(line.text))) {
          return false;
        }
        return true;
      });

      const bodyLines = bodyPositioned.map((l) => l.text).filter(Boolean);
      const text = joinWrappedBodyLines(bodyPositioned);

      return {
        pdfPageNumber: rp.pdfPageNumber,
        printedPageLabel: rp.printedPageLabel,
        text,
        lines: bodyLines,
        rawLines,
        rawText,
      };
    });

    return {
      pageCount,
      pages,
      outlineChapters,
    };
  } finally {
    await pdf.destroy().catch(() => {});
    await loadingTask.destroy().catch(() => {});
  }
}

module.exports = {
  extractPdfPagesAndOutline,
  parsePageLabelCandidate,
};
