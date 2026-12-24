const crypto = require('crypto');
const {
  DigitalDocument,
  DocumentChunk,
  AiChapterCache,
  AiReadingSession,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { embedText, generateStructuredJson, isGeminiConfigured } = require('../../shared/services/aiProvider.service');
const {
  hybridRankChunks,
  computeKeywordScore,
  normalizeText,
  tokenize,
} = require('../../shared/services/vectorSearch.service');

const VIETNAMESE_STOPWORDS = new Set([
  'la', 'gi', 'nhu', 'the', 'nao', 'trong', 'tai', 'lieu', 'giao', 'trinh',
  'sach', 'giai', 'thich', 'cho', 'toi', 've', 'co', 'khong', 'cua', 'va',
  'cac', 'nhung', 'nay', 'do', 'duoc', 'mot', 'hai', 'ba', 'chuong', 'trang',
  'hay', 'neu', 'tom', 'tat', 'hoi', 'dap', 'bao', 'nhieu', 'sao', 'vi',
  'huong', 'dan', 'chi', 'tiet', 'cach', 'lam', 'hoat', 'dong', 'biet',
  'what', 'how', 'why', 'when', 'where', 'who', 'which', 'is', 'are', 'the',
  'and', 'for', 'with', 'about', 'explain', 'in', 'of', 'to', 'a', 'an',
]);

const SHORT_DOMAIN_TOKENS = new Set(['ai', 'os', 'db', 'io', 'qa', 'qc', 'ml', 'rr']);

function extractContentTokens(text = '') {
  return Array.from(
    new Set(
      tokenize(text).filter(
        (tok) => !VIETNAMESE_STOPWORDS.has(tok) && (tok.length >= 3 || SHORT_DOMAIN_TOKENS.has(tok))
      )
    )
  );
}

function computeContentOverlap(contentTokens = [], text = '') {
  if (!contentTokens || contentTokens.length === 0) {
    return { hits: 0, coverage: 0 };
  }
  const chunkTokenSet = new Set(tokenize(text));
  let hits = 0;
  for (const tok of contentTokens) {
    if (chunkTokenSet.has(tok)) hits += 1;
  }
  return {
    hits,
    coverage: hits / contentTokens.length,
  };
}

function isSummaryOrOverviewIntent(question = '') {
  const norm = normalizeText(question);
  if (!norm) return false;
  return /\b(tom tat|noi dung chinh|noi dung trong tam|trong tam|tong quan|khai niem quan trong|khai niem cot loi|muc tieu|gioi thieu|muc luc|chuong nay noi ve|sach nay noi ve|tai lieu nay noi ve|overview|summary|summarize|main points|key concepts)\b/.test(
    norm
  );
}

function isLikelyCrossLingualQuery(question = '', chunks = []) {
  const hasViQuery =
    /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
      question
    ) ||
    /\b(la gi|nhu the nao|tai sao|khai niem|muc tieu|trong tam|giai thich|tom tat|hoat dong)\b/i.test(
      normalizeText(question)
    );
  if (!hasViQuery || !Array.isArray(chunks) || chunks.length === 0) {
    return false;
  }
  const sample = chunks
    .slice(0, 6)
    .map((c) => c.content || '')
    .join(' ');
  // Use Vietnamese-unique diacritics (ă, đ, ơ, ư, tone hooks/dots) so European names (José, François, naïve) in English books don't falsely count as Vietnamese
  const viUniqueMatches =
    sample.match(/[ăắằẳẵặđơớờởỡợưứừửữựảẩẳẻểỉỏổởủửỷạậặẹệịọộợụựỵ]/gi) || [];
  return viUniqueMatches.length < 5;
}

function selectOverviewChunks(chunks = [], maxCount = 8) {
  if (!Array.isArray(chunks) || chunks.length <= maxCount) {
    return chunks || [];
  }
  const picked = [];
  const seenIds = new Set();
  const add = (c) => {
    if (c && !seenIds.has(String(c._id))) {
      seenIds.add(String(c._id));
      picked.push(c);
    }
  };
  add(chunks[0]);
  add(chunks[1]);
  const step = Math.max(1, Math.floor(chunks.length / (maxCount - 2)));
  for (let i = step; i < chunks.length && picked.length < maxCount; i += step) {
    add(chunks[i]);
  }
  return picked.slice(0, maxCount);
}

function splitSentences(text = '') {
  return String(text || '')
    .replace(/\r?\n+/g, '. ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        s.length >= 20 &&
        !/\.{3,}/.test(s) &&
        (s.match(/\b\d{1,3},\s*\d{1,3}\b/g) || []).length < 3
    );
}

function isBackOfBookIndexChunk(chunk, pageCount = 0, chapters = []) {
  if (!chunk) return false;
  const content = String(chunk.content || '');
  const matchedChap = Array.isArray(chapters)
    ? chapters.find((c) => Number(c.chapterIndex) === Number(chunk.chapterIndex))
    : null;
  if (matchedChap && /^(index|chi muc|muc tu)$/i.test(normalizeText(matchedChap.title))) {
    return true;
  }
  const nearEnd = Number(pageCount) >= 30 && Number(chunk.pdfPageStart) > Number(pageCount) - 20;
  const pageNumberPairs = (content.match(/\b\d{1,3},\s*\d{1,3}\b/g) || []).length;
  const termPageRefs = (content.match(/[A-Za-z]{3,}\s*,\s*\d{1,3}\b/g) || []).length;
  if (nearEnd && (pageNumberPairs >= 5 || termPageRefs >= 8)) {
    return true;
  }
  return pageNumberPairs >= 10 && termPageRefs >= 12;
}

function hasWholeNormalizedPhrase(haystackNorm = '', needleNorm = '') {
  if (!haystackNorm || !needleNorm) return false;
  const paddedHaystack = ` ${haystackNorm} `;
  const paddedNeedle = ` ${needleNorm} `;
  return paddedHaystack.includes(paddedNeedle);
}

function detectMentionedChapter(question = '', chapters = []) {
  if (!question || !Array.isArray(chapters) || chapters.length === 0) {
    return null;
  }
  const normQ = normalizeText(question);
  if (!normQ) return null;

  // 1. Match explicit chapter title (prefer longest title match first)
  const candidates = chapters
    .map((ch) => {
      const fullNorm = normalizeText(ch.title || '');
      const strippedNorm = normalizeText(
        String(ch.title || '').replace(
          /^(chuong|chapter|phan|part|appendix|phu luc)\s+[0-9ivxlcdm]+\s*[:.\-–]?\s*/i,
          ''
        )
      );
      return { ch, fullNorm, strippedNorm };
    })
    .sort((a, b) => b.fullNorm.length - a.fullNorm.length);

  for (const { ch, fullNorm, strippedNorm } of candidates) {
    if (fullNorm.length >= 4 && hasWholeNormalizedPhrase(normQ, fullNorm)) {
      return ch;
    }
    if (strippedNorm.length >= 5 && hasWholeNormalizedPhrase(normQ, strippedNorm)) {
      return ch;
    }
  }

  // 2. Match "chuong <num>" or "chapter <num>"
  const chapNumMatch = normQ.match(/\b(?:chuong|chapter)\s+(\d{1,2})\b/);
  if (chapNumMatch) {
    const numStr = chapNumMatch[1];
    const numVal = Number(numStr);
    const byTitleNum = chapters.find((ch) => {
      const tNorm = normalizeText(ch.title || '');
      return new RegExp(`^(?:chuong|chapter)\\s+0*${numStr}\\b`).test(tNorm);
    });
    if (byTitleNum) return byTitleNum;
    const byIdx = chapters.find((ch) => Number(ch.chapterIndex) === numVal);
    if (byIdx) return byIdx;
  }

  return null;
}

async function expandCrossLingualQuery(question = '', doc = null) {
  if (!isGeminiConfigured()) return null;
  const chapters = Array.isArray(doc?.chapters) ? doc.chapters : [];
  const chapterListText = chapters
    .slice(0, 30)
    .map((c) => `${c.chapterIndex}: ${c.title} (p.${c.pdfPageStart}-${c.pdfPageEnd})`)
    .join('\n');

  const schema = {
    type: 'OBJECT',
    properties: {
      englishKeywords: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
      matchedChapterIndex: { type: 'INTEGER' },
    },
    required: ['englishKeywords', 'matchedChapterIndex'],
  };

  try {
    const res = await generateStructuredJson({
      systemPrompt:
        'Translate the student question into 5-10 concise English academic search keywords/phrases matching the textbook terminology. If the question clearly targets a specific chapter in the provided chapter list, return its chapterIndex; otherwise return -1.',
      userPrompt: `Book: "${doc?.title || ''}"\nChapters:\n${chapterListText || '(none)'}\n\nStudent question: "${question}"`,
      schema,
      preferredModel: 'gemini-3.1-flash-lite',
      timeoutMs: 6500,
      fallbackFn: () => null,
    });
    if (!res || !res._aiModel) return null;
    const keywords = (Array.isArray(res.englishKeywords) ? res.englishKeywords : [])
      .map((k) => String(k || '').trim())
      .filter(Boolean)
      .slice(0, 12);
    const matchedIdx = Number.isInteger(res.matchedChapterIndex) ? res.matchedChapterIndex : -1;
    return {
      englishKeywords: keywords,
      matchedChapterIndex: matchedIdx >= 0 ? matchedIdx : null,
    };
  } catch (err) {
    return null;
  }
}

function clampPage(pageNum, minPage, maxPage) {
  const num = Number(pageNum);
  if (!Number.isFinite(num)) return minPage;
  return Math.min(maxPage, Math.max(minPage, Math.round(num)));
}

function findMatchingChunkForPage(chunks = [], pdfPageNumber) {
  return chunks.find(
    (c) => pdfPageNumber >= c.pdfPageStart && pdfPageNumber <= c.pdfPageEnd
  );
}

/**
 * Post-validate citations so pdfPageNumber MUST fall inside retrieved chunks' [pdfPageStart..pdfPageEnd].
 */
function validateCitationsAgainstChunks(rawCitations = [], retrievedChunks = []) {
  if (!Array.isArray(rawCitations) || retrievedChunks.length === 0) {
    return [];
  }

  const valid = [];
  const seenPages = new Set();

  for (const cit of rawCitations) {
    const pageNum = Number(cit?.pdfPageNumber);
    if (!Number.isInteger(pageNum)) continue;

    const matchedChunk = findMatchingChunkForPage(retrievedChunks, pageNum);
    if (!matchedChunk) continue;

    if (seenPages.has(pageNum)) continue;
    seenPages.add(pageNum);

    const fallbackSnippet = String(matchedChunk.content || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);

    valid.push({
      pdfPageNumber: pageNum,
      printedPageLabel:
        String(cit?.printedPageLabel || matchedChunk.printedPageLabel || '').trim(),
      quoteSnippet: String(cit?.quoteSnippet || fallbackSnippet).trim().slice(0, 220),
    });
  }

  return valid;
}

const VALID_EXPLANATION_LEVELS = new Set(['BASIC', 'INTERMEDIATE', 'ADVANCED']);

function normalizeExplanationLevel(level) {
  return VALID_EXPLANATION_LEVELS.has(level) ? level : 'INTERMEDIATE';
}

