const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { createRequire } = require('module');
const env = require('../../config/env');
const { AppError } = require('../../shared/utils/apiResponse');

const MAX_OPEN_PDFS = 4;
const TARGET_PAGE_WIDTH = 1100;
const PAGE_JPEG_QUALITY = 84;
const WATERMARK_JPEG_QUALITY = 82;
// Ignore older JPEGs rendered without the standard PDF font outlines.
const PAGE_RENDER_VERSION = 'v2';

let canvasLib = null;
let pdfjsModulePromise = null;

const pdfCache = new Map();
const pageRenderPromises = new Map();

function loadCanvasModule() {
  try {
    const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const pdfjsRequire = createRequire(path.join(pdfjsRoot, 'package.json'));
    return pdfjsRequire('@napi-rs/canvas');
  } catch (err) {
    return require('@napi-rs/canvas');
  }
}

function getCanvasLib() {
  if (!canvasLib) {
    canvasLib = loadCanvasModule();
    if (!globalThis.DOMMatrix) globalThis.DOMMatrix = canvasLib.DOMMatrix;
    if (!globalThis.Path2D) globalThis.Path2D = canvasLib.Path2D;
    if (!globalThis.ImageData) globalThis.ImageData = canvasLib.ImageData;
  }
  return canvasLib;
}

function getPdfjs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsModulePromise;
}

function resolvePdfPath(fileStorageKey) {
  const baseDir = path.resolve(env.storagePdfsDir);
  const safeKey = path.basename(String(fileStorageKey || ''));
  const resolved = path.resolve(baseDir, safeKey);
  if (!safeKey || !resolved.startsWith(baseDir)) {
    throw new AppError('Đường dẫn tệp PDF không hợp lệ', 400, 'INVALID_FILE_PATH');
  }
  return resolved;
}

function getPageDir(docId) {
  return path.join(path.resolve(env.storagePagesDir), String(docId));
}

function getPageFilePath(docId, pageNumber, fileHash = '') {
  const revision = fileHash ? '-' + fileHash.slice(0, 16) : '';
  return path.join(getPageDir(docId), `${PAGE_RENDER_VERSION}${revision}-page-${String(pageNumber).padStart(4, '0')}.jpg`);
}

function evictOldestPdf(keepKey) {
  let oldestKey = null;
  let oldestTime = Infinity;
  for (const [key, entry] of pdfCache.entries()) {
    if (key === keepKey) continue;
    if (entry.lastUsed < oldestTime) {
      oldestTime = entry.lastUsed;
      oldestKey = key;
    }
  }
  if (!oldestKey) return;
  const entry = pdfCache.get(oldestKey);
  pdfCache.delete(oldestKey);
  if (entry?.task && typeof entry.task.destroy === 'function') {
    Promise.resolve(entry.task.destroy()).catch(() => {});
  }
}

async function openPdf(doc) {
  const key = `${doc._id}:${doc.fileHashSha256 || ''}`;
  const existing = pdfCache.get(key);
  if (existing) {
    existing.lastUsed = Date.now();
    return existing.promise;
  }

  const filePath = resolvePdfPath(doc.fileStorageKey);
  if (!fs.existsSync(filePath)) {
    throw new AppError('Không tìm thấy tệp PDF gốc trên máy chủ', 404, 'PDF_FILE_NOT_FOUND');
  }

  const entry = { lastUsed: Date.now(), promise: null, task: null, pdf: null };
  entry.promise = (async () => {
    getCanvasLib();
    const pdfjs = await getPdfjs();
    const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const data = new Uint8Array(await fsp.readFile(filePath));
    const task = pdfjs.getDocument({
      data,
      cMapUrl: `${path.join(pdfjsRoot, 'cmaps')}${path.sep}`,
      cMapPacked: true,
      standardFontDataUrl: `${path.join(pdfjsRoot, 'standard_fonts')}${path.sep}`,
      // Node renders glyph outlines with disableFontFace. Load the bundled
      // standard fonts even when a PDF references Helvetica without embedding it.
      useSystemFonts: false,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
    });
    entry.task = task;
    const pdf = await task.promise;
    entry.pdf = pdf;
    return pdf;
  })();

  pdfCache.set(key, entry);
  if (pdfCache.size > MAX_OPEN_PDFS) {
    evictOldestPdf(key);
  }

  try {
    return await entry.promise;
  } catch (err) {
    pdfCache.delete(key);
    throw err;
  }
}

function computeRenderScale(baseViewport) {
  return Math.min(
    2.4,
    Math.max(1.1, TARGET_PAGE_WIDTH / Math.max(1, baseViewport.width))
  );
}

