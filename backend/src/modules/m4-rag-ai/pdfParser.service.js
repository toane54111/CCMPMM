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

    const pages = [];
    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();
      const lines = buildLinesFromTextItems(textContent?.items || [], viewport?.height || 800);
      const nativeLabel = Array.isArray(pageLabels) ? pageLabels[pageNum - 1] || '' : '';
      const printedPageLabel = detectPrintedPageLabel(lines, nativeLabel);

      const text = lines
        .map((l) => l.text)
        .filter(Boolean)
        .join('\n')
        .trim();

      pages.push({
        pdfPageNumber: pageNum,
        printedPageLabel,
        text,
        lines: lines.map((l) => l.text),
      });
    }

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