function getLevelPromptInstruction(level = 'INTERMEDIATE') {
  const safeLevel = normalizeExplanationLevel(level);
  if (safeLevel === 'BASIC') {
    return 'CẤP ĐỘ GIẢI THÍCH (CƠ BẢN - BASIC): Giải thích trực quan, dùng ngôn ngữ đơn giản cho người mới bắt đầu, ưu tiên nêu ví dụ gần gũi, dễ hiểu và chú giải ngắn gọn các thuật ngữ chuyên ngành.';
  }
  if (safeLevel === 'ADVANCED') {
    return 'CẤP ĐỘ GIẢI THÍCH (CHUYÊN SÂU - ADVANCED): Phân tích chuyên sâu cơ chế học thuật bên trong, nêu rõ điều kiện biên, hệ quả thực thi, chi phí tài nguyên và các đánh đổi kỹ thuật (trade-offs) dựa trên dẫn chứng trong tài liệu.';
  }
  return 'CẤP ĐỘ GIẢI THÍCH (TRUNG CẤP - INTERMEDIATE): Trình bày cân bằng, chuẩn xác theo giáo trình đại học, nêu rõ định nghĩa, cơ chế vận hành cốt lõi và ngữ cảnh áp dụng.';
}

function formatDeterministicLevelPrefix(level = 'INTERMEDIATE') {
  const safeLevel = normalizeExplanationLevel(level);
  if (safeLevel === 'BASIC') {
    return '**[Mức Cơ bản — Giải thích trực quan]**';
  }
  if (safeLevel === 'ADVANCED') {
    return '**[Mức Chuyên sâu — Phân tích cơ chế học thuật & đánh đổi kỹ thuật]**';
  }
  return '';
}

function computeGroundingConfidence({
  isAnsweredInBook,
  citations = [],
  bestKeyword = 0,
  bestCosine = 0,
  maxOverlapCoverage = 0,
} = {}) {
  if (!isAnsweredInBook) {
    return { confidenceScore: 0, confidenceLevel: 'NONE' };
  }

  const kwNorm = Math.min(1, Math.max(0, (Number(bestKeyword) || 0) / 2.5));
  const cosNorm = Math.min(1, Math.max(0, Number(bestCosine) || 0));
  const covNorm = Math.min(1, Math.max(0, Number(maxOverlapCoverage) || 0));
  const citationCount = Array.isArray(citations) ? citations.length : 0;
  const citationBonus = citationCount > 0 ? Math.min(18, 12 + (citationCount - 1) * 3) : 0;

  const rawScore = 30 + kwNorm * 22 + cosNorm * 20 + covNorm * 18 + citationBonus;
  const confidenceScore = Math.min(98, Math.max(35, Math.round(rawScore)));

  let confidenceLevel = 'LOW';
  if (confidenceScore >= 75) {
    confidenceLevel = 'HIGH';
  } else if (confidenceScore >= 45) {
    confidenceLevel = 'MEDIUM';
  }

  return { confidenceScore, confidenceLevel };
}

function buildDeterministicChapterSummary({ doc, chapter, chunks }) {
  const allSentences = [];
  for (const chunk of chunks) {
    for (const sentence of splitSentences(chunk.content)) {
      allSentences.push({
        sentence,
        pdfPageNumber: chunk.pdfPageStart,
      });
    }
  }

  const overviewParts = allSentences.slice(0, 3).map((s) => s.sentence);
  const overview =
    overviewParts.length > 0
      ? `Chương "${chapter.title}" (Trang PDF ${chapter.pdfPageStart}–${chapter.pdfPageEnd}) trình bày các nội dung cốt lõi: ${overviewParts.join(' ')}`
      : `Chương "${chapter.title}" nằm từ trang PDF ${chapter.pdfPageStart} đến trang ${chapter.pdfPageEnd} trong tài liệu "${doc.title}".`;

  const step = Math.max(1, Math.floor(allSentences.length / 5));
  const keyPoints = [];
  for (let i = 0; i < allSentences.length && keyPoints.length < 5; i += step) {
    keyPoints.push({
      point: allSentences[i].sentence.slice(0, 220),
      pdfPageNumber: clampPage(
        allSentences[i].pdfPageNumber,
        chapter.pdfPageStart,
        chapter.pdfPageEnd
      ),
    });
  }
  if (keyPoints.length === 0) {
    keyPoints.push({
      point: `Nội dung trọng tâm của ${chapter.title}.`,
      pdfPageNumber: chapter.pdfPageStart,
    });
  }

  const keyTerms = [];
  const seenTerms = new Set();
  for (const chunk of chunks) {
    const lines = String(chunk.content || '').split(/\r?\n/);
    for (const line of lines) {
      const defMatch = line.match(/^([A-Za-zÀ-ỹ0-9\s\-()/]{3,50})\s*[:\-–]\s*(.{15,180})$/);
      if (defMatch) {
        const term = defMatch[1].trim();
        const key = term.toLowerCase();
        if (!seenTerms.has(key)) {
          seenTerms.add(key);
          keyTerms.push({
            term,
            definition: defMatch[2].trim(),
            pdfPageNumber: clampPage(
              chunk.pdfPageStart,
              chapter.pdfPageStart,
              chapter.pdfPageEnd
            ),
          });
        }
      }
      if (keyTerms.length >= 4) break;
    }
    if (keyTerms.length >= 4) break;
  }

  if (keyTerms.length === 0) {
    const fallbackTerm = chapter.title.replace(/^Chương\s+\d+\s*[:.\-–]?\s*/i, '').trim() || chapter.title;
    keyTerms.push({
      term: fallbackTerm.slice(0, 60),
      definition: keyPoints[0].point,
      pdfPageNumber: chapter.pdfPageStart,
    });
  }

  const selfCheckQuestions = [
    `Mục tiêu và khái niệm cốt lõi được trình bày trong "${chapter.title}" là gì?`,
    keyTerms[0]
      ? `Hãy giải thích vai trò của "${keyTerms[0].term}" theo tài liệu tại trang PDF ${keyTerms[0].pdfPageNumber}.`
      : `Những nguyên lý quan trọng nào được nêu ở trang PDF ${chapter.pdfPageStart}?`,
    `Làm thế nào để vận dụng kiến thức trong "${chapter.title}" vào bài toán thực tế?`,
  ];

  return {
    overview,
    keyPoints,
    keyTerms,
    selfCheckQuestions,
  };
}

/**
 * Summarize a chapter with cache-first AiChapterCache lookup.
 */
function enforceAiDocumentAccess(doc, user) {
  const m3Service = require('../m3-digital/m3.service');
  m3Service.enforceDocumentAccess(doc, user);
}

async function summarizeChapter({ docId, chapterIndex, force = false, user = null }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const targetChapter =
    chapters.find((c) => Number(c.chapterIndex) === Number(chapterIndex)) ||
    (chapters.length > 0 ? chapters[0] : null);

  if (!targetChapter) {
    throw new AppError('Tài liệu chưa có danh sách chương. Vui lòng lập chỉ mục trước.', 400, 'NO_CHAPTERS');
  }

  const startMs = Date.now();
  const cached = !force
    ? await AiChapterCache.findOne({
        documentId: doc._id,
        chapterIndex: targetChapter.chapterIndex,
      }).lean()
    : null;

  const isStaleFallbackCache =
    cached &&
    isGeminiConfigured() &&
    (cached.generatedByModel === 'local-deterministic-fallback' ||
      /trình bày các nội dung cốt lõi:\s*[A-Z][a-z]+\s+[a-z]+/.test(String(cached.overview || '')));

  if (cached && !isStaleFallbackCache) {
    return {
      ...cached,
      fromCache: true,
      latencyMs: Date.now() - startMs,
    };
  }

  let chunks = await DocumentChunk.find({
    documentId: doc._id,
    chapterIndex: targetChapter.chapterIndex,
  })
    .sort({ chunkIndex: 1 })
    .lean();

  if (chunks.length === 0) {
    chunks = await DocumentChunk.find({
      documentId: doc._id,
      pdfPageStart: { $lte: targetChapter.pdfPageEnd },
      pdfPageEnd: { $gte: targetChapter.pdfPageStart },
    })
      .sort({ chunkIndex: 1 })
      .lean();
  }

  if (chunks.length === 0) {
    throw new AppError(
      'Chưa có dữ liệu văn bản cho chương này. Vui lòng lập chỉ mục lại tài liệu.',
      400,
      'CHUNKS_NOT_READY'
    );
  }

  const contextText = chunks
    .map(
      (c) =>
        `[Trang PDF ${c.pdfPageStart}${c.pdfPageEnd > c.pdfPageStart ? `-${c.pdfPageEnd}` : ''}${
          c.printedPageLabel ? ` | In: ${c.printedPageLabel}` : ''
        }]\n${c.content}`
    )
    .join('\n\n')
    .slice(0, 18000);

  const schema = {
    type: 'OBJECT',
    properties: {
      overview: { type: 'STRING' },
      keyPoints: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            point: { type: 'STRING' },
            pdfPageNumber: { type: 'INTEGER' },
          },
          required: ['point', 'pdfPageNumber'],
        },
      },
      keyTerms: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            term: { type: 'STRING' },
            definition: { type: 'STRING' },
            pdfPageNumber: { type: 'INTEGER' },
          },
          required: ['term', 'definition', 'pdfPageNumber'],
        },
      },
      selfCheckQuestions: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
    },
    required: ['overview', 'keyPoints', 'keyTerms', 'selfCheckQuestions'],
  };

  const generated = await generateStructuredJson({
    systemPrompt:
      'Bạn là trợ lý học thuật AI. Hãy tóm tắt chương sách bằng tiếng Việt rõ ràng, học thuật, chỉ dùng thông tin trong các đoạn văn bản được cung cấp. Mọi pdfPageNumber phải nằm chính xác trong phạm vi trang của chương.',
    userPrompt: `Tài liệu: "${doc.title}"\nChương ${targetChapter.chapterIndex}: "${targetChapter.title}" (Trang PDF ${targetChapter.pdfPageStart}..${targetChapter.pdfPageEnd})\n\nNội dung:\n${contextText}`,
    schema,
    fallbackFn: () => buildDeterministicChapterSummary({ doc, chapter: targetChapter, chunks }),
  });

  const minPage = targetChapter.pdfPageStart;
  const maxPage = Math.max(minPage, targetChapter.pdfPageEnd);

  const keyPoints = (Array.isArray(generated?.keyPoints) ? generated.keyPoints : [])
    .filter((kp) => kp?.point)
    .slice(0, 8)
    .map((kp) => ({
      point: String(kp.point).trim(),
      pdfPageNumber: clampPage(kp.pdfPageNumber, minPage, maxPage),
    }));

  const keyTerms = (Array.isArray(generated?.keyTerms) ? generated.keyTerms : [])
    .filter((kt) => kt?.term && kt?.definition)
    .slice(0, 8)
    .map((kt) => ({
      term: String(kt.term).trim(),
      definition: String(kt.definition).trim(),
      pdfPageNumber: clampPage(kt.pdfPageNumber, minPage, maxPage),
    }));

  const selfCheckQuestions = (Array.isArray(generated?.selfCheckQuestions)
    ? generated.selfCheckQuestions
    : []
  )
    .map((q) => String(q || '').trim())
    .filter(Boolean)
    .slice(0, 5);

  const overview =
    String(generated?.overview || '').trim() ||
    `Tóm tắt chương "${targetChapter.title}" (Trang PDF ${minPage}–${maxPage}).`;

  const actualModel = generated?._aiModel || null;

  // Only persist genuine AI summaries into AiChapterCache so transient network/API issues never poison the cache
  if (actualModel || !isGeminiConfigured()) {
    const saved = await AiChapterCache.findOneAndUpdate(
      { documentId: doc._id, chapterIndex: targetChapter.chapterIndex },
      {
        $set: {
          chapterTitle: targetChapter.title,
          overview,
          keyPoints,
          keyTerms,
          selfCheckQuestions,
          generatedByModel: actualModel || 'local-deterministic-fallback',
        },
      },
      { upsert: true, new: true }
    ).lean();

    return {
      ...saved,
      fromCache: false,
      latencyMs: Date.now() - startMs,
    };
  }

  return {
    documentId: doc._id,
    chapterIndex: targetChapter.chapterIndex,
    chapterTitle: targetChapter.title,
    overview,
    keyPoints,
    keyTerms,
    selfCheckQuestions,
    generatedByModel: 'local-deterministic-fallback',
    fromCache: false,
    latencyMs: Date.now() - startMs,
  };
}

