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

function splitSentences(text = '') {
  return String(text || '')
    .replace(/\r?\n+/g, '. ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 20 && !/\.{3,}/.test(s));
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
async function summarizeChapter({ docId, chapterIndex }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }

  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const targetChapter =
    chapters.find((c) => Number(c.chapterIndex) === Number(chapterIndex)) ||
    (chapters.length > 0 ? chapters[0] : null);

  if (!targetChapter) {
    throw new AppError('Tài liệu chưa có danh sách chương. Vui lòng lập chỉ mục trước.', 400, 'NO_CHAPTERS');
  }

  const startMs = Date.now();
  const cached = await AiChapterCache.findOne({
    documentId: doc._id,
    chapterIndex: targetChapter.chapterIndex,
  }).lean();

  if (cached) {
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
      'Chưa có dữ liệu đoạn văn bản cho chương này. Hãy chạy Reindex trước.',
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

  const saved = await AiChapterCache.findOneAndUpdate(
    { documentId: doc._id, chapterIndex: targetChapter.chapterIndex },
    {
      $set: {
        chapterTitle: targetChapter.title,
        overview,
        keyPoints,
        keyTerms,
        selfCheckQuestions,
        generatedByModel: isGeminiConfigured() ? 'gemini-2.5-flash' : 'local-deterministic-fallback',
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

function buildDeterministicRagAnswer({ doc, question, ranked }) {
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

  if (
    !best ||
    best.kwScore < 0.28 ||
    (contentTokens.length >= 3 &&
      (bestSentenceOverlap.hits < 2 || (bestChunkOverlap.hits < 2 && bestChunkOverlap.coverage < 0.42)))
  ) {
    return {
      isAnsweredInBook: false,
      answerMarkdown: `Xin lỗi, câu hỏi **"${question}"** nằm ngoài phạm vi kiến thức được trình bày trong tài liệu *"${doc.title}"*. Tôi chỉ trả lời dựa trên nội dung có trong giáo trình để đảm bảo không suy diễn sai lệch.`,
      citations: [],
      suggestedFollowUps: buildOnTopicFollowUps(doc, topChunks),
    };
  }

  const chosen = scoredSentences.slice(0, 3).filter((s) => s.combined > 0.15);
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

  return {
    isAnsweredInBook: true,
    answerMarkdown: `Dựa trên nội dung trong **"${doc.title}"**:\n\n${bullets.join('\n')}`,
    citations,
    suggestedFollowUps: buildOnTopicFollowUps(doc, topChunks),
  };
}

/**
 * Grounded RAG Q&A with strict anti-hallucination citation post-validation.
 */
async function askDocumentQuestion({ userId, docId, question, chapterIndex = null }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }

  const queryFilter = { documentId: doc._id };
  if (chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== '') {
    queryFilter.chapterIndex = Number(chapterIndex);
  }

  let chunks = await DocumentChunk.find(queryFilter).sort({ chunkIndex: 1 }).lean();
  if (chunks.length === 0 && queryFilter.chapterIndex !== undefined) {
    chunks = await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean();
  }

  if (chunks.length === 0) {
    return {
      isAnsweredInBook: false,
      answerMarkdown:
        'Tài liệu này chưa có chỉ mục văn bản (hoặc đang xử lý). Vui lòng đợi hoàn tất bóc tách PDF hoặc bấm Lập chỉ mục lại.',
      citations: [],
      suggestedFollowUps: [],
    };
  }

  const queryEmbedding = await embedText(question);
  const ranked = hybridRankChunks({
    queryText: question,
    queryEmbedding,
    items: chunks,
    getText: (c) => c.content,
    getEmbedding: (c) => c.embedding,
    topK: 8,
  });

  const retrievedChunks = ranked.map((r) => r.item);
  const bestKeyword = Math.max(...ranked.map((r) => r.keywordScore));
  const bestCosine = Math.max(...ranked.map((r) => r.cosineScore));

  // Check meaningful non-stopword overlap to block clearly out-of-scope queries early
  const contentTokens = extractContentTokens(question);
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
    (contentTokens.length >= 3 && maxOverlap.coverage < 0.42 && bestCosine < 0.72) ||
    (contentTokens.length >= 2 && maxOverlap.hits < 2 && maxOverlap.coverage < 0.35 && bestCosine < 0.72) ||
    (bestKeyword < 0.22 && contentKeywordScore < 0.25 && bestCosine < 0.35);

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
      ].join('\n'),
      userPrompt: `Tài liệu: "${doc.title}"\nCâu hỏi của sinh viên: "${question}"\n\nCác đoạn ngữ cảnh truy xuất:\n${labeledContext}`,
      schema,
      fallbackFn: () => buildDeterministicRagAnswer({ doc, question, ranked }),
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
              createdAt: new Date(),
            },
            {
              role: 'ASSISTANT',
              mode: 'QA',
              content: finalResult.answerMarkdown,
              isAnsweredInBook: finalResult.isAnsweredInBook,
              citations: finalResult.citations,
              suggestedFollowUps: finalResult.suggestedFollowUps,
              createdAt: new Date(),
            },
          ],
        },
      },
    },
    { upsert: true, new: true }
  );

  return finalResult;
}

