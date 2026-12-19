const fs = require('fs');
const path = require('path');
const env = require('../../config/env');
const { DigitalDocument, DocumentChunk, AiChapterCache } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { embedText, generateStructuredJson } = require('../../shared/services/aiProvider.service');
const { emitDocIngestionUpdated } = require('../../shared/services/socket.service');
const { extractPdfPagesAndOutline } = require('./pdfParser.service');

const TARGET_MIN_TOKENS = 500;
const TARGET_MAX_TOKENS = 700;
const OVERLAP_TOKENS = 100;

function estimateTokens(text = '') {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(words, Math.ceil(words * 1.35));
}

function resolvePdfFilePath(fileStorageKey = '') {
  if (path.isAbsolute(fileStorageKey)) {
    return fileStorageKey;
  }
  return path.join(env.storagePdfsDir, fileStorageKey);
}

/**
 * Deterministic regex fallback for chapter detection across page lines.
 */
function extractChaptersByRegex(pages = [], docTitle = '') {
  const headingRe =
    /^(?:chương|chuong|chapter|phần|phan|bài|bai|module|unit)\s+(\d+|[IVXLCDM]+)\b(?:\s*[:.\-–]\s*|\s+)?(.*)$/i;

  const detected = [];
  const seenTitles = new Set();

  for (const page of pages) {
    const lines = Array.isArray(page.lines) && page.lines.length > 0
      ? page.lines
      : String(page.text || '').split(/\r?\n/);

    // Skip pages that look predominantly like a Table of Contents page
    const fullLower = String(page.text || '').toLowerCase();
    const looksLikeTocPage =
      /\b(mục lục|muc luc|table of contents|contents)\b/i.test(fullLower) &&
      lines.filter((l) => /\.{2,}\s*\d+\s*$/.test(l)).length >= 2;

    if (looksLikeTocPage) {
      continue;
    }

    for (const rawLine of lines.slice(0, 12)) {
      const line = String(rawLine || '').trim();
      if (!line || line.length > 130) continue;
      // Exclude TOC dotted entries ending with page numbers
      if (/\.{2,}\s*\d+\s*$/.test(line)) continue;

      const match = line.match(headingRe);
      if (!match) continue;

      const normalizedKey = line.toLowerCase().replace(/\s+/g, ' ');
      if (seenTitles.has(normalizedKey)) continue;
      seenTitles.add(normalizedKey);

      detected.push({
        title: line,
        pdfPageStart: page.pdfPageNumber,
      });
      break;
    }
  }

  if (detected.length === 0) {
    return [
      {
        chapterIndex: 1,
        title: docTitle || 'Nội dung tài liệu',
        pdfPageStart: 1,
        pdfPageEnd: Math.max(1, pages.length),
      },
    ];
  }

  return normalizeChapters(detected, pages.length, docTitle);
}

function normalizeChapters(rawChapters = [], pageCount = 1, docTitle = '') {
  const safePageCount = Math.max(1, Number(pageCount) || 1);
  const sorted = (Array.isArray(rawChapters) ? rawChapters : [])
    .map((ch) => ({
      title: String(ch?.title || '').trim(),
      pdfPageStart: Math.min(safePageCount, Math.max(1, Number(ch?.pdfPageStart) || 1)),
    }))
    .filter((ch) => ch.title.length > 0)
    .sort((a, b) => a.pdfPageStart - b.pdfPageStart);

  // Deduplicate entries pointing to the same start page
  const deduped = [];
  for (const ch of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.pdfPageStart === ch.pdfPageStart) {
      continue;
    }
    deduped.push(ch);
  }

  if (deduped.length === 0) {
    return [
      {
        chapterIndex: 1,
        title: docTitle || 'Nội dung tài liệu',
        pdfPageStart: 1,
        pdfPageEnd: safePageCount,
      },
    ];
  }

  return deduped.map((ch, idx) => {
    const next = deduped[idx + 1];
    const pdfPageEnd = next
      ? Math.max(ch.pdfPageStart, next.pdfPageStart - 1)
      : safePageCount;

    return {
      chapterIndex: idx + 1,
      title: ch.title,
      pdfPageStart: ch.pdfPageStart,
      pdfPageEnd: Math.min(safePageCount, pdfPageEnd),
    };
  });
}