function buildOnTopicFollowUps(doc, chunks = []) {
  const chapters = Array.isArray(doc?.chapters) ? doc.chapters : [];
  if (chapters.length > 0) {
    return chapters.slice(0, 3).map((c) => `Tóm tắt những ý chính của "${c.title}"?`);
  }
  if (chunks.length > 0) {
    return [
      `Giải thích chi tiết nội dung tại trang PDF ${chunks[0].pdfPageStart}?`,
      `Các khái niệm trọng tâm trong tài liệu "${doc?.title}" là gì?`,
    ];
  }
  return [];
}

function buildDeterministicRagAnswer({
  doc,
  question,
  ranked,
  level = 'INTERMEDIATE',
  isCrossLingual = false,
  scopedChapter = null,
}) {
  const safeLevel = normalizeExplanationLevel(level);
  const contentTokens = extractContentTokens(question);
  const topChunks = ranked.map((r) => r.item);

  const scoredSentences = [];
  for (const entry of ranked) {
    const chunk = entry.item;
    const bodyBoost = (chunk.chapterIndex || 0) > 0 ? 0.35 : 0;
    for (const sentence of splitSentences(chunk.content)) {
      const kwScore = computeKeywordScore(
        contentTokens.join(' ') || question,
        sentence
      );
      scoredSentences.push({
        sentence,
        kwScore,
        combined: kwScore + entry.cosineScore * 0.6 + bodyBoost,
        chunk,
      });
    }
  }

  scoredSentences.sort((a, b) => b.combined - a.combined);
  const best = scoredSentences[0];
  const bestChunkOverlap = computeContentOverlap(contentTokens, ranked[0]?.item?.content || '');
  const bestSentenceOverlap = computeContentOverlap(contentTokens, best?.sentence || '');
  const isOverview = isSummaryOrOverviewIntent(question);

  if (isOverview && !scopedChapter && Array.isArray(doc?.chapters) && doc.chapters.length > 0) {
    const visibleChaps = doc.chapters
      .filter((ch) => !/^(index|chi muc|muc tu)$/i.test(normalizeText(ch.title)))
      .slice(0, 12);
    const chapterLines = visibleChaps.map(
      (ch) => `- **${ch.title}** *(Trang PDF ${ch.pdfPageStart}–${ch.pdfPageEnd})*`
    );
    const firstChap = visibleChaps[0] || doc.chapters[0];
    return {
      isAnsweredInBook: true,
      answerMarkdown: `${formatDeterministicLevelPrefix(safeLevel)}Tài liệu **"${doc.title}"** gồm **${doc.chapters.length} phần/chương chính**:\n\n${chapterLines.join('\n')}`,
      citations: [
        {
          pdfPageNumber: firstChap.pdfPageStart || 1,
          printedPageLabel: '',
          quoteSnippet: firstChap.title,
        },
      ],
      suggestedFollowUps: buildOnTopicFollowUps(doc, topChunks),
    };
  }

  const allowCrossLingualFallback = (isCrossLingual || Boolean(scopedChapter)) && scoredSentences.length > 0;

  if (
    !isOverview &&
    !allowCrossLingualFallback &&
    (!best ||
      best.kwScore < 0.28 ||
      (contentTokens.length >= 3 &&
        (bestSentenceOverlap.hits < 2 || (bestChunkOverlap.hits < 2 && bestChunkOverlap.coverage < 0.42))))
  ) {
    return {
      isAnsweredInBook: false,
      answerMarkdown: `Xin lỗi, câu hỏi **"${question}"** nằm ngoài phạm vi kiến thức được trình bày trong tài liệu *"${doc.title}"*. Tôi chỉ trả lời dựa trên nội dung có trong giáo trình để đảm bảo không suy diễn sai lệch.`,
      citations: [],
      suggestedFollowUps: buildOnTopicFollowUps(doc, topChunks),
    };
  }

  const chosen = allowCrossLingualFallback
    ? scoredSentences.slice(0, 3)
    : scoredSentences.slice(0, 3).filter((s) => s.combined > 0.15);
  const bullets = chosen.map((item) => {
    const label = item.chunk.printedPageLabel
      ? `Trang PDF ${item.chunk.pdfPageStart} (trang in ${item.chunk.printedPageLabel})`
      : `Trang PDF ${item.chunk.pdfPageStart}`;
    return `- ${item.sentence} *([${label}])*`;
  });

  const citations = [];
  const usedPages = new Set();
  for (const item of chosen) {
    const p = item.chunk.pdfPageStart;
    if (usedPages.has(p)) continue;
    usedPages.add(p);
    citations.push({
      pdfPageNumber: p,
      printedPageLabel: item.chunk.printedPageLabel || '',
      quoteSnippet: item.sentence.slice(0, 200),
    });
  }

  const levelPrefix = formatDeterministicLevelPrefix(safeLevel);
  let answerMarkdown = `Dựa trên nội dung trong **"${doc.title}"**:\n\n${bullets.join('\n')}`;
  if (safeLevel === 'BASIC') {
    answerMarkdown = [
      levelPrefix,
      '',
      `Giải thích ngắn gọn, dễ hiểu theo **"${doc.title}"**:`,
      '',
      bullets.join('\n'),
      '',
      '*Gợi ý nắm nhanh:* Bạn hãy ghi nhớ ý chính đầu tiên rồi đối chiếu ví dụ minh họa tại trang đã trích dẫn.',
    ].join('\n');
  } else if (safeLevel === 'ADVANCED') {
    answerMarkdown = [
      levelPrefix,
      '',
      `Phân tích học thuật chuyên sâu từ **"${doc.title}"**:`,
      '',
      bullets.join('\n'),
      '',
      '*Góc nhìn điều kiện biên & đánh đổi kỹ thuật:* Cần đánh giá đồng thời chi phí thực thi, trạng thái đồng bộ và giới hạn áp dụng của cơ chế nêu trên tại các trang đã trích dẫn.',
    ].join('\n');
  }

  return {
    isAnsweredInBook: true,
    answerMarkdown,
    citations,
    suggestedFollowUps: buildOnTopicFollowUps(doc, topChunks),
  };
}

/**
 * Grounded RAG Q&A with strict anti-hallucination citation post-validation.
 */