/**
 * Explain highlighted PDF selection grounded in surrounding page chunks.
 */
async function explainSelection({ userId, docId, selectedText, pdfPageNumber }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }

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

    return {
      answerMarkdown: [
        `**Giải thích đoạn văn bản tại ${pageTag}:**`,
        `> "${cleanSelected.slice(0, 260)}"`,
        '',
        firstContextSentence
          ? `- **Ngữ cảnh xung quanh trong giáo trình:** ${firstContextSentence}`
          : `- **Ý nghĩa chính:** Đoạn trích trên nêu trực tiếp khái niệm/quy tắc trọng tâm tại ${pageTag} của tài liệu *"${doc.title}"*.`,
        `- **Gợi ý ghi nhớ:** Hãy đối chiếu khái niệm này với ví dụ hoặc định nghĩa đi kèm ngay trong cùng mục tại ${pageTag}.`,
      ].join('\n'),
      suggestedFollowUps: [
        `Cho ví dụ minh họa về đoạn này tại trang PDF ${safePage}?`,
        `Nội dung ở trang ${safePage} liên quan gì đến các phần trước?`,
      ],
    };
  };

  const aiResult = await generateStructuredJson({
    systemPrompt:
      'Bạn là gia sư AI. Hãy giải thích đoạn văn bản sinh viên vừa bôi đen trên trang PDF bằng tiếng Việt dễ hiểu, kèm ví dụ hoặc ý nghĩa học thuật dựa trên ngữ cảnh xung quanh trang đó.',
    userPrompt: `Tài liệu: "${doc.title}"\nTrang PDF đang đọc: ${safePage}\nĐoạn bôi đen: "${selectedText}"\n\nNgữ cảnh xung quanh:\n${contextText || '(Không có thêm ngữ cảnh)'}`,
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
              createdAt: new Date(),
            },
            {
              role: 'ASSISTANT',
              mode: 'EXPLAIN_SELECTION',
              content: answerMarkdown,
              isAnsweredInBook: true,
              citations,
              suggestedFollowUps,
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
async function generateQuiz({ userId, docId, chapterIndex = null, count = 5 }) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }

  const safeCount = Math.min(15, Math.max(1, Number(count) || 5));
  const queryFilter = { documentId: doc._id };
  if (chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== '') {
    queryFilter.chapterIndex = Number(chapterIndex);
  }

  let chunks = await DocumentChunk.find(queryFilter).sort({ chunkIndex: 1 }).lean();
  if (chunks.length === 0 && queryFilter.chapterIndex !== undefined) {
    chunks = await DocumentChunk.find({ documentId: doc._id }).sort({ chunkIndex: 1 }).lean();
  }
  if (chunks.length === 0) {
    throw new AppError('Tài liệu chưa có dữ liệu để tạo quiz', 400, 'CHUNKS_NOT_READY');
  }

  // Prefer actual body chapter chunks over front-matter (chapterIndex === 0) when available
  const bodyChunks = chunks.filter((c) => (c.chapterIndex || 0) >= 1);
  if (bodyChunks.length > 0) {
    chunks = bodyChunks;
  }

  // Sample up to 10 representative chunks across selection
  const step = Math.max(1, Math.floor(chunks.length / 10));
  const sampledChunks = [];
  for (let i = 0; i < chunks.length && sampledChunks.length < 10; i += step) {
    sampledChunks.push(chunks[i]);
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

  const generated = await generateStructuredJson({
    systemPrompt: `Bạn là giảng viên ra đề trắc nghiệm. Hãy tạo chính xác ${safeCount} câu hỏi trắc nghiệm (mỗi câu 4 phương án A/B/C/D bằng tiếng Việt) bám sát tài liệu được cung cấp. Mỗi câu phải có sourcePdfPage nằm đúng trong phạm vi [pdfPageStart..pdfPageEnd] của đoạn chứa đáp án và quoteSnippet trích nguyên văn.`,
    userPrompt: `Tài liệu: "${doc.title}"\nSố câu hỏi: ${safeCount}\n\nNội dung:\n${contextText}`,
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
          chapterIndex:
            chapterIndex !== null && chapterIndex !== undefined && chapterIndex !== ''
              ? Number(chapterIndex)
              : null,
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
async function submitQuiz({ userId, docId, attemptId, answers = [] }) {
  const session = await AiReadingSession.findOne({ userId, documentId: docId });
  if (!session) {
    throw new AppError('Không tìm thấy phiên làm bài quiz', 404, 'SESSION_NOT_FOUND');
  }

  const attempt = session.quizAttempts.id(attemptId);
  if (!attempt) {
    throw new AppError('Không tìm thấy lượt làm bài quiz', 404, 'ATTEMPT_NOT_FOUND');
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

async function getSessionHistory({ userId, docId }) {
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

module.exports = {
  summarizeChapter,
  askDocumentQuestion,
  explainSelection,
  generateQuiz,
  submitQuiz,
  getSessionHistory,
  validateCitationsAgainstChunks,
};