async function detectChapters({ doc, pages, outlineChapters }) {
  const pageCount = Math.max(1, pages.length);

  if (Array.isArray(outlineChapters) && outlineChapters.length > 0) {
    return normalizeChapters(outlineChapters, pageCount, doc.title);
  }

  const regexChapters = extractChaptersByRegex(pages, doc.title);
  const first15Text = pages
    .slice(0, 15)
    .map((p) => `[Trang PDF ${p.pdfPageNumber}${p.printedPageLabel ? ` | In: ${p.printedPageLabel}` : ''}]\n${p.text}`)
    .join('\n\n---\n\n')
    .slice(0, 16000);

  const schema = {
    type: 'OBJECT',
    properties: {
      chapters: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            title: { type: 'STRING' },
            pdfPageStart: { type: 'INTEGER' },
          },
          required: ['title', 'pdfPageStart'],
        },
      },
    },
    required: ['chapters'],
  };

  const aiResult = await generateStructuredJson({
    systemPrompt:
      'Bạn là chuyên gia cấu trúc mục lục giáo trình PDF. Hãy trích xuất danh sách các chương chính dựa vào số trang PDF vật lý [Trang PDF X] được cung cấp. Không bịa số trang ngoài phạm vi tài liệu.',
    userPrompt: `Tài liệu: "${doc.title}" (tổng ${pageCount} trang PDF).\nDữ liệu 15 trang đầu:\n${first15Text}`,
    schema,
    fallbackFn: () => ({ chapters: regexChapters }),
  });

  const candidateChapters = Array.isArray(aiResult?.chapters) && aiResult.chapters.length > 0
    ? aiResult.chapters
    : regexChapters;

  // Prefer regexChapters if AI returned a single fallback chapter while regex found multiple actual body chapters
  if (candidateChapters.length <= 1 && regexChapters.length > 1) {
    return regexChapters;
  }

  return normalizeChapters(candidateChapters, pageCount, doc.title);
}

function findChapterIndexForPage(pdfPageNumber, chapters = []) {
  for (const ch of chapters) {
    if (pdfPageNumber >= ch.pdfPageStart && pdfPageNumber <= ch.pdfPageEnd) {
      return ch.chapterIndex;
    }
  }
  return 0;
}

function splitPageIntoSegments(page) {
  const rawText = String(page.text || '').trim();
  if (!rawText) return [];

  const paragraphs = rawText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const segments = [];
  const sourceBlocks = paragraphs.length > 0 ? paragraphs : [rawText];

  for (const block of sourceBlocks) {
    if (estimateTokens(block) <= TARGET_MAX_TOKENS) {
      segments.push({
        text: block,
        pdfPageNumber: page.pdfPageNumber,
        printedPageLabel: page.printedPageLabel || '',
      });
      continue;
    }

    // Split oversized page blocks by sentences/words to stay within chunk window
    const sentences = block.split(/(?<=[.!?])\s+/).filter(Boolean);
    let current = '';
    for (const sentence of sentences) {
      const candidate = current ? `${current} ${sentence}` : sentence;
      if (estimateTokens(candidate) > TARGET_MAX_TOKENS && current) {
        segments.push({
          text: current.trim(),
          pdfPageNumber: page.pdfPageNumber,
          printedPageLabel: page.printedPageLabel || '',
        });
        current = sentence;
      } else {
        current = candidate;
      }
    }
    if (current.trim()) {
      segments.push({
        text: current.trim(),
        pdfPageNumber: page.pdfPageNumber,
        printedPageLabel: page.printedPageLabel || '',
      });
    }
  }

  return segments;
}

function buildOverlapPrefix(text = '', overlapTokens = OVERLAP_TOKENS) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 10) return '';
  const wordLimit = Math.max(20, Math.round(overlapTokens / 1.35));
  return words.slice(-wordLimit).join(' ');
}

/**
 * Page-aware chunking (~500-700 tokens, ~100 token overlap) respecting chapter boundaries.
 */