async function askDocumentQuestion({
  userId,
  docId,
  question,
  chapterIndex = null,
  level = 'INTERMEDIATE',
  user = null,
}) {
  const safeLevel = normalizeExplanationLevel(level);
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const hasExplicitChapter =
    chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== '';
  const detectedChapter = !hasExplicitChapter
    ? detectMentionedChapter(question, chapters)
    : chapters.find((c) => Number(c.chapterIndex) === Number(chapterIndex)) || null;

  const effectiveChapterIndex = hasExplicitChapter
    ? Number(chapterIndex)
    : detectedChapter
    ? Number(detectedChapter.chapterIndex)
    : null;

  const queryFilter = { documentId: doc._id };
  if (effectiveChapterIndex !== null && Number.isFinite(effectiveChapterIndex)) {
    queryFilter.chapterIndex = effectiveChapterIndex;
  }

  let chunks = await DocumentChunk.find(queryFilter).sort({ chunkIndex: 1 }).lean();
  if (chunks.length === 0 && queryFilter.chapterIndex !== undefined) {
    if (detectedChapter) {
      chunks = await DocumentChunk.find({
        documentId: doc._id,
        pdfPageStart: { $lte: detectedChapter.pdfPageEnd },
        pdfPageEnd: { $gte: detectedChapter.pdfPageStart },
      })
        .sort({ chunkIndex: 1 })
        .lean();
    }
    if (chunks.length === 0) {
      chunks = await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean();
    }
  }

  if (chunks.length === 0) {
    return {
      isAnsweredInBook: false,
      answerMarkdown:
        'Tài liệu này chưa có chỉ mục văn bản (hoặc đang xử lý). Vui lòng đợi hoàn tất bóc tách PDF hoặc bấm Lập chỉ mục lại.',
      citations: [],
      suggestedFollowUps: [],
      messageId: '',
      explanationLevel: safeLevel,
      confidenceLevel: 'NONE',
      confidenceScore: 0,
    };
  }

  const normQuestion = normalizeText(question);
  const asksForIndex = /\b(index|chi muc|muc tu)\b/.test(normQuestion);
  if (!asksForIndex && effectiveChapterIndex === null) {
    const nonIndexChunks = chunks.filter(
      (c) => !isBackOfBookIndexChunk(c, doc.pageCount, chapters)
    );
    if (nonIndexChunks.length > 0) {
      chunks = nonIndexChunks;
    }
  }

  const isOverviewIntent = isSummaryOrOverviewIntent(question);
  const isCrossLingual = isLikelyCrossLingualQuery(question, chunks);

  let effectiveSearchQuery = question;
  let scopedChapter = detectedChapter;

  if (isCrossLingual && !isOverviewIntent && chunks.length > 10) {
    const expansion = await expandCrossLingualQuery(question, doc);
    if (expansion) {
      if (expansion.englishKeywords.length > 0) {
        effectiveSearchQuery = `${question} ${expansion.englishKeywords.join(' ')}`;
      }
      if (
        effectiveChapterIndex === null &&
        expansion.matchedChapterIndex !== null
      ) {
        const aiChap = chapters.find(
          (c) => Number(c.chapterIndex) === Number(expansion.matchedChapterIndex)
        );
        if (aiChap) {
          const chapChunks = chunks.filter(
            (c) => Number(c.chapterIndex) === Number(aiChap.chapterIndex)
          );
          if (chapChunks.length > 0) {
            scopedChapter = aiChap;
            chunks = chapChunks;
          }
        }
      }
    }
  }

  const queryEmbedding = await embedText(effectiveSearchQuery);
  const ranked = hybridRankChunks({
    queryText: effectiveSearchQuery,
    queryEmbedding,
    items: chunks,
    getText: (c) => c.content,
    getEmbedding: (c) => c.embedding,
    topK: 8,
  });

  const retrievedChunks =
    isOverviewIntent || (scopedChapter && chunks.length <= 8)
      ? selectOverviewChunks(
          effectiveChapterIndex === null
            ? chunks.filter((c) => (c.chapterIndex || 0) >= 1).length > 0
              ? chunks.filter((c) => (c.chapterIndex || 0) >= 1)
              : chunks
            : chunks,
          8
        )
      : ranked.map((r) => r.item);
  const bestKeyword = Math.max(...ranked.map((r) => r.keywordScore));
  const bestCosine = Math.max(...ranked.map((r) => r.cosineScore));

  // Check meaningful non-stopword overlap to block clearly out-of-scope queries early
  const contentTokens = extractContentTokens(effectiveSearchQuery);
  const contentKeywordScore = contentTokens.length > 0
    ? Math.max(
        ...retrievedChunks.map((c) => computeKeywordScore(contentTokens.join(' '), c.content))
      )
    : bestKeyword;
  const maxOverlap = contentTokens.length > 0
    ? retrievedChunks.reduce(
        (best, c) => {
          const ov = computeContentOverlap(contentTokens, c.content);
          return ov.coverage > best.coverage ? ov : best;
        },
        { hits: 0, coverage: 0 }
      )
    : { hits: 1, coverage: 1 };

  const isClearlyOutOfScope =
    !isGeminiConfigured() &&
    !isOverviewIntent &&
    !isCrossLingual &&
    !scopedChapter &&
    ((contentTokens.length >= 3 && maxOverlap.coverage < 0.42 && bestCosine < 0.72) ||
      (contentTokens.length >= 2 && maxOverlap.hits < 2 && maxOverlap.coverage < 0.35 && bestCosine < 0.72) ||
      (bestKeyword < 0.22 && contentKeywordScore < 0.25 && bestCosine < 0.35));

  let finalResult;

  if (isClearlyOutOfScope) {
    finalResult = {
      isAnsweredInBook: false,
      answerMarkdown: `Câu hỏi **"${question}"** không thuộc nội dung được đề cập trong tài liệu *"${doc.title}"*. Bạn vui lòng đặt câu hỏi liên quan đến các chương trong giáo trình này.`,
      citations: [],
      suggestedFollowUps: buildOnTopicFollowUps(doc, retrievedChunks),
    };
  } else {
    const labeledContext = retrievedChunks
      .map(
        (c, idx) =>
          `[CHUNK_${idx + 1} | pdfPageStart: ${c.pdfPageStart} | pdfPageEnd: ${c.pdfPageEnd} | printed: ${
            c.printedPageLabel || 'N/A'
          }]\n${c.content}`
      )
      .join('\n\n---\n\n')
      .slice(0, 20000);

    const schema = {
      type: 'OBJECT',
      properties: {
        isAnsweredInBook: { type: 'BOOLEAN' },
        answerMarkdown: { type: 'STRING' },
        citations: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              pdfPageNumber: { type: 'INTEGER' },
              printedPageLabel: { type: 'STRING' },
              quoteSnippet: { type: 'STRING' },
            },
            required: ['pdfPageNumber', 'printedPageLabel', 'quoteSnippet'],
          },
        },
        suggestedFollowUps: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
      },
      required: ['isAnsweredInBook', 'answerMarkdown', 'citations', 'suggestedFollowUps'],
    };

    const aiResult = await generateStructuredJson({
      systemPrompt: [
        'Bạn là trợ lý học thuật AI của thư viện SmartLib.',
        'QUY TẮC CHỐNG BỊA ĐẶT (ANTI-HALLUCINATION):',
        '1. CHỈ sử dụng thông tin có mặt trong các CHUNK được cung cấp bên dưới.',
        '2. Nếu câu hỏi không liên quan đến tài liệu (ví dụ hỏi nấu ăn, thời tiết, bóng đá trong sách kỹ thuật) hoặc các CHUNK không chứa câu trả lời, BẮT BUỘC trả về isAnsweredInBook: false, citations: [], và từ chối lịch sự bằng tiếng Việt.',
        '3. Mỗi phần tử trong citations PHẢI có pdfPageNumber nằm đúng trong khoảng [pdfPageStart..pdfPageEnd] của CHUNK bạn đã trích dẫn, kèm quoteSnippet trích nguyên văn từ CHUNK đó.',
        '4. Trả lời bằng tiếng Việt mạch lạc, chuẩn Markdown.',
        `5. ${getLevelPromptInstruction(safeLevel)}`,
      ].join('\n'),
      userPrompt: `Tài liệu: "${doc.title}"\nMức độ giải thích: ${safeLevel}\nCâu hỏi của sinh viên: "${question}"\n\nCác đoạn ngữ cảnh truy xuất:\n${labeledContext}`,
      schema,
      fallbackFn: () =>
        buildDeterministicRagAnswer({
          doc,
          question,
          ranked,
          level: safeLevel,
          isCrossLingual,
          scopedChapter,
        }),
    });

    const isAnsweredInBook = Boolean(aiResult?.isAnsweredInBook);
    let citations = isAnsweredInBook
      ? validateCitationsAgainstChunks(aiResult?.citations, retrievedChunks)
      : [];

    if (isAnsweredInBook && citations.length === 0 && retrievedChunks.length > 0) {
      const topChunk = retrievedChunks[0];
      citations = [
        {
          pdfPageNumber: topChunk.pdfPageStart,
          printedPageLabel: topChunk.printedPageLabel || '',
          quoteSnippet: String(topChunk.content || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        },
      ];
    }

    finalResult = {
      isAnsweredInBook,
      answerMarkdown:
        String(aiResult?.answerMarkdown || '').trim() ||
        'Không thể tổng hợp câu trả lời từ tài liệu.',
      citations,
      suggestedFollowUps: (Array.isArray(aiResult?.suggestedFollowUps)
        ? aiResult.suggestedFollowUps
        : buildOnTopicFollowUps(doc, retrievedChunks)
      )
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, 3),
    };
  }

  const { confidenceScore, confidenceLevel } = computeGroundingConfidence({
    isAnsweredInBook: finalResult.isAnsweredInBook,
    citations: finalResult.citations,
    bestKeyword,
    bestCosine,
    maxOverlapCoverage: maxOverlap.coverage,
  });
  const messageId = `msg_${crypto.randomBytes(6).toString('hex')}`;

  await AiReadingSession.findOneAndUpdate(
    { userId, documentId: doc._id },
    {
      $push: {
        messages: {
          $each: [
            {
              role: 'USER',
              mode: 'QA',
              content: question,
              isAnsweredInBook: true,
              citations: [],
              suggestedFollowUps: [],
              explanationLevel: safeLevel,
              createdAt: new Date(),
            },
            {
              messageId,
              role: 'ASSISTANT',
              mode: 'QA',
              content: finalResult.answerMarkdown,
              isAnsweredInBook: finalResult.isAnsweredInBook,
              citations: finalResult.citations,
              suggestedFollowUps: finalResult.suggestedFollowUps,
              explanationLevel: safeLevel,
              confidenceLevel,
              confidenceScore,
              createdAt: new Date(),
            },
          ],
        },
      },
    },
    { upsert: true, new: true }
  );

  return {
    ...finalResult,
    messageId,
    explanationLevel: safeLevel,
    confidenceLevel,
    confidenceScore,
  };
}

/**
 * Explain highlighted PDF selection grounded in surrounding page chunks.
 */
async function explainSelection({
  userId,
  docId,
  selectedText,
  pdfPageNumber,
  level = 'INTERMEDIATE',
  user = null,
}) {
  const safeLevel = normalizeExplanationLevel(level);
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const maxPage = Math.max(1, doc.pageCount || pdfPageNumber || 1);
  const safePage = clampPage(pdfPageNumber || 1, 1, maxPage);

  const surroundingChunks = await DocumentChunk.find({
    documentId: doc._id,
    pdfPageStart: { $lte: safePage + 1 },
    pdfPageEnd: { $gte: Math.max(1, safePage - 1) },
  })
    .sort({ chunkIndex: 1 })
    .limit(4)
    .lean();

  const contextText = surroundingChunks
    .map(
      (c) =>
        `[Trang PDF ${c.pdfPageStart}${c.printedPageLabel ? ` | In: ${c.printedPageLabel}` : ''}]\n${c.content}`
    )
    .join('\n\n')
    .slice(0, 8000);

  const printedPageLabel =
    surroundingChunks.find((c) => safePage >= c.pdfPageStart && safePage <= c.pdfPageEnd)
      ?.printedPageLabel || '';

  const schema = {
    type: 'OBJECT',
    properties: {
      answerMarkdown: { type: 'STRING' },
      suggestedFollowUps: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
    },
    required: ['answerMarkdown', 'suggestedFollowUps'],
  };

  const fallbackExplain = () => {
    const cleanSelected = String(selectedText || '').replace(/\s+/g, ' ').trim();
    const firstContextSentence = surroundingChunks[0]
      ? splitSentences(surroundingChunks[0].content)[0] || ''
      : '';
    const pageTag = printedPageLabel
      ? `Trang PDF ${safePage} (trang in ${printedPageLabel})`
      : `Trang PDF ${safePage}`;
    const levelPrefix = formatDeterministicLevelPrefix(safeLevel);

    let levelGuidanceBullet = `- **Gợi ý ghi nhớ:** Hãy đối chiếu khái niệm này với ví dụ hoặc định nghĩa đi kèm ngay trong cùng mục tại ${pageTag}.`;
    if (safeLevel === 'BASIC') {
      levelGuidanceBullet = `- **Cách hiểu đơn giản (Cơ bản):** Hãy tách đoạn trên thành từng ý nhỏ, gắn với một ví dụ quen thuộc trong thực tế trước khi đọc tiếp phần sau tại ${pageTag}.`;
    } else if (safeLevel === 'ADVANCED') {
      levelGuidanceBullet = `- **Phân tích chuyên sâu (Nâng cao):** Cần kiểm tra điều kiện biên, giả định hệ thống và hệ quả/đánh đổi kỹ thuật của phát biểu này so với các cơ chế liên quan quanh ${pageTag}.`;
    }

    const lines = [];
    if (levelPrefix) {
      lines.push(levelPrefix, '');
    }
    lines.push(
      `**Giải thích đoạn văn bản tại ${pageTag}:**`,
      `> "${cleanSelected.slice(0, 260)}"`,
      '',
      firstContextSentence
        ? `- **Ngữ cảnh xung quanh trong giáo trình:** ${firstContextSentence}`
        : `- **Ý nghĩa chính:** Đoạn trích trên nêu trực tiếp khái niệm/quy tắc trọng tâm tại ${pageTag} của tài liệu *"${doc.title}"*.`,
      levelGuidanceBullet
    );

    return {
      answerMarkdown: lines.join('\n'),
      suggestedFollowUps: [
        `Cho ví dụ minh họa về đoạn này tại trang PDF ${safePage}?`,
        `Nội dung ở trang ${safePage} liên quan gì đến các phần trước?`,
      ],
    };
  };

  const aiResult = await generateStructuredJson({
    systemPrompt: [
      'Bạn là gia sư AI. Hãy giải thích đoạn văn bản sinh viên vừa bôi đen trên trang PDF bằng tiếng Việt rõ ràng, kèm ví dụ hoặc ý nghĩa học thuật dựa trên ngữ cảnh xung quanh trang đó.',
      getLevelPromptInstruction(safeLevel),
    ].join('\n'),
    userPrompt: `Tài liệu: "${doc.title}"\nMức độ giải thích: ${safeLevel}\nTrang PDF đang đọc: ${safePage}\nĐoạn bôi đen: "${selectedText}"\n\nNgữ cảnh xung quanh:\n${contextText || '(Không có thêm ngữ cảnh)'}`,
    schema,
    fallbackFn: fallbackExplain,
  });

  const answerMarkdown =
    String(aiResult?.answerMarkdown || '').trim() || fallbackExplain().answerMarkdown;
  const citations = [
    {
      pdfPageNumber: safePage,
      printedPageLabel,
      quoteSnippet: String(selectedText || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    },
  ];
  const suggestedFollowUps = (Array.isArray(aiResult?.suggestedFollowUps)
    ? aiResult.suggestedFollowUps
    : []
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 3);

  const confidenceScore = surroundingChunks.length > 0 ? 88 : 65;
  const confidenceLevel = surroundingChunks.length > 0 ? 'HIGH' : 'MEDIUM';
  const messageId = `msg_${crypto.randomBytes(6).toString('hex')}`;

  await AiReadingSession.findOneAndUpdate(
    { userId, documentId: doc._id },
    {
      $push: {
        messages: {
          $each: [
            {
              role: 'USER',
              mode: 'EXPLAIN_SELECTION',
              content: `Giải thích đoạn tại Trang PDF ${safePage}: "${String(selectedText).slice(0, 180)}"`,
              isAnsweredInBook: true,
              citations,
              suggestedFollowUps: [],
              explanationLevel: safeLevel,
              createdAt: new Date(),
            },
            {
              messageId,
              role: 'ASSISTANT',
              mode: 'EXPLAIN_SELECTION',
              content: answerMarkdown,
              isAnsweredInBook: true,
              citations,
              suggestedFollowUps,
              explanationLevel: safeLevel,
              confidenceLevel,
              confidenceScore,
              createdAt: new Date(),
            },
          ],
        },
      },
    },
    { upsert: true, new: true }
  );

  return {
    isAnsweredInBook: true,
    answerMarkdown,
    citations,
    suggestedFollowUps,
    messageId,
    explanationLevel: safeLevel,
    confidenceLevel,
    confidenceScore,
  };
}

/**
 * Record human-in-the-loop quality feedback (UP/DOWN + issueType) on an AI message.
 */
async function submitMessageFeedback({
  userId,
  docId,
  messageId,
  messageIndex,
  rating,
  issueType = null,
  comment = '',
  user = null,
}) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);
  const session = await AiReadingSession.findOne({ userId, documentId: docId });
  if (!session) {
    throw new AppError('Không tìm thấy phiên học tập AI', 404, 'SESSION_NOT_FOUND');
  }

  let target = null;
  if (messageId) {
    target = session.messages.find((m) => m.messageId && m.messageId === messageId) || null;
  }
  if (!target && messageIndex !== undefined && messageIndex !== null) {
    const idx = Number(messageIndex);
    if (Number.isInteger(idx) && idx >= 0 && idx < session.messages.length) {
      target = session.messages[idx];
    }
  }

  if (!target) {
    throw new AppError('Không tìm thấy tin nhắn AI để ghi nhận phản hồi', 404, 'MESSAGE_NOT_FOUND');
  }

  target.feedback = {
    rating,
    issueType: rating === 'DOWN' ? issueType || 'OTHER' : null,
    comment: String(comment || '').trim(),
    updatedAt: new Date(),
  };

  session.markModified('messages');
  await session.save();

  return {
    messageId: target.messageId || '',
    feedback: target.feedback,
  };
}