async function ensureBasePageImage(doc, pageNumber) {
  const filePath = getPageFilePath(doc._id, pageNumber, doc.fileHashSha256);
  if (fs.existsSync(filePath)) {
    const stat = await fsp.stat(filePath);
    if (stat.size > 0) return filePath;
  }

  const cacheKey = `${doc._id}:${doc.fileHashSha256}:${pageNumber}`;
  if (pageRenderPromises.has(cacheKey)) {
    return pageRenderPromises.get(cacheKey);
  }

  const renderPromise = (async () => {
    await fsp.mkdir(getPageDir(doc._id), { recursive: true });
    const pdf = await openPdf(doc);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
      throw new AppError('Trang tài liệu không tồn tại', 404, 'PAGE_NOT_FOUND');
    }

    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = computeRenderScale(baseViewport);
    const viewport = page.getViewport({ scale });
    const { createCanvas } = getCanvasLib();
    const canvas = createCanvas(
      Math.max(1, Math.ceil(viewport.width)),
      Math.max(1, Math.ceil(viewport.height))
    );
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const buffer = await canvas.encode('jpeg', PAGE_JPEG_QUALITY);
    await fsp.writeFile(filePath, buffer);
    if (typeof page.cleanup === 'function') page.cleanup();
    return filePath;
  })().finally(() => {
    pageRenderPromises.delete(cacheKey);
  });

  pageRenderPromises.set(cacheKey, renderPromise);
  return renderPromise;
}

function formatWatermarkTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function buildWatermarkContent(user, isPreviewOnly) {
  const timeText = formatWatermarkTime();
  if (!user) {
    return {
      primary: 'SmartLib AI - Xem trước',
      secondary: timeText,
    };
  }
  const identity = [user.fullName || 'Bạn đọc', user.studentCode || user.email || '']
    .filter(Boolean)
    .join(' - ');
  return {
    primary: identity,
    secondary: `SmartLib AI - ${timeText}`,
  };
}

function drawWatermark(ctx, width, height, { primary, secondary }) {
  ctx.save();
  ctx.fillStyle = '#385372';
  ctx.globalAlpha = 0.09;
  ctx.font = `600 ${Math.max(13, Math.round(width / 43))}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const y of [0.2, 0.5, 0.8]) {
    ctx.save();
    ctx.translate(width * 0.5, height * y);
    ctx.rotate(-Math.PI / 10);
    ctx.fillText(primary, 0, 0, width * 0.84);
    ctx.restore();
  }
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = '#475569';
  ctx.font = `500 ${Math.max(10, Math.round(width / 96))}px "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${primary} | ${secondary}`, 14, height - 10);
  ctx.restore();
}

async function extractPageTextLayout({ doc, pageNumber }) {
  const pdf = await openPdf(doc);
  if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pdf.numPages) {
    throw new AppError('Trang tài liệu không tồn tại', 404, 'PAGE_NOT_FOUND');
  }
  const pdfjs = await getPdfjs();
  const page = await pdf.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = computeRenderScale(baseViewport);
  const viewport = page.getViewport({ scale });
  const textContent = await page.getTextContent();
  const round = (val, digits = 2) => {
    const factor = 10 ** digits;
    return Math.round((Number(val) || 0) * factor) / factor;
  };

  const items = [];
  // PDF.js generally returns complete lines. Approximate word bounds using
  // font metrics scaled to the real width of each PDF text run.
  const metrics = getCanvasLib().createCanvas(1, 1).getContext('2d');
  metrics.font = '24px Calibri, Arial, sans-serif';
  for (const item of textContent?.items || []) {
    const str = typeof item?.str === 'string' ? item.str : '';
    if (!str.trim()) continue;
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || 10;
    const angle = Math.atan2(tx[1], tx[0]);
    const parts = str.match(/\S+|\s+/gu);
    const widths = parts.map(part => metrics.measureText(part).width);
    const ratio = Math.max(1, item.width * scale) / Math.max(1, widths.reduce((a, b) => a + b, 0));
    let offset = 0;
    parts.forEach((part, i) => {
      const width = widths[i] * ratio;
      if (part.trim()) {
        items.push({
          str: part,
          left: round(tx[4] + offset * Math.cos(angle)),
          top: round(tx[5] - fontHeight * 0.83 + offset * Math.sin(angle)),
          width: round(Math.max(1, width)),
          height: round(fontHeight),
          angle: round(angle, 4),
        });
      }
      offset += width;
    });
  }
  if (typeof page.cleanup === 'function') page.cleanup();

  return {
    baseWidth: Math.max(1, Math.ceil(viewport.width)),
    baseHeight: Math.max(1, Math.ceil(viewport.height)),
    items,
  };
}

async function renderWatermarkedPage({ doc, pageNumber, user, isPreviewOnly = false }) {
  const basePath = await ensureBasePageImage(doc, pageNumber);
  const { createCanvas, loadImage } = getCanvasLib();
  const baseImage = await loadImage(basePath);
  const canvas = createCanvas(baseImage.width, baseImage.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(baseImage, 0, 0, canvas.width, canvas.height);

  const watermark = buildWatermarkContent(user, isPreviewOnly);
  drawWatermark(ctx, canvas.width, canvas.height, watermark, isPreviewOnly);

  return canvas.encode('jpeg', WATERMARK_JPEG_QUALITY);
}

async function clearDocumentPageCache(docId) {
  const dir = getPageDir(docId);
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  for (const [key, entry] of pdfCache) {
    if (!key.startsWith(`${docId}:`)) continue;
    pdfCache.delete(key);
    if (entry.task && typeof entry.task.destroy === 'function') {
      Promise.resolve(entry.task.destroy()).catch(() => {});
    }
  }
}

module.exports = {
  renderWatermarkedPage,
  extractPageTextLayout,
  clearDocumentPageCache,
  getPageFilePath,
};