function chunkPagesAware({ pages = [], chapters = [], docTitle = '' }) {
  const groupedByChapter = new Map();

  for (const page of pages) {
    if (!page.text || !page.text.trim()) continue;
    const chapterIndex = findChapterIndexForPage(page.pdfPageNumber, chapters);
    if (!groupedByChapter.has(chapterIndex)) {
      groupedByChapter.set(chapterIndex, []);
    }
    groupedByChapter.get(chapterIndex).push(page);
  }

  const chunks = [];
  let chunkIndex = 0;

  const sortedChapterKeys = Array.from(groupedByChapter.keys()).sort((a, b) => a - b);

  for (const chapterIndex of sortedChapterKeys) {
    const chapterPages = groupedByChapter.get(chapterIndex);
    const allSegments = chapterPages.flatMap(splitPageIntoSegments);
    if (allSegments.length === 0) continue;

    let currentSegments = [];
    let currentTokens = 0;
    let overlapText = '';
    let overlapPage = null;
    let overlapPrinted = '';

    const flushChunk = () => {
      if (currentSegments.length === 0) return;

      const bodyText = currentSegments.map((s) => s.text).join('\n\n').trim();
      const content = overlapText ? `${overlapText}\n\n${bodyText}` : bodyText;
      const pdfPageStart = currentSegments[0].pdfPageNumber;
      const pdfPageEnd = currentSegments[currentSegments.length - 1].pdfPageNumber;
      const startLabel = currentSegments[0].printedPageLabel || '';
      const endLabel = currentSegments[currentSegments.length - 1].printedPageLabel || '';
      const printedPageLabel =
        startLabel && endLabel && startLabel !== endLabel
          ? `${startLabel}-${endLabel}`
          : startLabel || endLabel || (overlapPage === pdfPageStart ? overlapPrinted : '');

      chunks.push({
        chapterIndex,
        chunkIndex,
        pdfPageStart,
        pdfPageEnd,
        printedPageLabel,
        content,
        tokenEstimate: estimateTokens(content),
      });
      chunkIndex += 1;

      overlapText = buildOverlapPrefix(bodyText, OVERLAP_TOKENS);
      overlapPage = pdfPageEnd;
      overlapPrinted = endLabel;
      currentSegments = [];
      currentTokens = 0;
    };

    for (const seg of allSegments) {
      const segTokens = estimateTokens(seg.text);
      const effectiveOverlap = overlapText ? estimateTokens(overlapText) : 0;

      if (
        currentSegments.length > 0 &&
        currentTokens + segTokens + effectiveOverlap > TARGET_MAX_TOKENS &&
        currentTokens >= TARGET_MIN_TOKENS * 0.55
      ) {
        flushChunk();
      }

      currentSegments.push(seg);
      currentTokens += segTokens;

      if (currentTokens >= TARGET_MAX_TOKENS) {
        flushChunk();
      }
    }

    flushChunk();
  }

  if (chunks.length === 0) {
    const fallbackContent = docTitle
      ? `Tài liệu: ${docTitle}. Không có văn bản trích xuất được từ tệp PDF.`
      : 'Tài liệu PDF chưa có văn bản trích xuất được.';
    chunks.push({
      chapterIndex: chapters[0]?.chapterIndex || 1,
      chunkIndex: 0,
      pdfPageStart: 1,
      pdfPageEnd: Math.max(1, pages.length),
      printedPageLabel: pages[0]?.printedPageLabel || '',
      content: fallbackContent,
      tokenEstimate: estimateTokens(fallbackContent),
    });
  }

  return chunks;
}

async function embedChunksInBatches(chunks = [], batchSize = 5) {
  const results = [];
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const embeddedBatch = await Promise.all(
      batch.map(async (chunk) => ({
        ...chunk,
        embedding: await embedText(chunk.content),
      }))
    );
    results.push(...embeddedBatch);
  }
  return results;
}