function buildDeterministicWholeBookSummary({ doc, chapterDetails, maxPage }) {
  const firstOverviews = chapterDetails
    .slice(0, 3)
    .map((c) => c.overview)
    .filter(Boolean);

  const bookOverview =
    firstOverviews.length > 0
      ? `Tài liệu "${doc.title}" (${chapterDetails.length} phần/chương trọng tâm, tổng ${maxPage} trang PDF) hệ thống hóa các kiến thức cốt lõi sau: ${firstOverviews.join(' ')}`
      : `Tổng quan toàn sách "${doc.title}" gồm ${chapterDetails.length} chương (tổng ${maxPage} trang PDF).`;

  const coreThemes = chapterDetails.slice(0, 5).map((ch) => {
    const primaryTerm = Array.isArray(ch.keyTerms) && ch.keyTerms[0] ? ch.keyTerms[0] : null;
    const primaryPoint = Array.isArray(ch.keyPoints) && ch.keyPoints[0] ? ch.keyPoints[0] : null;
    return {
      theme: (primaryTerm?.term || ch.chapterTitle || doc.title).slice(0, 100),
      description: (
        primaryTerm?.definition ||
        primaryPoint?.point ||
        ch.overview ||
        `Chủ đề trọng tâm trong ${ch.chapterTitle}`
      ).slice(0, 240),
      pdfPageNumber: clampPage(
        primaryTerm?.pdfPageNumber || primaryPoint?.pdfPageNumber || ch.pdfPageStart,
        1,
        maxPage
      ),
    };
  });

  const learningRoadmap = chapterDetails.map(
    (ch, idx) =>
      `Bước ${idx + 1}: Đọc hiểu "${ch.chapterTitle}" (Trang PDF ${ch.pdfPageStart}–${ch.pdfPageEnd}) và ôn lại các thuật ngữ chính.`
  );
  if (learningRoadmap.length > 0) {
    learningRoadmap.push(
      `Bước ${learningRoadmap.length + 1}: Hệ thống hóa kiến thức toàn tài liệu bằng bộ Flashcard và bài Quiz kiểm tra tự đánh giá.`
    );
  }

  return {
    bookOverview,
    coreThemes,
    learningRoadmap,
  };
}

/**
 * Summarize the whole book by leveraging cached per-chapter summaries (AiChapterCache)
 * and synthesizing a structured book-level overview, core themes, and learning roadmap.
 */
