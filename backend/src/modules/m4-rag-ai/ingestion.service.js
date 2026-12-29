const fs = require('fs');
const path = require('path');
const env = require('../../config/env');
const { DigitalDocument, DocumentChunk, AiChapterCache } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const aiProvider = require('../../shared/services/aiProvider.service');
const {
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_DIM,
} = aiProvider;
const { emitDocIngestionUpdated } = require('../../shared/services/socket.service');
const { extractPdfPagesAndOutline } = require('./pdfParser.service');

const CURRENT_INDEX_VERSION = 2;
const CHUNK_STRATEGY = 'single-page-v2';
const TARGET_MIN_TOKENS = 420;
const TARGET_MAX_TOKENS = 650;
const OVERLAP_TOKENS = 80;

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

  const aiResult = await aiProvider.generateStructuredJson({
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
 * Strict single-page chunking: every chunk stays strictly within ONE physical PDF page
 * (`pdfPageStart === pdfPageEnd`), overlap only happens within the same page,
 * and blank/scanned PDFs produce 0 chunks (never indexing synthetic error strings).
 */
function chunkPagesAware({ pages = [], chapters = [] }) {
  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const cleanText = String(page.text || '').trim();
    if (!cleanText) continue;

    const chapterIndex = findChapterIndexForPage(page.pdfPageNumber, chapters);
    const segments = splitPageIntoSegments(page);
    if (segments.length === 0) continue;

    let currentSegments = [];
    let currentTokens = 0;
    let overlapText = '';

    const flushChunk = () => {
      if (currentSegments.length === 0) return;

      const bodyText = currentSegments.map((s) => s.text).join('\n\n').trim();
      const content = overlapText ? `${overlapText}\n\n${bodyText}` : bodyText;

      chunks.push({
        chapterIndex,
        chunkIndex,
        pdfPageStart: page.pdfPageNumber,
        pdfPageEnd: page.pdfPageNumber,
        printedPageLabel: page.printedPageLabel || '',
        content,
        tokenEstimate: estimateTokens(content),
      });
      chunkIndex += 1;

      overlapText = buildOverlapPrefix(bodyText, OVERLAP_TOKENS);
      currentSegments = [];
      currentTokens = 0;
    };

    for (const seg of segments) {
      const segTokens = estimateTokens(seg.text);
      const effectiveOverlap = overlapText ? estimateTokens(overlapText) : 0;

      if (
        currentSegments.length > 0 &&
        currentTokens + segTokens + effectiveOverlap > TARGET_MAX_TOKENS &&
        currentTokens >= TARGET_MIN_TOKENS * 0.5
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

  return chunks;
}

async function embedChunksInBatches(chunks = [], batchSize = 5) {
  const results = [];
  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const embeddedBatch = await Promise.all(
      batch.map(async (chunk) => {
        const embRes = await aiProvider.embedTextWithMeta(chunk.content);
        return {
          ...chunk,
          embedding: embRes.vector,
          embeddingProvider: embRes.provider,
          embeddingModel: embRes.model,
          embeddingDimension: Array.isArray(embRes.vector) ? embRes.vector.length : embRes.dimensions,
          usedFallback: Boolean(embRes.usedFallback),
          fallbackReason: embRes.fallbackReason || '',
        };
      })
    );
    results.push(...embeddedBatch);
  }

  // G5: If Gemini produced partial results (some gemini, some local fallback), retry ONLY the failed chunks once
  const hasGemini = results.some((c) => c.embeddingProvider === 'gemini');
  const degradedIndices = results
    .map((c, idx) => (c.embeddingProvider !== 'gemini' && (hasGemini || c.usedFallback) ? idx : -1))
    .filter((idx) => idx >= 0);

  if (degradedIndices.length > 0 && hasGemini) {
    for (const idx of degradedIndices) {
      const retryRes = await aiProvider.embedTextWithMeta(results[idx].content);
      if (retryRes.provider === 'gemini' && Array.isArray(retryRes.vector) && retryRes.vector.length > 0) {
        results[idx] = {
          ...results[idx],
          embedding: retryRes.vector,
          embeddingProvider: retryRes.provider,
          embeddingModel: retryRes.model,
          embeddingDimension: retryRes.vector.length,
          usedFallback: false,
          fallbackReason: '',
        };
      }
    }
  }

  // Verify strict homogeneity across ALL chunks (same provider, model, and exact vector length > 0)
  const distinctSignatures = new Set(
    results.map((c) => `${c.embeddingProvider}|${c.embeddingModel}|${c.embeddingDimension}`)
  );
  const anyFallback = results.some((c) => c.usedFallback);
  const anyEmpty = results.some((c) => !Array.isArray(c.embedding) || c.embedding.length === 0);
  const geminiIntended = aiProvider.useGeminiEmbedding() || hasGemini || anyFallback;

  if (results.length === 0) {
    return {
      embeddedChunks: [],
      embeddingMeta: {
        provider: 'local',
        model: LOCAL_EMBEDDING_MODEL,
        dimensions: LOCAL_EMBEDDING_DIM,
        degradedFromGemini: false,
        degradedReason: '',
      },
    };
  }

  if (distinctSignatures.size === 1 && !anyEmpty) {
    const first = results[0];
    const degradedFromGemini = Boolean(geminiIntended && first.embeddingProvider !== 'gemini');
    return {
      embeddedChunks: results,
      embeddingMeta: {
        provider: first.embeddingProvider,
        model: first.embeddingModel,
        dimensions: first.embeddingDimension,
        degradedFromGemini,
        degradedReason: degradedFromGemini
          ? results.find((c) => c.fallbackReason)?.fallbackReason || 'GEMINI_EMBED_FALLBACK'
          : '',
      },
    };
  }

  // Partial/mixed dimensions detected: NEVER store mixed 256+3072 vectors in the same document!
  // Re-embed homogeneously with deterministic 256-dim local vectors and mark degradedFromGemini=true honestly.
  const firstFailureReason =
    results.find((c) => c.fallbackReason)?.fallbackReason ||
    'MIXED_OR_PARTIAL_GEMINI_EMBEDDING_FAILURE';
  const homogeneousLocal = results.map((c) => {
    const vec = aiProvider.buildDeterministicEmbedding(c.content);
    return {
      ...c,
      embedding: vec,
      embeddingProvider: 'local',
      embeddingModel: LOCAL_EMBEDDING_MODEL,
      embeddingDimension: vec.length,
      usedFallback: true,
    };
  });

  return {
    embeddedChunks: homogeneousLocal,
    embeddingMeta: {
      provider: 'local',
      model: LOCAL_EMBEDDING_MODEL,
      dimensions: LOCAL_EMBEDDING_DIM,
      degradedFromGemini: true,
      degradedReason: firstFailureReason,
    },
  };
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
    const totalExtractedChars = pages.reduce((sum, p) => sum + String(p.text || '').trim().length, 0);
    const hasExtractableText = totalExtractedChars >= 15;
    const isLikelyScannedPdf = pageCount > 0 && (textCoverageRatio < 0.25 || !hasExtractableText);
    const requiresOcr = !hasExtractableText;
    const warningMessage = requiresOcr
      ? 'Tài liệu PDF không có văn bản trích xuất được (PDF trắng hoặc ảnh scan). Bạn vẫn có thể đọc PDF, nhưng các chức năng AI cần xử lý OCR trước.'
      : isLikelyScannedPdf
        ? 'Tài liệu có tỷ lệ văn bản trích xuất thấp (nghi ngờ PDF bản scan ảnh). Trợ lý AI có thể bị giới hạn ngữ cảnh.'
        : '';
    const qualityDiagnostics = {
      textCoverageRatio,
      emptyPageCount,
      isLikelyScannedPdf,
      requiresOcr,
      warningMessage,
    };

    const chapters = hasExtractableText
      ? await detectChapters({ doc, pages, outlineChapters })
      : [];
    const rawChunks = hasExtractableText
      ? chunkPagesAware({ pages, chapters, docTitle: doc.title })
      : [];
    const { embeddedChunks: initialEmbeddedChunks, embeddingMeta: initialMeta } =
      await embedChunksInBatches(rawChunks, 5);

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

    let embeddedChunks = initialEmbeddedChunks;
    let embeddingMeta = { ...initialMeta };
    let docEmbRes = await aiProvider.embedTextWithMeta(summarySeed, { storedDimension: embeddingMeta.dimensions });

    // G5: Keep document-level embedding strictly aligned in provider/dimension with chunk embeddings!
    if (embeddedChunks.length > 0) {
      if (embeddingMeta.provider === 'gemini' && (docEmbRes.provider !== 'gemini' || docEmbRes.dimensions !== embeddingMeta.dimensions)) {
        // Retry summary embedding once before degrading whole document
        const retryDocEmb = await aiProvider.embedTextWithMeta(summarySeed);
        if (retryDocEmb.provider === 'gemini' && retryDocEmb.dimensions === embeddingMeta.dimensions) {
          docEmbRes = retryDocEmb;
        } else {
          // Degrade homogeneously to 256-dim local so doc & chunks never mix dimensions
          embeddedChunks = embeddedChunks.map((c) => {
            const vec = aiProvider.buildDeterministicEmbedding(c.content);
            return {
              ...c,
              embedding: vec,
              embeddingProvider: 'local',
              embeddingModel: LOCAL_EMBEDDING_MODEL,
              embeddingDimension: vec.length,
            };
          });
          const localDocVec = aiProvider.buildDeterministicEmbedding(summarySeed);
          docEmbRes = {
            vector: localDocVec,
            provider: 'local',
            model: LOCAL_EMBEDDING_MODEL,
            dimensions: localDocVec.length,
            usedFallback: true,
          };
          embeddingMeta = {
            provider: 'local',
            model: LOCAL_EMBEDDING_MODEL,
            dimensions: LOCAL_EMBEDDING_DIM,
            degradedFromGemini: true,
            degradedReason:
              retryDocEmb.fallbackReason || docEmbRes.fallbackReason || 'DOC_EMBEDDING_DEGRADED',
          };
        }
      } else if (embeddingMeta.provider === 'local' && docEmbRes.provider !== 'local') {
        const localDocVec = aiProvider.buildDeterministicEmbedding(summarySeed);
        docEmbRes = {
          vector: localDocVec,
          provider: 'local',
          model: LOCAL_EMBEDDING_MODEL,
          dimensions: localDocVec.length,
          usedFallback: Boolean(embeddingMeta.degradedFromGemini),
        };
      }
    }

    // G5: If re-indexing degraded from Gemini while the document ALREADY had a valid homogeneous v2 Gemini index, preserve existing good index!
    if (
      embeddingMeta.degradedFromGemini &&
      Number(doc.indexMetadata?.indexVersion || 0) >= CURRENT_INDEX_VERSION &&
      doc.indexMetadata?.embeddingProvider === 'gemini' &&
      !doc.indexMetadata?.degradedFromGemini
    ) {
      const existingChunkSummary = await DocumentChunk.aggregate([
        { $match: { documentId: doc._id } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            multiPage: { $sum: { $cond: [{ $ne: ['$pdfPageStart', '$pdfPageEnd'] }, 1, 0] } },
            dims: { $addToSet: { $size: { $ifNull: ['$embedding', []] } } },
            providers: { $addToSet: '$embeddingProvider' },
          },
        },
      ]);
      const summary = existingChunkSummary[0];
      const existingIsHealthyGemini =
        summary &&
        summary.count > 0 &&
        summary.multiPage === 0 &&
        summary.dims.length === 1 &&
        summary.dims[0] === Number(doc.indexMetadata.embeddingDimension) &&
        summary.providers.length === 1 &&
        summary.providers[0] === 'gemini';
      if (existingIsHealthyGemini) {
        const restoredDoc = await DigitalDocument.findByIdAndUpdate(
          doc._id,
          {
            $set: {
              ingestionStatus: 'READY',
              ingestionError: `Giữ nguyên chỉ mục Gemini tốt trước đó do lượt lập chỉ mục lại bị suy giảm (${embeddingMeta.degradedReason}).`,
            },
          },
          { new: true }
        );
        emitDocIngestionUpdated({
          documentId: String(doc._id),
          ingestionStatus: 'READY',
          pageCount: restoredDoc.pageCount,
          chaptersCount: restoredDoc.chapters?.length || 0,
        });
        return {
          document: restoredDoc,
          pageCount: restoredDoc.pageCount,
          chaptersCount: restoredDoc.chapters?.length || 0,
          chunksCount: summary.count,
          qualityDiagnostics: restoredDoc.qualityDiagnostics,
          indexMetadata: restoredDoc.indexMetadata,
          preservedPreviousIndex: true,
        };
      }
    }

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
      indexVersion: CURRENT_INDEX_VERSION,
      embeddingProvider: c.embeddingProvider || embeddingMeta.provider,
      embeddingModel: c.embeddingModel || embeddingMeta.model,
      embeddingDimension: c.embeddingDimension || embeddingMeta.dimensions,
    }));

    // Replace page chunks without modifying the reader's saved progress.
    await DocumentChunk.deleteMany({ documentId: doc._id });
    if (chunkDocs.length > 0) {
      await DocumentChunk.insertMany(chunkDocs);
    }
    await AiChapterCache.deleteMany({ documentId: doc._id });

    const nextIngestionStatus = chunkDocs.length > 0 ? 'READY' : 'NO_TEXT';
    const indexMetadata = {
      indexVersion: CURRENT_INDEX_VERSION,
      chunkStrategy: CHUNK_STRATEGY,
      embeddingProvider: chunkDocs.length > 0 ? embeddingMeta.provider : docEmbRes.provider,
      embeddingModel: chunkDocs.length > 0 ? embeddingMeta.model : docEmbRes.model,
      embeddingDimension: chunkDocs.length > 0 ? embeddingMeta.dimensions : docEmbRes.dimensions,
      degradedFromGemini: Boolean(embeddingMeta.degradedFromGemini),
      degradedReason: embeddingMeta.degradedReason || '',
      indexedAt: new Date(),
    };

    const updatedDoc = await DigitalDocument.findByIdAndUpdate(
      doc._id,
      {
        $set: {
          pageCount,
          chapters,
          embedding: docEmbRes.vector,
          qualityDiagnostics,
          indexMetadata,
          ingestionStatus: nextIngestionStatus,
          ingestionError: requiresOcr ? warningMessage : '',
        },
      },
      { new: true }
    );

    emitDocIngestionUpdated({
      documentId: String(doc._id),
      ingestionStatus: nextIngestionStatus,
      pageCount,
      chaptersCount: chapters.length,
    });

    return {
      document: updatedDoc,
      pageCount,
      chaptersCount: chapters.length,
      chunksCount: chunkDocs.length,
      qualityDiagnostics,
      indexMetadata,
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

// A manual re-index can arrive while the upload is still processing. Join the
// existing job rather than letting two writers replace the same numbered chunks.
const activeIngestions = new Map();
async function triggerDocumentIngestion(documentId, { sync = false } = {}) {
  const key = String(documentId);
  let job = activeIngestions.get(key);
  if (!job) {
    job = runIngestionPipeline(documentId).finally(() => activeIngestions.delete(key));
    activeIngestions.set(key, job);
    if (!sync) {
      job.catch(err => console.error(`[M4 Ingestion] Failed for document ${key}:`, err.message));
    }
  }
  if (sync) return job;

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
  recoverStaleIngestions,
  CURRENT_INDEX_VERSION,
  triggerDocumentIngestion,
  runIngestionPipeline,
  extractChaptersByRegex,
  chunkPagesAware,
};