async function runIngestionPipeline(documentId) {
  const doc = await DigitalDocument.findById(documentId);
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }

  await DigitalDocument.updateOne(
    { _id: doc._id },
    { $set: { ingestionStatus: 'PROCESSING', ingestionError: '' } }
  );

  emitDocIngestionUpdated({
    documentId: String(doc._id),
    ingestionStatus: 'PROCESSING',
    pageCount: doc.pageCount || 0,
    chaptersCount: doc.chapters?.length || 0,
  });

  try {
    const filePath = resolvePdfFilePath(doc.fileStorageKey);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Tệp PDF không tồn tại trên ổ đĩa: ${filePath}`);
    }

    const { pageCount, pages, outlineChapters } = await extractPdfPagesAndOutline(filePath);
    const emptyPageCount = pages.filter((p) => String(p.text || '').trim().length < 15).length;
    const textCoverageRatio =
      pageCount > 0 ? Number((Math.max(0, pageCount - emptyPageCount) / pageCount).toFixed(2)) : 0;
    const isLikelyScannedPdf = pageCount > 0 && textCoverageRatio < 0.25;
    const warningMessage = isLikelyScannedPdf
      ? 'Tài liệu có tỷ lệ văn bản trích xuất thấp (nghi ngờ PDF bản scan ảnh). Trợ lý AI có thể bị giới hạn ngữ cảnh.'
      : '';
    const qualityDiagnostics = {
      textCoverageRatio,
      emptyPageCount,
      isLikelyScannedPdf,
      warningMessage,
    };

    const chapters = await detectChapters({ doc, pages, outlineChapters });
    const rawChunks = chunkPagesAware({ pages, chapters, docTitle: doc.title });
    const embeddedChunks = await embedChunksInBatches(rawChunks, 5);

    const chunkDocs = embeddedChunks.map((c) => ({
      documentId: doc._id,
      chapterIndex: c.chapterIndex,
      chunkIndex: c.chunkIndex,
      pdfPageStart: c.pdfPageStart,
      pdfPageEnd: c.pdfPageEnd,
      printedPageLabel: c.printedPageLabel || '',
      content: c.content,
      tokenEstimate: c.tokenEstimate,
      embedding: c.embedding,
    }));

    await DocumentChunk.deleteMany({ documentId: doc._id });
    if (chunkDocs.length > 0) {
      await DocumentChunk.insertMany(chunkDocs);
    }
    await AiChapterCache.deleteMany({ documentId: doc._id });

    const summarySeed = [
      doc.title,
      ...(doc.authors || []),
      doc.category,
      doc.description,
      chapters.map((c) => c.title).join('; '),
      rawChunks.slice(0, 2).map((c) => c.content).join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000);

    const docEmbedding = await embedText(summarySeed);

    const updatedDoc = await DigitalDocument.findByIdAndUpdate(
      doc._id,
      {
        $set: {
          pageCount,
          chapters,
          embedding: docEmbedding,
          qualityDiagnostics,
          ingestionStatus: 'READY',
          ingestionError: '',
        },
      },
      { new: true }
    );

    emitDocIngestionUpdated({
      documentId: String(doc._id),
      ingestionStatus: 'READY',
      pageCount,
      chaptersCount: chapters.length,
    });

    return {
      document: updatedDoc,
      pageCount,
      chaptersCount: chapters.length,
      chunksCount: chunkDocs.length,
      qualityDiagnostics,
    };
  } catch (err) {
    await DigitalDocument.updateOne(
      { _id: doc._id },
      {
        $set: {
          ingestionStatus: 'FAILED',
          ingestionError: err.message || 'Lỗi bóc tách PDF',
        },
      }
    );

    emitDocIngestionUpdated({
      documentId: String(doc._id),
      ingestionStatus: 'FAILED',
      pageCount: doc.pageCount || 0,
      chaptersCount: doc.chapters?.length || 0,
      error: err.message,
    });

    throw err;
  }
}

/**
 * Trigger PDF ingestion pipeline (synchronously if sync=true, or in background).
 */
async function triggerDocumentIngestion(documentId, { sync = false } = {}) {
  if (sync) {
    return runIngestionPipeline(documentId);
  }

  await DigitalDocument.updateOne(
    { _id: documentId },
    { $set: { ingestionStatus: 'PROCESSING', ingestionError: '' } }
  );

  setImmediate(() => {
    runIngestionPipeline(documentId).catch((err) => {
      console.error(`[M4 Ingestion] Failed for document ${documentId}:`, err.message);
    });
  });

  return {
    queued: true,
    documentId: String(documentId),
    ingestionStatus: 'PROCESSING',
  };
}

async function recoverStaleIngestions({ staleMs = 2 * 60 * 1000 } = {}) {
  const cutoff = new Date(Date.now() - Math.max(1000, Number(staleMs) || 120000));
  const staleDocs = await DigitalDocument.find({
    $or: [
      { ingestionStatus: 'PROCESSING', updatedAt: { $lt: cutoff } },
      { ingestionStatus: 'PENDING', updatedAt: { $lt: cutoff } },
    ],
  })
    .select('_id')
    .limit(50)
    .lean();

  for (const doc of staleDocs) {
    triggerDocumentIngestion(doc._id).catch((err) => {
      console.error(`[M4 Recovery] Failed for document ${doc._id}:`, err.message);
    });
  }
  return staleDocs.length;
}

module.exports = {
  triggerDocumentIngestion,
  runIngestionPipeline,
  recoverStaleIngestions,
  extractChaptersByRegex,
  chunkPagesAware,
};