async function summarizeWholeBook({ docId, user = null }) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const chapterDetails = [];

  if (chapters.length > 0) {
    const bodyChapters = chapters.filter((c) => Number(c.chapterIndex) >= 1);
    const selectedChapters = (bodyChapters.length > 0 ? bodyChapters : chapters).slice(0, 8);

    for (const ch of selectedChapters) {
      try {
        const sum = await summarizeChapter({
          docId: doc._id,
          chapterIndex: ch.chapterIndex,
          user,
        });
        chapterDetails.push({
          chapterIndex: Number(ch.chapterIndex),
          chapterTitle: ch.title,
          overview: String(sum.overview || '').trim(),
          pdfPageStart: ch.pdfPageStart,
          pdfPageEnd: ch.pdfPageEnd,
          keyPoints: Array.isArray(sum.keyPoints) ? sum.keyPoints : [],
          keyTerms: Array.isArray(sum.keyTerms) ? sum.keyTerms : [],
        });
      } catch (err) {
        chapterDetails.push({
          chapterIndex: Number(ch.chapterIndex),
          chapterTitle: ch.title,
          overview: `Nội dung chương "${ch.title}" (Trang PDF ${ch.pdfPageStart}–${ch.pdfPageEnd}).`,
          pdfPageStart: ch.pdfPageStart,
          pdfPageEnd: ch.pdfPageEnd,
          keyPoints: [],
          keyTerms: [],
        });
      }
    }
  } else {
    const chunks = await DocumentChunk.find({ documentId: doc._id })
      .sort({ chunkIndex: 1 })
      .limit(12)
      .lean();
    if (chunks.length === 0) {
      throw new AppError(
        'Tài liệu chưa có danh sách chương hoặc dữ liệu văn bản. Vui lòng lập chỉ mục trước.',
        400,
        'NO_CHAPTERS'
      );
    }

    const synthChapter = {
      chapterIndex: 0,
      title: doc.title,
      pdfPageStart: chunks[0].pdfPageStart || 1,
      pdfPageEnd: chunks[chunks.length - 1].pdfPageEnd || chunks[0].pdfPageStart || 1,
    };
    const synthSummary = buildDeterministicChapterSummary({
      doc,
      chapter: synthChapter,
      chunks,
    });
    chapterDetails.push({
      chapterIndex: 0,
      chapterTitle: doc.title,
      overview: synthSummary.overview,
      pdfPageStart: synthChapter.pdfPageStart,
      pdfPageEnd: synthChapter.pdfPageEnd,
      keyPoints: synthSummary.keyPoints,
      keyTerms: synthSummary.keyTerms,
    });
  }

  const maxChapterPage = chapterDetails.reduce(
    (maxP, ch) => Math.max(maxP, Number(ch.pdfPageEnd) || 1),
    1
  );
  const maxPage = Math.max(1, Number(doc.pageCount) || maxChapterPage);

  const chapterContext = chapterDetails
    .map(
      (ch) =>
        `[Chương ${ch.chapterIndex}: ${ch.chapterTitle} | Trang PDF ${ch.pdfPageStart}-${ch.pdfPageEnd}]\nTóm tắt: ${ch.overview}\nÝ chính: ${(ch.keyPoints || [])
          .slice(0, 3)
          .map((kp) => `${kp.point} (Tr.${kp.pdfPageNumber})`)
          .join('; ')}`
    )
    .join('\n\n')
    .slice(0, 18000);

  const schema = {
    type: 'OBJECT',
    properties: {
      bookOverview: { type: 'STRING' },
      coreThemes: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            theme: { type: 'STRING' },
            description: { type: 'STRING' },
            pdfPageNumber: { type: 'INTEGER' },
          },
          required: ['theme', 'description', 'pdfPageNumber'],
        },
      },
      learningRoadmap: {
        type: 'ARRAY',
        items: { type: 'STRING' },
      },
    },
    required: ['bookOverview', 'coreThemes', 'learningRoadmap'],
  };

  const fallbackBook = () =>
    buildDeterministicWholeBookSummary({ doc, chapterDetails, maxPage });

  const generated = await generateStructuredJson({
    systemPrompt:
      'Bạn là trợ lý học thuật AI. Dựa trên tóm tắt từng chương được cung cấp, hãy tổng hợp tóm tắt toàn sách bằng tiếng Việt học thuật gồm: bookOverview (tổng quan mạch lạc), coreThemes (các chủ đề cốt lõi kèm pdfPageNumber chính xác), và learningRoadmap (lộ trình học tập từng bước). Không bịa đặt ngoài nội dung đã cung cấp.',
    userPrompt: `Tài liệu: "${doc.title}" (${maxPage} trang PDF)\n\nTóm tắt các chương:\n${chapterContext}`,
    schema,
    fallbackFn: fallbackBook,
  });

  const fallbackData = fallbackBook();
  const bookOverview =
    String(generated?.bookOverview || '').trim() || fallbackData.bookOverview;

  let coreThemes = (Array.isArray(generated?.coreThemes) ? generated.coreThemes : [])
    .filter((t) => t?.theme && t?.description)
    .slice(0, 6)
    .map((t) => ({
      theme: String(t.theme).trim(),
      description: String(t.description).trim(),
      pdfPageNumber: clampPage(t.pdfPageNumber, 1, maxPage),
    }));
  if (coreThemes.length === 0) {
    coreThemes = fallbackData.coreThemes;
  }

  let learningRoadmap = (Array.isArray(generated?.learningRoadmap)
    ? generated.learningRoadmap
    : []
  )
    .map((step) => String(step || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  if (learningRoadmap.length === 0) {
    learningRoadmap = fallbackData.learningRoadmap;
  }

  const chapterSummaries = chapterDetails.map((ch) => ({
    chapterIndex: ch.chapterIndex,
    chapterTitle: ch.chapterTitle,
    overview: ch.overview,
    pdfPageStart: ch.pdfPageStart,
    pdfPageEnd: ch.pdfPageEnd,
  }));

  return {
    documentId: String(doc._id),
    title: doc.title,
    bookOverview,
    coreThemes,
    learningRoadmap,
    chapterSummaries,
  };
}

function buildDeterministicQuiz({ doc, chunks, count }) {
  const sentences = [];
  for (const chunk of chunks) {
    for (const s of splitSentences(chunk.content)) {
      if (s.length >= 30 && s.length <= 240) {
        sentences.push({ text: s, pdfPageNumber: chunk.pdfPageStart });
      }
    }
  }

  const questions = [];
  for (let i = 0; i < count; i += 1) {
    const picked = sentences[i % Math.max(1, sentences.length)] || {
      text: `Nội dung chính của tài liệu "${doc.title}" tại trang PDF ${chunks[0]?.pdfPageStart || 1}.`,
      pdfPageNumber: chunks[0]?.pdfPageStart || 1,
    };

    const distractorA =
      sentences[(i + 1) % Math.max(1, sentences.length)]?.text ||
      'Khái niệm này không được sử dụng trong hệ thống.';
    const distractorB =
      sentences[(i + 2) % Math.max(1, sentences.length)]?.text ||
      'Cơ chế này chỉ áp dụng cho lưu trữ ngoại tuyến không đồng bộ.';
    const distractorC = 'Tất cả các nhận định trên đều sai hoàn toàn theo tài liệu.';

    const correctIdx = i % 4;
    const rawOptions = [
      distractorA.slice(0, 150),
      distractorB.slice(0, 150),
      distractorC,
    ];
    rawOptions.splice(correctIdx, 0, picked.text.slice(0, 150));

    // Ensure 4 distinct option strings
    const options = rawOptions.map((opt, optIdx) =>
      optIdx === correctIdx ? opt : `${opt}${opt === picked.text.slice(0, 150) ? ' (khác ngữ cảnh)' : ''}`
    );

    questions.push({
      questionId: `q_${i + 1}_${crypto.randomBytes(2).toString('hex')}`,
      prompt: `Theo tài liệu "${doc.title}" (tham chiếu trang PDF ${picked.pdfPageNumber}), phát biểu nào sau đây là chính xác?`,
      options,
      correctOptionIndex: correctIdx,
      explanation: `Thông tin đúng được trình bày trực tiếp tại Trang PDF ${picked.pdfPageNumber}: "${picked.text.slice(0, 180)}"`,
      sourcePdfPage: picked.pdfPageNumber,
      quoteSnippet: picked.text.slice(0, 180),
    });
  }

  return { questions };
}

/**
 * Generate MCQs anchored to exact sourcePdfPage & quoteSnippet and store attempt in AiReadingSession.
 */
async function generateQuiz({
  userId,
  docId,
  chapterIndex = null,
  count = 5,
  basedOnChat = false,
  user = null,
}) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const safeCount = Math.min(15, Math.max(1, Number(count) || 5));
  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const hasExplicitChapter =
    !basedOnChat && chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== '';

  let sampledChunks = [];
  let usedChatContext = false;
  let discussedTopics = [];

  if (basedOnChat && userId) {
    const existingSession = await AiReadingSession.findOne({
      userId,
      documentId: doc._id,
    }).lean();
    const rawMsgs = Array.isArray(existingSession?.messages) ? existingSession.messages : [];

    const validExchanges = [];
    for (let i = 0; i < rawMsgs.length; i += 1) {
      const m = rawMsgs[i];
      if (m?.role === 'ASSISTANT' && m.isAnsweredInBook !== false) {
        let prevUserText = '';
        for (let j = i - 1; j >= 0; j -= 1) {
          if (rawMsgs[j]?.role === 'USER') {
            prevUserText = String(rawMsgs[j].content || '').trim();
            break;
          }
        }
        validExchanges.push({
          userQuestion: prevUserText,
          assistantContent: String(m.content || '').trim(),
          citations: Array.isArray(m.citations) ? m.citations : [],
        });
      }
    }

    const recentExchanges = validExchanges.slice(-6);
    if (recentExchanges.length > 0) {
      discussedTopics = recentExchanges
        .map((ex) => ex.userQuestion)
        .filter(Boolean)
        .map((q) => q.slice(0, 220));

      const citedPageSet = new Set();
      for (const ex of recentExchanges) {
        for (const cit of ex.citations) {
          const p = Number(cit?.pdfPageNumber);
          if (Number.isInteger(p) && p >= 1) {
            citedPageSet.add(p);
          }
        }
      }

      const allDocChunks = (
        await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean()
      ).filter((c) => !isBackOfBookIndexChunk(c, doc.pageCount, chapters));

      const pickedMap = new Map();
      const addChunk = (c) => {
        if (c && !pickedMap.has(String(c._id)) && pickedMap.size < 10) {
          pickedMap.set(String(c._id), c);
        }
      };

      if (citedPageSet.size > 0) {
        // 1. Exact cited page chunks first
        for (const c of allDocChunks) {
          for (const p of citedPageSet) {
            if (p >= c.pdfPageStart && p <= c.pdfPageEnd) {
              addChunk(c);
              break;
            }
          }
        }
        // 2. Neighboring +-1 page chunks so quiz has sufficient surrounding textbook context
        if (pickedMap.size < Math.min(8, Math.max(4, safeCount))) {
          for (const c of allDocChunks) {
            for (const p of citedPageSet) {
              if (c.pdfPageStart <= p + 1 && c.pdfPageEnd >= p - 1) {
                addChunk(c);
                break;
              }
            }
          }
        }
      }

      if (pickedMap.size < 3 && allDocChunks.length > 0) {
        const combinedChatQuery = recentExchanges
          .map((ex) => `${ex.userQuestion} ${ex.assistantContent.slice(0, 260)}`)
          .join(' ')
          .slice(0, 1500);
        if (combinedChatQuery.trim()) {
          const qEmbed = await embedText(combinedChatQuery);
          const ranked = hybridRankChunks({
            queryText: combinedChatQuery,
            queryEmbedding: qEmbed,
            items: allDocChunks,
            getText: (c) => c.content,
            getEmbedding: (c) => c.embedding,
            topK: 8,
          });
          for (const r of ranked) {
            addChunk(r.item);
          }
        }
      }

      if (pickedMap.size > 0) {
        sampledChunks = Array.from(pickedMap.values());
        usedChatContext = true;
      }
    }
  }

  if (sampledChunks.length === 0) {
    const queryFilter = { documentId: doc._id };
    if (hasExplicitChapter) {
      queryFilter.chapterIndex = Number(chapterIndex);
    }

    let chunks = await DocumentChunk.find(queryFilter).sort({ chunkIndex: 1 }).lean();
    if (chunks.length === 0 && queryFilter.chapterIndex !== undefined) {
      chunks = await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean();
    }
    if (chunks.length === 0) {
      throw new AppError('Tài liệu chưa có dữ liệu để tạo bài trắc nghiệm', 400, 'CHUNKS_NOT_READY');
    }

    if (!hasExplicitChapter) {
      const nonIndex = chunks.filter((c) => !isBackOfBookIndexChunk(c, doc.pageCount, chapters));
      if (nonIndex.length > 0) {
        chunks = nonIndex;
      }
      // Prefer actual body chapter chunks over front-matter (chapterIndex === 0) when available
      const bodyChunks = chunks.filter((c) => (c.chapterIndex || 0) >= 1);
      if (bodyChunks.length > 0) {
        chunks = bodyChunks;
      }
    }

    // Sample up to 10 representative chunks across selection
    const step = Math.max(1, Math.floor(chunks.length / 10));
    for (let i = 0; i < chunks.length && sampledChunks.length < 10; i += step) {
      sampledChunks.push(chunks[i]);
    }
  }

  const contextText = sampledChunks
    .map(
      (c) =>
        `[pdfPageStart: ${c.pdfPageStart} | pdfPageEnd: ${c.pdfPageEnd}]\n${c.content}`
    )
    .join('\n\n')
    .slice(0, 18000);

  const schema = {
    type: 'OBJECT',
    properties: {
      questions: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            prompt: { type: 'STRING' },
            options: { type: 'ARRAY', items: { type: 'STRING' } },
            correctOptionIndex: { type: 'INTEGER' },
            explanation: { type: 'STRING' },
            sourcePdfPage: { type: 'INTEGER' },
            quoteSnippet: { type: 'STRING' },
          },
          required: [
            'prompt',
            'options',
            'correctOptionIndex',
            'explanation',
            'sourcePdfPage',
            'quoteSnippet',
          ],
        },
      },
    },
    required: ['questions'],
  };

  const chatFocusPrompt =
    usedChatContext && discussedTopics.length > 0
      ? `\nCác vấn đề người đọc vừa hỏi đáp với AI:\n${discussedTopics
          .map((t, idx) => `${idx + 1}. ${t}`)
          .join('\n')}\nHãy ưu tiên đặt câu hỏi kiểm tra mức độ hiểu sâu xoay quanh các khái niệm/nội dung vừa trao đổi ở trên dựa trên văn bản gốc bên dưới.\n`
      : '';

  const generated = await generateStructuredJson({
    systemPrompt: `Bạn là giảng viên ra đề trắc nghiệm. Hãy tạo chính xác ${safeCount} câu hỏi trắc nghiệm (mỗi câu 4 phương án A/B/C/D bằng tiếng Việt) bám sát tài liệu được cung cấp. Mỗi câu phải có sourcePdfPage nằm đúng trong phạm vi [pdfPageStart..pdfPageEnd] của đoạn chứa đáp án và quoteSnippet trích nguyên văn.`,
    userPrompt: `Tài liệu: "${doc.title}"\nSố câu hỏi: ${safeCount}${chatFocusPrompt}\nNội dung tài liệu gốc:\n${contextText}`,
    schema,
    fallbackFn: () => buildDeterministicQuiz({ doc, chunks: sampledChunks, count: safeCount }),
  });

  const rawQuestions = Array.isArray(generated?.questions) ? generated.questions : [];
  const normalizedQuestions = rawQuestions
    .slice(0, safeCount)
    .map((q, idx) => {
      const options = Array.isArray(q?.options) ? q.options.map((o) => String(o)).slice(0, 4) : [];
      while (options.length < 4) {
        options.push(`Phương án ${options.length + 1}`);
      }
      const correctOptionIndex = Math.min(3, Math.max(0, Number(q?.correctOptionIndex) || 0));
      const candidatePage = Number(q?.sourcePdfPage);
      const matchedChunk = findMatchingChunkForPage(sampledChunks, candidatePage);
      const fallbackChunk = sampledChunks[idx % sampledChunks.length];
      const sourcePdfPage = matchedChunk ? candidatePage : fallbackChunk.pdfPageStart;
      const quoteSnippet = String(
        q?.quoteSnippet ||
          String((matchedChunk || fallbackChunk).content || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      ).slice(0, 220);

      return {
        questionId: `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
        prompt: String(q?.prompt || `Câu hỏi ${idx + 1}`).trim(),
        options,
        correctOptionIndex,
        explanation: String(
          q?.explanation || `Xem lại kiến thức tại trang PDF ${sourcePdfPage}.`
        ).trim(),
        sourcePdfPage,
        quoteSnippet,
      };
    });

  if (normalizedQuestions.length === 0) {
    const det = buildDeterministicQuiz({ doc, chunks: sampledChunks, count: safeCount });
    normalizedQuestions.push(...det.questions);
  }

  const session = await AiReadingSession.findOneAndUpdate(
    { userId, documentId: doc._id },
    {
      $push: {
        quizAttempts: {
          chapterIndex: hasExplicitChapter ? Number(chapterIndex) : null,
          questions: normalizedQuestions,
          score: null,
          totalQuestions: normalizedQuestions.length,
          submittedAt: null,
          createdAt: new Date(),
        },
      },
    },
    { upsert: true, new: true }
  );

  const createdAttempt = session.quizAttempts[session.quizAttempts.length - 1];

  return {
    attemptId: String(createdAttempt._id),
    chapterIndex: createdAttempt.chapterIndex,
    basedOnChat: usedChatContext,
    totalQuestions: createdAttempt.totalQuestions,
    questions: createdAttempt.questions.map((q) => ({
      questionId: q.questionId,
      prompt: q.prompt,
      options: q.options,
      sourcePdfPage: q.sourcePdfPage,
    })),
  };
}

/**
 * Grade a quiz attempt and return per-question remediation jump links to sourcePdfPage.
 */
async function submitQuiz({ userId, docId, attemptId, answers = [], user = null }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);
  const session = await AiReadingSession.findOne({ userId, documentId: docId });
  if (!session) {
    throw new AppError('Không tìm thấy phiên làm bài trắc nghiệm', 404, 'SESSION_NOT_FOUND');
  }

  const attempt = session.quizAttempts.id(attemptId);
  if (!attempt) {
    throw new AppError('Không tìm thấy lượt làm bài trắc nghiệm', 404, 'ATTEMPT_NOT_FOUND');
  }

  const answerMap = new Map();
  if (Array.isArray(answers)) {
    answers.forEach((ans, idx) => {
      if (typeof ans === 'number') {
        const q = attempt.questions[idx];
        if (q) answerMap.set(q.questionId, ans);
      } else if (ans && typeof ans === 'object') {
        if (ans.questionId) {
          answerMap.set(String(ans.questionId), Number(ans.selectedOptionIndex));
        } else if (Number.isInteger(ans.questionIndex) && attempt.questions[ans.questionIndex]) {
          answerMap.set(
            attempt.questions[ans.questionIndex].questionId,
            Number(ans.selectedOptionIndex)
          );
        }
      }
    });
  }

  let score = 0;
  const results = attempt.questions.map((q) => {
    const rawSelected = answerMap.has(q.questionId) ? answerMap.get(q.questionId) : null;
    const selectedOptionIndex =
      rawSelected !== null && Number.isFinite(rawSelected) ? rawSelected : null;
    const isCorrect = selectedOptionIndex === q.correctOptionIndex;
    if (isCorrect) score += 1;

    q.selectedOptionIndex = selectedOptionIndex;

    return {
      questionId: q.questionId,
      prompt: q.prompt,
      options: q.options,
      selectedOptionIndex,
      correctOptionIndex: q.correctOptionIndex,
      isCorrect,
      explanation: q.explanation,
      sourcePdfPage: q.sourcePdfPage,
      quoteSnippet: q.quoteSnippet,
    };
  });

  attempt.score = score;
  attempt.submittedAt = new Date();
  await session.save();

  const totalQuestions = attempt.questions.length || 1;
  return {
    attemptId: String(attempt._id),
    chapterIndex: attempt.chapterIndex,
    score,
    totalQuestions: attempt.questions.length,
    percentage: Math.round((score / totalQuestions) * 100),
    submittedAt: attempt.submittedAt,
    results,
  };
}

async function getSessionHistory({ userId, docId, user = null }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);
  const session = await AiReadingSession.findOne({
    userId,
    documentId: docId,
  }).lean();

  if (!session) {
    return {
      messages: [],
      quizAttempts: [],
    };
  }

  return {
    messages: session.messages || [],
    quizAttempts: (session.quizAttempts || []).map((att) => ({
      attemptId: String(att._id),
      chapterIndex: att.chapterIndex,
      score: att.score,
      totalQuestions: att.totalQuestions,
      submittedAt: att.submittedAt,
      createdAt: att.createdAt,
      questions: (att.questions || []).map((q) => ({
        questionId: q.questionId,
        prompt: q.prompt,
        options: q.options,
        selectedOptionIndex: q.selectedOptionIndex,
        ...(att.submittedAt
          ? {
              correctOptionIndex: q.correctOptionIndex,
              explanation: q.explanation,
              quoteSnippet: q.quoteSnippet,
            }
          : {}),
        sourcePdfPage: q.sourcePdfPage,
      })),
    })),
  };
}

function buildDeterministicFlashcards({ doc, chunks, count }) {
  const cards = [];
  const seenKeys = new Set();

  // Pass 1: extract Term: Definition lines
  for (const chunk of chunks) {
    const lines = String(chunk.content || '').split(/\r?\n/);
    for (const line of lines) {
      const defMatch = line.match(/^([A-Za-zÀ-ỹ0-9\s\-()/]{3,60})\s*[:\-–]\s*(.{15,240})$/);
      if (defMatch) {
        const term = defMatch[1].trim();
        const definition = defMatch[2].trim();
        const key = term.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          cards.push({
            front: `Khái niệm "${term}" là gì và có vai trò như thế nào?`,
            back: definition,
            hint: `Xem định nghĩa tại Trang PDF ${chunk.pdfPageStart}${
              chunk.printedPageLabel ? ` (trang in ${chunk.printedPageLabel})` : ''
            }.`,
            pdfPageNumber: chunk.pdfPageStart,
            printedPageLabel: chunk.printedPageLabel || '',
          });
        }
      }
      if (cards.length >= count) break;
    }
    if (cards.length >= count) break;
  }

  // Pass 2: extract informative sentences
  if (cards.length < count) {
    const sentenceEntries = [];
    for (const chunk of chunks) {
      for (const sentence of splitSentences(chunk.content)) {
        if (sentence.length >= 25 && sentence.length <= 280) {
          sentenceEntries.push({
            sentence,
            pdfPageNumber: chunk.pdfPageStart,
            printedPageLabel: chunk.printedPageLabel || '',
          });
        }
      }
    }

    const step = Math.max(1, Math.floor(sentenceEntries.length / Math.max(1, count)));
    for (let i = 0; i < sentenceEntries.length && cards.length < count; i += step) {
      const entry = sentenceEntries[i];
      const key = entry.sentence.slice(0, 60).toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const words = entry.sentence.split(/\s+/);
      const topicLead = words.slice(0, Math.min(8, words.length)).join(' ').replace(/[,:;.]+$/, '');
      cards.push({
        front: `Theo tài liệu "${doc.title}" (Tr. PDF ${entry.pdfPageNumber}), nội dung cốt lõi về "${topicLead}..." là gì?`,
        back: entry.sentence,
        hint: `Gợi ý từ khóa mở đầu: "${words.slice(0, Math.min(4, words.length)).join(' ')}..." (Trang PDF ${entry.pdfPageNumber}).`,
        pdfPageNumber: entry.pdfPageNumber,
        printedPageLabel: entry.printedPageLabel,
      });
    }
  }

  // Pass 3: guarantee at least 1 card even for very short synthetic PDFs
  if (cards.length === 0 && chunks.length > 0) {
    const fallbackCount = Math.min(count, chunks.length);
    for (let i = 0; i < fallbackCount; i += 1) {
      const ch = chunks[i];
      const rawText = String(ch.content || '').replace(/\s+/g, ' ').trim();
      cards.push({
        front: `Trình bày nội dung trọng tâm tại Trang PDF ${ch.pdfPageStart} của "${doc.title}"?`,
        back: rawText.slice(0, 260) || `Kiến thức trọng tâm tại Trang PDF ${ch.pdfPageStart}.`,
        hint: `Tham chiếu trực tiếp Trang PDF ${ch.pdfPageStart}.`,
        pdfPageNumber: ch.pdfPageStart,
        printedPageLabel: ch.printedPageLabel || '',
      });
    }
  }

  return { cards: cards.slice(0, count) };
}

/**
 * Generate interactive study flashcards grounded to exact PDF pages.
 */
async function generateFlashcards({ docId, chapterIndex = null, count = 6, user = null }) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  const safeCount = Math.min(15, Math.max(2, Number(count) || 6));
  const hasChapterFilter =
    chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== '';

  const queryFilter = { documentId: doc._id };
  if (hasChapterFilter) {
    queryFilter.chapterIndex = Number(chapterIndex);
  }

  let chunks = await DocumentChunk.find(queryFilter).sort({ chunkIndex: 1 }).lean();
  if (chunks.length === 0 && hasChapterFilter) {
    chunks = await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean();
  }
  if (chunks.length === 0) {
    throw new AppError('Tài liệu chưa có dữ liệu để tạo thẻ ghi nhớ', 400, 'CHUNKS_NOT_READY');
  }

  if (!hasChapterFilter) {
    const bodyChunks = chunks.filter((c) => (c.chapterIndex || 0) >= 1);
    if (bodyChunks.length > 0) {
      chunks = bodyChunks;
    }
  }

  const step = Math.max(1, Math.floor(chunks.length / 10));
  const sampledChunks = [];
  for (let i = 0; i < chunks.length && sampledChunks.length < 10; i += step) {
    sampledChunks.push(chunks[i]);
  }

  const contextText = sampledChunks
    .map(
      (c) =>
        `[pdfPageStart: ${c.pdfPageStart} | pdfPageEnd: ${c.pdfPageEnd} | printed: ${
          c.printedPageLabel || 'N/A'
        }]\n${c.content}`
    )
    .join('\n\n')
    .slice(0, 18000);

  const schema = {
    type: 'OBJECT',
    properties: {
      cards: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            front: { type: 'STRING' },
            back: { type: 'STRING' },
            hint: { type: 'STRING' },
            pdfPageNumber: { type: 'INTEGER' },
          },
          required: ['front', 'back', 'hint', 'pdfPageNumber'],
        },
      },
    },
    required: ['cards'],
  };

  const generated = await generateStructuredJson({
    systemPrompt: `Bạn là trợ lý ôn tập đại học. Hãy tạo chính xác ${safeCount} thẻ Flashcard học thuật bằng tiếng Việt bám sát tài liệu được cung cấp. Mỗi thẻ gồm front (câu hỏi/khái niệm gợi nhớ ngắn gọn), back (câu trả lời rõ ràng, chính xác theo sách), hint (gợi ý ngắn không lộ toàn bộ đáp án), và pdfPageNumber PHẢI nằm trong phạm vi [pdfPageStart..pdfPageEnd] của đoạn tương ứng.`,
    userPrompt: `Tài liệu: "${doc.title}"\nSố lượng flashcard: ${safeCount}\n\nNội dung:\n${contextText}`,
    schema,
    fallbackFn: () =>
      buildDeterministicFlashcards({ doc, chunks: sampledChunks, count: safeCount }),
  });

  const rawCards = Array.isArray(generated?.cards) ? generated.cards : [];
  let cards = rawCards
    .filter((c) => c?.front && c?.back)
    .slice(0, safeCount)
    .map((c, idx) => {
      const candidatePage = Number(c.pdfPageNumber);
      const matchedChunk = findMatchingChunkForPage(sampledChunks, candidatePage);
      const fallbackChunk = sampledChunks[idx % sampledChunks.length];
      const pdfPageNumber = matchedChunk ? candidatePage : fallbackChunk.pdfPageStart;
      const printedPageLabel =
        (matchedChunk || fallbackChunk)?.printedPageLabel || '';

      return {
        cardId: `fc_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
        front: String(c.front).trim(),
        back: String(c.back).trim(),
        hint:
          String(c.hint || '').trim() ||
          `Xem lại nội dung tại Trang PDF ${pdfPageNumber}.`,
        pdfPageNumber,
        printedPageLabel,
      };
    });

  if (cards.length === 0) {
    const det = buildDeterministicFlashcards({
      doc,
      chunks: sampledChunks,
      count: safeCount,
    });
    cards = det.cards.map((c, idx) => ({
      cardId: `fc_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
      front: c.front,
      back: c.back,
      hint: c.hint,
      pdfPageNumber: c.pdfPageNumber,
      printedPageLabel: c.printedPageLabel || '',
    }));
  }

  return {
    documentId: String(doc._id),
    chapterIndex: hasChapterFilter ? Number(chapterIndex) : null,
    totalCards: cards.length,
    cards,
  };
}

function enforceCompareDocumentAccess(doc, user) {
  try {
    const m3Service = require('../m3-digital/m3.service');
    if (m3Service && typeof m3Service.enforceDocumentAccess === 'function') {
      m3Service.enforceDocumentAccess(doc, user);
    }
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
  }

  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(user?.role);
  const isUploader =
    user?._id && doc.uploadedById && String(doc.uploadedById) === String(user._id);
  if (isStaff || isUploader) {
    return;
  }

  if (doc.isRevoked) {
    throw new AppError(
      doc.revokedReason
        ? `Tài liệu "${doc.title}" đã bị thu hồi quyền truy cập: ${doc.revokedReason}`
        : `Tài liệu "${doc.title}" đã bị thu hồi quyền truy cập`,
      403,
      'DOC_REVOKED'
    );
  }

  const now = new Date();
  if (doc.availableFrom && new Date(doc.availableFrom) > now) {
    throw new AppError(
      `Tài liệu "${doc.title}" chưa đến thời gian mở truy cập`,
      403,
      'DOC_NOT_YET_AVAILABLE'
    );
  }
  if (doc.availableUntil && new Date(doc.availableUntil) < now) {
    throw new AppError(
      `Tài liệu "${doc.title}" đã hết hạn truy cập`,
      403,
      'DOC_EXPIRED'
    );
  }
  if (
    Array.isArray(doc.allowedRoles) &&
    doc.allowedRoles.length > 0 &&
    (!user || !doc.allowedRoles.includes(user.role))
  ) {
    throw new AppError(
      'Vai trò tài khoản của bạn không nằm trong nhóm được cấp quyền đọc tài liệu này',
      403,
      'DOC_ROLE_FORBIDDEN'
    );
  }
}

function buildDeterministicDocComparison({ topic, perDocEvidence }) {
  const tokenFreqAcrossDocs = new Map();
  const perDocTokenSets = [];

  const documentBreakdown = perDocEvidence.map((ev) => {
    const combinedText = ev.retrievedChunks.map((c) => c.content).join(' ');
    const docTokens = new Set(extractContentTokens(combinedText));
    perDocTokenSets.push(docTokens);
    for (const tok of docTokens) {
      tokenFreqAcrossDocs.set(tok, (tokenFreqAcrossDocs.get(tok) || 0) + 1);
    }

    const bestSnippet =
      ev.topCitations[0]?.quoteSnippet ||
      String(ev.retrievedChunks[0]?.content || '').replace(/\s+/g, ' ').trim().slice(0, 220);

    const keyPerspective =
      ev.topCitations.length > 0
        ? `Tài liệu "${ev.doc.title}" đề cập tới chủ đề "${topic}" tại Trang PDF ${ev.topCitations
            .map((c) => c.pdfPageNumber)
            .join(', ')}: ${bestSnippet}`
        : `Tài liệu "${ev.doc.title}" hiện chưa có đoạn văn bản phù hợp trực tiếp với chủ đề "${topic}".`;

    return {
      documentId: String(ev.doc._id),
      title: ev.doc.title,
      keyPerspective,
      citations: ev.topCitations,
    };
  });

  const sharedTokens = Array.from(tokenFreqAcrossDocs.entries())
    .filter(([, count]) => count >= 2)
    .map(([tok]) => tok)
    .slice(0, 8);

  const commonPoints = [];
  if (sharedTokens.length > 0) {
    commonPoints.push(
      `Các tài liệu cùng chia sẻ nhóm thuật ngữ/khái niệm cốt lõi liên quan đến "${topic}": ${sharedTokens.join(', ')}.`
    );
  }
  const docsWithEvidence = perDocEvidence.filter((ev) => ev.topCitations.length > 0);
  if (docsWithEvidence.length >= 2) {
    commonPoints.push(
      `Cả ${docsWithEvidence.length} tài liệu đều cung cấp dẫn chứng trực tiếp trong văn bản cho phép đối chiếu theo từng trang PDF.`
    );
  }
  if (commonPoints.length === 0) {
    commonPoints.push(
      `Các tài liệu được chọn cùng thuộc kho học liệu số SmartLib để tham chiếu xoay quanh chủ đề "${topic}".`
    );
  }

  const differences = documentBreakdown.map((item, idx) => {
    const ev = perDocEvidence[idx];
    const pageSummary =
      item.citations.length > 0
        ? `tập trung tại Trang PDF ${item.citations.map((c) => c.pdfPageNumber).join(', ')}`
        : 'chưa tìm thấy dẫn chứng chi tiết cho chủ đề này';
    const docTypeTag = ev.doc.docType ? ` (${ev.doc.docType})` : '';
    return `**${item.title}**${docTypeTag}: ${pageSummary} — nhấn mạnh góc tiếp cận riêng theo ngữ cảnh giáo trình.`;
  });

  const synthesisLines = [
    `### Tổng hợp đối chiếu chủ đề: "${topic}"`,
    '',
    `Đã truy xuất ngữ cảnh từ **${perDocEvidence.length} tài liệu số** để so sánh quan điểm và dẫn chứng:`,
    '',
    ...documentBreakdown.map(
      (item, idx) =>
        `${idx + 1}. **${item.title}**: ${item.keyPerspective}`
    ),
  ];

  return {
    synthesisMarkdown: synthesisLines.join('\n'),
    commonPoints,
    differences,
    documentBreakdown,
  };
}

/**
 * Cross-document grounded AI comparison across 2..4 digital documents.
 */
async function compareDocuments({ user, documentIds = [], topic }) {
  const uniqueIds = Array.from(
    new Set(
      (Array.isArray(documentIds) ? documentIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );

  if (uniqueIds.length < 2) {
    throw new AppError(
      'Cần chọn ít nhất 2 tài liệu khác nhau để đối chiếu',
      400,
      'INVALID_COMPARE_DOCS'
    );
  }

  const docsRaw = await DigitalDocument.find({ _id: { $in: uniqueIds } })
    .select('-embedding')
    .lean();
  if (docsRaw.length !== uniqueIds.length) {
    throw new AppError('Một hoặc nhiều tài liệu không tồn tại', 404, 'DOCUMENT_NOT_FOUND');
  }

  const docMap = new Map(docsRaw.map((d) => [String(d._id), d]));
  const docs = uniqueIds.map((id) => docMap.get(id)).filter(Boolean);

  for (const doc of docs) {
    enforceCompareDocumentAccess(doc, user);
  }

  const cleanTopic = String(topic || '').trim();
  const queryEmbedding = await embedText(cleanTopic);

  const perDocEvidence = [];
  for (const doc of docs) {
    const chunks = await DocumentChunk.find({ documentId: doc._id })
      .sort({ chunkIndex: 1 })
      .lean();

    const ranked =
      chunks.length > 0
        ? hybridRankChunks({
            queryText: cleanTopic,
            queryEmbedding,
            items: chunks,
            getText: (c) => c.content,
            getEmbedding: (c) => c.embedding,
            topK: 4,
          })
        : [];

    const retrievedChunks = ranked.map((r) => r.item);
    const topCitations = [];
    const seenPages = new Set();
    for (const entry of ranked) {
      const ch = entry.item;
      if (!ch || seenPages.has(ch.pdfPageStart)) continue;
      seenPages.add(ch.pdfPageStart);
      const snippet =
        splitSentences(ch.content)[0] ||
        String(ch.content || '').replace(/\s+/g, ' ').trim();
      topCitations.push({
        pdfPageNumber: ch.pdfPageStart,
        printedPageLabel: ch.printedPageLabel || '',
        quoteSnippet: snippet.slice(0, 200),
      });
      if (topCitations.length >= 3) break;
    }

    perDocEvidence.push({
      doc,
      ranked,
      retrievedChunks,
      topCitations,
    });
  }

  const evidenceContext = perDocEvidence
    .map(
      (ev, idx) =>
        `=== TÀI LIỆU ${idx + 1} | documentId: ${ev.doc._id} | Tiêu đề: "${ev.doc.title}" ===\n` +
        (ev.retrievedChunks.length > 0
          ? ev.retrievedChunks
              .map(
                (c) =>
                  `[pdfPageStart: ${c.pdfPageStart} | pdfPageEnd: ${c.pdfPageEnd} | printed: ${
                    c.printedPageLabel || 'N/A'
                  }]\n${c.content}`
              )
              .join('\n---\n')
          : '(Chưa có đoạn văn bản chỉ mục cho tài liệu này)')
    )
    .join('\n\n')
    .slice(0, 22000);

  const schema = {
    type: 'OBJECT',
    properties: {
      synthesisMarkdown: { type: 'STRING' },
      commonPoints: { type: 'ARRAY', items: { type: 'STRING' } },
      differences: { type: 'ARRAY', items: { type: 'STRING' } },
      documentBreakdown: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            documentId: { type: 'STRING' },
            keyPerspective: { type: 'STRING' },
            citations: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  pdfPageNumber: { type: 'INTEGER' },
                  printedPageLabel: { type: 'STRING' },
                  quoteSnippet: { type: 'STRING' },
                },
                required: ['pdfPageNumber', 'printedPageLabel', 'quoteSnippet'],
              },
            },
          },
          required: ['documentId', 'keyPerspective', 'citations'],
        },
      },
    },
    required: ['synthesisMarkdown', 'commonPoints', 'differences', 'documentBreakdown'],
  };

  const fallbackCompare = () =>
    buildDeterministicDocComparison({ topic: cleanTopic, perDocEvidence });

  const generated = await generateStructuredJson({
    systemPrompt: [
      'Bạn là trợ lý nghiên cứu học thuật AI chuyên đối chiếu đa tài liệu.',
      'QUY TẮC NGHIÊM NGẶT:',
      '1. CHỈ sử dụng nội dung từ các đoạn ngữ cảnh của từng tài liệu được cung cấp.',
      '2. Phân tích rõ điểm tương đồng (commonPoints), điểm khác biệt/bổ sung (differences), và góc nhìn chính của từng tài liệu (documentBreakdown) theo đúng documentId.',
      '3. Mỗi citation PHẢI có pdfPageNumber nằm đúng trong [pdfPageStart..pdfPageEnd] của tài liệu tương ứng.',
      '4. Trình bày tiếng Việt học thuật, rõ ràng, synthesisMarkdown chuẩn Markdown.',
    ].join('\n'),
    userPrompt: `Chủ đề đối chiếu: "${cleanTopic}"\n\nNgữ cảnh truy xuất từ các tài liệu:\n${evidenceContext}`,
    schema,
    fallbackFn: fallbackCompare,
  });

  const fallbackData = fallbackCompare();
  const rawBreakdownList = Array.isArray(generated?.documentBreakdown)
    ? generated.documentBreakdown
    : [];
  const rawBreakdownMap = new Map(
    rawBreakdownList
      .filter((item) => item?.documentId)
      .map((item) => [String(item.documentId).trim(), item])
  );

  const documentBreakdown = perDocEvidence.map((ev, idx) => {
    const idStr = String(ev.doc._id);
    const rawItem = rawBreakdownMap.get(idStr) || rawBreakdownList[idx] || null;
    let validatedCitations = validateCitationsAgainstChunks(
      rawItem?.citations,
      ev.retrievedChunks
    );
    if (validatedCitations.length === 0 && ev.topCitations.length > 0) {
      validatedCitations = ev.topCitations;
    }

    const fallbackItem = fallbackData.documentBreakdown[idx];
    return {
      documentId: idStr,
      title: ev.doc.title,
      keyPerspective:
        String(rawItem?.keyPerspective || '').trim() || fallbackItem.keyPerspective,
      citations: validatedCitations,
    };
  });

  const commonPoints = (Array.isArray(generated?.commonPoints)
    ? generated.commonPoints
    : []
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 6);

  const differences = (Array.isArray(generated?.differences)
    ? generated.differences
    : []
  )
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 6);

  return {
    topic: cleanTopic,
    synthesisMarkdown:
      String(generated?.synthesisMarkdown || '').trim() ||
      fallbackData.synthesisMarkdown,
    commonPoints: commonPoints.length > 0 ? commonPoints : fallbackData.commonPoints,
    differences: differences.length > 0 ? differences : fallbackData.differences,
    documentBreakdown,
  };
}

async function clearSessionHistory({ userId, docId, user = null }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  enforceAiDocumentAccess(doc, user);

  await AiReadingSession.findOneAndUpdate(
    { userId, documentId: doc._id },
    { $set: { messages: [] } }
  );

  return {
    cleared: true,
    documentId: String(doc._id),
  };
}

module.exports = {
  summarizeChapter,
  summarizeWholeBook,
  askDocumentQuestion,
  explainSelection,
  submitMessageFeedback,
  generateQuiz,
  submitQuiz,
  generateFlashcards,
  compareDocuments,
  getSessionHistory,
  clearSessionHistory,
  validateCitationsAgainstChunks,
  computeGroundingConfidence,
  getLevelPromptInstruction,
  formatDeterministicLevelPrefix,
};
