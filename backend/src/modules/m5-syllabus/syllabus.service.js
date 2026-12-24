const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const { BookTitle, DigitalDocument, SyllabusAnalysis } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { decodeUtf8FileName } = require('../../shared/utils/utf8FileName');
const { getBookAvailabilityMap, formatShelfLocation } = require('../../shared/services/availability.service');
const { embedText, generateStructuredJson } = require('../../shared/services/aiProvider.service');
const {
  normalizeText,
  tokenize,
  computeKeywordScore,
  hybridRankItems,
} = require('../../shared/services/vectorSearch.service');

let pdfjsLibPromise = null;
async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsLibPromise;
}

const STOPWORDS = new Set([
  'va', 'cua', 'cho', 'trong', 'voi', 'cac', 'nhung', 'mot', 'tai', 'tu', 'den',
  'la', 've', 'theo', 'hoc', 'phan', 'mon', 'tuan', 'chuong', 'bai', 'gioi', 'thieu',
  'tong', 'quan', 'co', 'ban', 'nang', 'cao', 'ung', 'dung', 'the', 'and', 'of', 'for',
  'in', 'to', 'with', 'introduction', 'overview', 'chapter', 'week', 'module', 'topic',
  'thuat', 'truyen', 'thong', 'nghe', 'su', 'cach', 'giai', 'phap', 'thiet', 'ke',
]);

const SHORT_DOMAIN_TOKENS = new Set(['ai', 'os', 'db', 'io', 'qa', 'qc', 'ml', 'ui', 'ux']);

function isAdequateTopicMatch(week, rankEntry, item) {
  if (!rankEntry || !item) return false;
  const queryText = [week.topicTitle, ...(week.keywords || [])].filter(Boolean).join(' ');
  const domainTokens = Array.from(
    new Set(
      tokenize(queryText).filter(
        (t) => !STOPWORDS.has(t) && (t.length >= 3 || SHORT_DOMAIN_TOKENS.has(t))
      )
    )
  );

  const coreText = [
    item.title,
    item.category,
    Array.isArray(item.keywords) ? item.keywords.join(' ') : '',
  ]
    .filter(Boolean)
    .join(' ');
  const fullText = `${coreText} ${item.description || ''} ${item.tableOfContents || ''}`;

  const coreTokenSet = new Set(tokenize(coreText));
  const fullTokenSet = new Set(tokenize(fullText));

  let coreHits = 0;
  let fullHits = 0;
  for (const tok of domainTokens) {
    if (coreTokenSet.has(tok)) coreHits += 1;
    if (fullTokenSet.has(tok)) fullHits += 1;
  }

  const coverage = domainTokens.length > 0 ? fullHits / domainTokens.length : 0;

  // Require real domain overlap (prevents 1-word generic syllable false positives)
  if (domainTokens.length >= 2) {
    const hasSolidOverlap = coreHits >= 2 || (fullHits >= 2 && coverage >= 0.35);
    const hasHighSemanticMatch = rankEntry.cosineScore >= 0.58 && coreHits >= 1;
    return (
      (hasSolidOverlap && rankEntry.keywordScore >= 0.9) ||
      hasHighSemanticMatch
    );
  }

  return coreHits >= 1 && rankEntry.keywordScore >= 1.2;
}

async function extractPdfTextFromFile(filePath) {
  const pdfjs = await getPdfJs();
  const rawBuffer = await fs.promises.readFile(filePath);
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(rawBuffer),
    useSystemFonts: true,
    verbosity: 0,
  });
  const pdfDoc = await loadingTask.promise;
  const pages = [];
  const total = pdfDoc.numPages || 0;
  for (let i = 1; i <= total; i += 1) {
    const page = await pdfDoc.getPage(i);
    const content = await page.getTextContent();
    const strings = content.items.map((item) => item.str || '').filter(Boolean);
    pages.push(strings.join(' '));
  }
  if (typeof pdfDoc.destroy === 'function') {
    await pdfDoc.destroy();
  }
  return pages.join('\n');
}

async function extractSyllabusText(file, syllabusText = '') {
  let fileText = '';
  let sourceFileName = 'syllabus-text';

  if (file) {
    sourceFileName = decodeUtf8FileName(file.originalname || path.basename(file.path));
    const ext = path.extname(sourceFileName).toLowerCase();
    try {
      if (ext === '.pdf') {
        fileText = await extractPdfTextFromFile(file.path);
      } else if (ext === '.docx') {
        const res = await mammoth.extractRawText({ path: file.path });
        fileText = res?.value || '';
      } else if (ext === '.txt' || ext === '.md') {
        fileText = await fs.promises.readFile(file.path, 'utf8');
      } else {
        throw new AppError(
          'Định dạng tệp không được hỗ trợ. Vui lòng tải lên .pdf, .docx hoặc .txt',
          400,
          'UNSUPPORTED_FILE_TYPE'
        );
      }
    } finally {
      fs.promises.unlink(file.path).catch(() => {});
    }
  }

  const combined = [fileText.trim(), String(syllabusText || '').trim()].filter(Boolean).join('\n\n');
  if (!combined || combined.length < 10) {
    throw new AppError(
      'Nội dung đề cương quá ngắn hoặc không thể đọc được. Vui lòng kiểm tra file hoặc dán nội dung đề cương.',
      400,
      'EMPTY_SYLLABUS'
    );
  }

  return { rawText: combined, sourceFileName };
}

function extractKeywordsFromText(text, maxCount = 6) {
  const tokens = tokenize(text).filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  const unique = [];
  const seen = new Set();
  for (const tok of tokens) {
    if (!seen.has(tok)) {
      seen.add(tok);
      unique.push(tok);
      if (unique.length >= maxCount) break;
    }
  }
  return unique;
}

function parseReferenceLine(line) {
  const cleaned = line
    .replace(/^\s*(?:\[\d+\]|\d+[.)]|[-*•])\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 6) return null;

  const isbnMatch = cleaned.match(/(?:ISBN(?:-1[03])?:?\s*)?((?:97[89][-\s]?)?(?:\d[-\s]?){9,12}[\dXx])/i);
  const isbn = isbnMatch ? isbnMatch[1].replace(/[-\s]/g, '').toUpperCase() : '';

  let withoutIsbn = isbnMatch ? cleaned.replace(isbnMatch[0], '').trim() : cleaned;
  withoutIsbn = withoutIsbn.replace(/[,;.\-\s]+$/, '').trim();

  let authors = '';
  let rawTitle = withoutIsbn;

  const dashSplit = withoutIsbn.split(/\s+[–—-]\s+/);
  if (dashSplit.length >= 2) {
    if (dashSplit[0].length <= 60 && dashSplit[1].length >= 6) {
      authors = dashSplit[0].trim();
      rawTitle = dashSplit.slice(1).join(' - ').trim();
    }
  } else {
    const commaAuthor = withoutIsbn.match(/^([^.(]+)\s*\((?:19|20)\d{2}\)[.,:\s]+(.+)$/);
    if (commaAuthor) {
      authors = commaAuthor[1].trim();
      rawTitle = commaAuthor[2].trim();
    }
  }

  rawTitle = rawTitle.replace(/^["'“”]|["'“”]$/g, '').trim();
  if (!rawTitle || rawTitle.length < 4) return null;

  return {
    rawTitle,
    authors,
    isbn,
  };
}

const BOILERPLATE_HEADER_PATTERNS = [
  /^bo giao duc va dao tao\b/,
  /^bo lao dong thuong binh/,
  /^cong hoa xa hoi chu nghia viet nam/,
  /^doc lap[\s\-–]*tu do[\s\-–]*hanh phuc/,
  /^truong dai hoc\b/,
  /^dai hoc quoc gia\b/,
  /^hoc vien\b/,
  /^khoa\s+[a-z0-9]/,
  /^bo mon\s+[a-z0-9]/,
  /^trung tam\b/,
  /^de cuong chi tiet(\s+(hoc phan|mon hoc))?$/,
  /^chuong trinh dao tao\b/,
  /^muc luc$/,
  /^danh muc (bang|hinh|tu viet tat)/,
  /^tp\.?\s*(ho chi minh|hcm)\b/,
  /^nam hoc\b/,
];

const ADMIN_SECTION_PATTERNS = [
  /^(thong tin chung|thong tin hoc phan|mo ta hoc phan|muc tieu hoc phan|chuan dau ra)/,
  /^(phuong phap danh gia|thang diem|quy dinh|noi quy|nhiem vu cua sinh vien)/,
  /^(loi cam on|loi mo dau|muc luc|danh muc bang|danh muc hinh|danh muc tu viet tat|phu luc|ket luan|tai lieu tham khao)/,
  /^(ke hoach du an\b|phan chia cong viec|co cau nhom|bang phan cong)/,
  /^(giang vien phu trach|thong tin lien he|thoi gian va dia diem)/,
];

function isBoilerplateCourseLine(line = '') {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length < 3) return true;
  const norm = normalizeText(trimmed);
  if (!norm) return true;
  return BOILERPLATE_HEADER_PATTERNS.some((re) => re.test(norm));
}

function sanitizeTopicLine(rawLine = '') {
  let s = String(rawLine || '')
    .replace(/^\s*(?:\d+(?:\.\d+)*[.)]?|[-*•+]|[IVXLCDM]+\.)\s*/i, '')
    .replace(/\s*[.·…_]{2,}\s*\d+\s*$/, '')
    .replace(/\s+(?:trang|tr\.?|page|p\.?)\s*\d+\s*$/i, '')
    .trim();

  // Strip trailing TOC page number on ALL-CAPS or TOC-style lines (e.g. "ĐẶC TẢ PHẦN MỀM 15")
  if (/^[A-ZÀ-Ỹ0-9\s,&\-–/()]+\s+\d{1,3}$/.test(s)) {
    s = s.replace(/\s+\d{1,3}$/, '').trim();
  }
  return s;
}

function isNonAcademicTopic(topicTitle = '') {
  const trimmed = String(topicTitle || '').trim();
  if (!trimmed || trimmed.length < 4) return true;
  if (/^\d+$/.test(trimmed)) return true;
  const norm = normalizeText(trimmed);
  if (BOILERPLATE_HEADER_PATTERNS.some((re) => re.test(norm))) return true;
  if (ADMIN_SECTION_PATTERNS.some((re) => re.test(norm))) return true;
  return false;
}

function heuristicParseSyllabus(rawText, hints = {}) {
  const lines = String(rawText)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let courseCode = String(hints.courseCode || '').trim();
  let courseName = String(hints.courseName || '').trim();

  if (!courseCode) {
    for (const line of lines.slice(0, 60)) {
      const m = line.match(/(?:Mã\s*(?:môn|học\s*phần|số)|Course\s*Code)\s*[:\-–]\s*([A-Z0-9_-]{3,16})/i);
      if (m) {
        courseCode = m[1].toUpperCase();
        break;
      }
    }
  }
  if (!courseCode) {
    const codeMatch = rawText.slice(0, 2000).match(/\b([A-Z]{2,5}\d{3,6})\b/);
    if (codeMatch) courseCode = codeMatch[1];
  }

  if (!courseName) {
    for (let i = 0; i < Math.min(lines.length, 80); i += 1) {
      const line = lines[i];
      const m = line.match(
        /(?:Tên\s*(?:môn(?:\s*học)?|học\s*phần)(?:\s*\(tiếng\s*Việt\))?|Học\s*phần|Môn\s*học|Course\s*(?:Name|Title))\s*[:\-–]\s*(.+)/i
      );
      if (m && m[1].trim().length >= 3 && !isBoilerplateCourseLine(m[1])) {
        courseName = m[1].trim();
        break;
      }
      // Check line immediately after "ĐỀ CƯƠNG CHI TIẾT HỌC PHẦN"
      if (/^de cuong chi tiet(\s+(hoc phan|mon hoc))?$/i.test(normalizeText(line)) && lines[i + 1]) {
        const nextLine = lines[i + 1].replace(/^(?:Môn|Học phần)\s*[:\-–]\s*/i, '').trim();
        if (nextLine.length >= 4 && !isBoilerplateCourseLine(nextLine)) {
          courseName = nextLine;
          break;
        }
      }
    }
  }
  if (!courseName && lines.length > 0) {
    const firstMeaningful = lines
      .slice(0, 30)
      .map((l) => l.replace(/^(?:ĐỀ CƯƠNG CHI TIẾT(?:\s+HỌC PHẦN)?|SYLLABUS)\s*[:\-–]?\s*/i, '').trim())
      .find((l) => l.length >= 4 && l.length <= 120 && !isBoilerplateCourseLine(l));
    courseName = firstMeaningful || 'Đề cương môn học';
  }

  const extractedReferences = [];
  const weeklyTopics = [];

  let inRefsSection = false;
  let inTopicsSection = false;

  for (const line of lines) {
    const norm = normalizeText(line);

    if (
      /^(tai lieu tham khao|giao trinh|tai lieu hoc tap|references|textbooks|bibliography)/.test(norm) ||
      norm.includes('tai lieu tham khao') ||
      norm.includes('giao trinh chinh')
    ) {
      inRefsSection = true;
      inTopicsSection = false;
      continue;
    }

    if (
      /^(noi dung|ke hoach giang day|chuong trinh|chu de|weekly|schedule|course outline|phan bo)/.test(norm)
    ) {
      inTopicsSection = true;
      inRefsSection = false;
      continue;
    }

    if (ADMIN_SECTION_PATTERNS.some((re) => re.test(norm))) {
      inTopicsSection = false;
      continue;
    }

    const weekMatch = line.match(
      /^(?:Tuần|Tuan|Week|Buổi|Buoi|Chương|Chuong|Chủ đề|Chu de|Module)\s*(\d+(?:\s*[-–]\s*\d+)?)\s*[:.\-–]?\s*(.+)$/i
    );
    if (weekMatch) {
      inRefsSection = false;
      const weekLabel = `Tuần ${weekMatch[1].replace(/\s+/g, '')}`;
      const topicTitle = sanitizeTopicLine(weekMatch[2]);
      if (topicTitle.length >= 4 && !isNonAcademicTopic(topicTitle)) {
        weeklyTopics.push({
          weekLabel,
          topicTitle,
          keywords: extractKeywordsFromText(topicTitle),
        });
      }
      continue;
    }

    const hasIsbn = /ISBN/i.test(line) || /\b97[89][\d-]{9,14}\b/.test(line);
    if (inRefsSection || hasIsbn) {
      const ref = parseReferenceLine(line);
      if (ref) {
        extractedReferences.push(ref);
      }
      continue;
    }

    if (inTopicsSection) {
      const topicClean = sanitizeTopicLine(line);
      if (topicClean.length >= 5 && !isNonAcademicTopic(topicClean)) {
        weeklyTopics.push({
          weekLabel: `Chủ đề ${weeklyTopics.length + 1}`,
          topicTitle: topicClean,
          keywords: extractKeywordsFromText(topicClean),
        });
      }
    }
  }

  if (weeklyTopics.length === 0) {
    const candidateLines = lines
      .map((l) => sanitizeTopicLine(l))
      .filter(
        (l) =>
          l.length >= 8 &&
          !/^(mã|tên|giảng viên|khoa|tín chỉ|course|instructor|học kỳ|năm học)/i.test(l) &&
          !isNonAcademicTopic(l)
      )
      .slice(0, 8);
    candidateLines.forEach((clean, idx) => {
      weeklyTopics.push({
        weekLabel: `Tuần ${idx + 1}`,
        topicTitle: clean,
        keywords: extractKeywordsFromText(clean),
      });
    });
  }

  return {
    courseCode,
    courseName,
    extractedReferences: extractedReferences.slice(0, 20),
    weeklyTopics: weeklyTopics.slice(0, 20),
  };
}

async function parseSyllabusStructure(rawText, hints = {}) {
  const clipped = String(rawText).slice(0, 14000);

  const schema = {
    type: 'OBJECT',
    properties: {
      courseCode: { type: 'STRING' },
      courseName: { type: 'STRING' },
      extractedReferences: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            rawTitle: { type: 'STRING' },
            authors: { type: 'STRING' },
            isbn: { type: 'STRING' },
          },
          required: ['rawTitle'],
        },
      },
      weeklyTopics: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            weekLabel: { type: 'STRING' },
            topicTitle: { type: 'STRING' },
            keywords: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
          },
          required: ['weekLabel', 'topicTitle'],
        },
      },
    },
    required: ['courseCode', 'courseName', 'extractedReferences', 'weeklyTopics'],
  };

  const systemPrompt =
    'Bạn là trợ lý học vụ thư viện đại học. Hãy trích xuất chính xác mã môn, tên môn, danh sách giáo trình/tài liệu tham khảo (rawTitle, authors, isbn nếu có) và danh sách chủ đề từng tuần học (weekLabel, topicTitle, keywords) từ đề cương môn học. Chỉ trích xuất những gì có trong văn bản, không tự bịa thêm sách.';

  const userPrompt = `Gợi ý từ người dùng: courseCode="${hints.courseCode || ''}", courseName="${hints.courseName || ''}".\n\nNội dung đề cương:\n${clipped}`;

  const parsed = await generateStructuredJson({
    systemPrompt,
    userPrompt,
    schema,
    fallbackFn: () => heuristicParseSyllabus(rawText, hints),
  });

  const fallback = heuristicParseSyllabus(rawText, hints);

  const courseCode = String(hints.courseCode || parsed?.courseCode || fallback.courseCode || '').trim();
  const rawParsedCourseName = String(parsed?.courseName || '').trim();
  const safeParsedCourseName =
    rawParsedCourseName && !isBoilerplateCourseLine(rawParsedCourseName) ? rawParsedCourseName : '';
  const courseName = String(
    hints.courseName || safeParsedCourseName || fallback.courseName || 'Đề cương môn học'
  ).trim();

  const refsSource =
    Array.isArray(parsed?.extractedReferences) && parsed.extractedReferences.length > 0
      ? parsed.extractedReferences
      : fallback.extractedReferences;

  const topicsSource =
    Array.isArray(parsed?.weeklyTopics) && parsed.weeklyTopics.length > 0
      ? parsed.weeklyTopics
      : fallback.weeklyTopics;

  const extractedReferences = refsSource
    .filter((r) => r && r.rawTitle && String(r.rawTitle).trim().length >= 3)
    .map((r) => ({
      rawTitle: String(r.rawTitle).trim(),
      authors: String(r.authors || '').trim(),
      isbn: String(r.isbn || '').replace(/[-\s]/g, '').trim(),
      matchedInLibrary: false,
    }));

  const weeklyTopics = topicsSource
    .map((t, idx) => {
      const topicTitle = sanitizeTopicLine(t?.topicTitle || '');
      return {
        raw: t,
        idx,
        topicTitle,
      };
    })
    .filter(({ topicTitle }) => topicTitle.length >= 4 && !isNonAcademicTopic(topicTitle))
    .map(({ raw: t, idx, topicTitle }) => {
      const kw =
        Array.isArray(t.keywords) && t.keywords.length > 0
          ? t.keywords.map((k) => String(k).trim()).filter(Boolean)
          : extractKeywordsFromText(topicTitle);
      return {
        weekLabel: String(t.weekLabel || `Tuần ${idx + 1}`).trim(),
        topicTitle,
        keywords: kw,
      };
    });

  return {
    courseCode,
    courseName,
    extractedReferences,
    weeklyTopics,
  };
}

function cleanIsbn(isbn = '') {
  return String(isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
}

function buildBookSearchableText(book) {
  return [
    book.title,
    Array.isArray(book.authors) ? book.authors.join(' ') : '',
    book.category,
    Array.isArray(book.keywords) ? book.keywords.join(' ') : '',
    book.description,
    book.tableOfContents,
  ]
    .filter(Boolean)
    .join(' ');
}

function buildDigitalSearchableText(doc) {
  return [
    doc.title,
    Array.isArray(doc.authors) ? doc.authors.join(' ') : '',
    doc.category,
    Array.isArray(doc.keywords) ? doc.keywords.join(' ') : '',
    doc.description,
  ]
    .filter(Boolean)
    .join(' ');
}

function computeExplicitReferenceScore(ref, item) {
  const normRefTitle = normalizeText(ref.rawTitle);
  const normItemTitle = normalizeText(item.title);
  if (!normRefTitle || !normItemTitle) return 0;

  if (normRefTitle === normItemTitle) return 5.0;
  if (normItemTitle.includes(normRefTitle) || normRefTitle.includes(normItemTitle)) {
    return 3.8;
  }

  const titleScore = computeKeywordScore(ref.rawTitle, item.title);
  const authorText = Array.isArray(item.authors) ? item.authors.join(' ') : '';
  const authorScore = ref.authors ? computeKeywordScore(ref.authors, authorText) : 0;

  const refTokens = new Set(tokenize(ref.rawTitle).filter((t) => !STOPWORDS.has(t)));
  const itemTokens = new Set(tokenize(item.title).filter((t) => !STOPWORDS.has(t)));
  let overlap = 0;
  for (const t of refTokens) {
    if (itemTokens.has(t)) overlap += 1;
  }
  const tokenCoverage = refTokens.size > 0 ? overlap / refTokens.size : 0;

  if (tokenCoverage < 0.35 && titleScore < 1.2) {
    return 0;
  }
  return titleScore + authorScore * 0.5 + tokenCoverage * 1.5;
}

function isDigitalDocVisibleToUser(doc, user) {
  if (!doc) return false;
  if (!user) return false;
  const role = String(user.role || '').toUpperCase();
  if (doc.isPrivate) {
    const uploaderId = doc.uploadedById?._id
      ? String(doc.uploadedById._id)
      : String(doc.uploadedById || '');
    return uploaderId === String(user._id || '');
  }
  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(role);
  if (isStaff) return true;
  if (doc.isRevoked) return false;

  const now = new Date();
  if (doc.availableFrom && new Date(doc.availableFrom) > now) return false;
  if (doc.availableUntil && new Date(doc.availableUntil) < now) return false;

  if (Array.isArray(doc.allowedRoles) && doc.allowedRoles.length > 0) {
    const allowed = doc.allowedRoles.map((r) => String(r || '').toUpperCase());
    if (!allowed.includes(role)) return false;
  }

  if (Array.isArray(doc.allowedDepartments) && doc.allowedDepartments.length > 0 && role === 'READER') {
    const userDept = normalizeText(user.department || '');
    const allowedDepts = doc.allowedDepartments.map((d) => normalizeText(d)).filter(Boolean);
    if (allowedDepts.length > 0 && (!userDept || !allowedDepts.includes(userDept))) {
      return false;
    }
  }
  return true;
}

async function analyzeAndMatchSyllabus({ userId, file, syllabusText, courseCode, courseName, user = null }) {
  const { rawText, sourceFileName } = await extractSyllabusText(file, syllabusText);
  const parsed = await parseSyllabusStructure(rawText, { courseCode, courseName });

  const [allBooks, allDigitalDocsRaw] = await Promise.all([
    BookTitle.find({}).select('-textSearchLang').lean(),
    DigitalDocument.find({ isRevoked: { $ne: true }, isLatestVersion: { $ne: false } })
      .select('-textSearchLang')
      .lean(),
  ]);
  const allDigitalDocs = allDigitalDocsRaw.filter((doc) => isDigitalDocVisibleToUser(doc, user));

  const bookMap = new Map(allBooks.map((b) => [String(b._id), b]));
  const docByIdMap = new Map(allDigitalDocs.map((d) => [String(d._id), d]));
  const docByBookIdMap = new Map();
  for (const doc of allDigitalDocs) {
    if (doc.linkedBookTitleId) {
      docByBookIdMap.set(String(doc.linkedBookTitleId), doc);
    }
  }

  // Candidate registry keyed by "book:<id>" or "doc:<id>"
  const candidateMap = new Map();

  function upsertCandidate({
    key,
    bookTitleId = null,
    digitalDocumentId = null,
    matchedTitle,
    matchSource,
    weekLabel,
    relevanceScore,
    aiReason,
  }) {
    const existing = candidateMap.get(key);
    if (!existing) {
      candidateMap.set(key, {
        bookTitleId,
        digitalDocumentId,
        matchedTitle,
        matchSource,
        relevantWeeks: weekLabel ? [weekLabel] : [],
        relevanceScore,
        aiReason,
      });
      return;
    }

    if (matchSource === 'EXPLICIT_REFERENCE') {
      existing.matchSource = 'EXPLICIT_REFERENCE';
    }
    if (weekLabel && !existing.relevantWeeks.includes(weekLabel)) {
      existing.relevantWeeks.push(weekLabel);
    }
    if (relevanceScore > existing.relevanceScore) {
      existing.relevanceScore = relevanceScore;
      existing.aiReason = aiReason;
    }
    if (!existing.digitalDocumentId && digitalDocumentId) {
      existing.digitalDocumentId = digitalDocumentId;
    }
  }

  // TIER 1: Explicit References matching (ISBN, $text, fuzzy Vietnamese title/author)
  for (const ref of parsed.extractedReferences) {
    const refIsbn = cleanIsbn(ref.isbn);
    let bestBook = null;
    let bestBookScore = 0;

    if (refIsbn) {
      bestBook = allBooks.find((b) => cleanIsbn(b.isbn) === refIsbn) || null;
      if (bestBook) bestBookScore = 10;
    }

    if (!bestBook) {
      // Try Mongo $text prefilter if available, then score with normalized Vietnamese matcher
      let textMatchedIds = new Set();
      try {
        const textResults = await BookTitle.find(
          { $text: { $search: ref.rawTitle } },
          { score: { $meta: 'textScore' } }
        )
          .sort({ score: { $meta: 'textScore' } })
          .limit(5)
          .select('_id')
          .lean();
        textMatchedIds = new Set(textResults.map((r) => String(r._id)));
      } catch (_e) {
        // Ignore if text index not ready
      }

      for (const book of allBooks) {
        let score = computeExplicitReferenceScore(ref, book);
        if (score > 0 && textMatchedIds.has(String(book._id))) {
          score += 0.4;
        }
        if (score > bestBookScore) {
          bestBookScore = score;
          bestBook = book;
        }
      }
    }

    let bestDoc = null;
    let bestDocScore = 0;
    if (!bestBook || bestBookScore < 1.5) {
      for (const doc of allDigitalDocs) {
        const score = computeExplicitReferenceScore(ref, doc);
        if (score > bestDocScore) {
          bestDocScore = score;
          bestDoc = doc;
        }
      }
    }

    if (bestBook && bestBookScore >= 1.25) {
      ref.matchedInLibrary = true;
      const linkedDoc = docByBookIdMap.get(String(bestBook._id));
      upsertCandidate({
        key: `book:${bestBook._id}`,
        bookTitleId: bestBook._id,
        digitalDocumentId: linkedDoc ? linkedDoc._id : null,
        matchedTitle: bestBook.title,
        matchSource: 'EXPLICIT_REFERENCE',
        weekLabel: 'Tài liệu đề cương',
        relevanceScore: Number(bestBookScore.toFixed(3)),
        aiReason: refIsbn && cleanIsbn(bestBook.isbn) === refIsbn
          ? `Khớp chính xác ISBN ${bestBook.isbn} trong danh mục đề cương`
          : `Khớp tài liệu tham khảo "${ref.rawTitle}" trong đề cương`,
      });
    } else if (bestDoc && bestDocScore >= 1.25) {
      ref.matchedInLibrary = true;
      if (bestDoc.linkedBookTitleId && bookMap.has(String(bestDoc.linkedBookTitleId))) {
        const linkedBook = bookMap.get(String(bestDoc.linkedBookTitleId));
        upsertCandidate({
          key: `book:${linkedBook._id}`,
          bookTitleId: linkedBook._id,
          digitalDocumentId: bestDoc._id,
          matchedTitle: linkedBook.title,
          matchSource: 'EXPLICIT_REFERENCE',
          weekLabel: 'Tài liệu đề cương',
          relevanceScore: Number(bestDocScore.toFixed(3)),
          aiReason: `Khớp bản số liên kết với giáo trình "${ref.rawTitle}"`,
        });
      } else {
        upsertCandidate({
          key: `doc:${bestDoc._id}`,
          bookTitleId: null,
          digitalDocumentId: bestDoc._id,
          matchedTitle: bestDoc.title,
          matchSource: 'EXPLICIT_REFERENCE',
          weekLabel: 'Tài liệu đề cương',
          relevanceScore: Number(bestDocScore.toFixed(3)),
          aiReason: `Khớp tài liệu số "${ref.rawTitle}" trong kho PDF`,
        });
      }
    }
  }

  // TIER 2: Weekly topics Hybrid Vector + Keyword RRF matching
  for (const week of parsed.weeklyTopics) {
    const queryText = [week.topicTitle, ...(week.keywords || [])].filter(Boolean).join(' ');
    const queryEmbedding = await embedText(queryText);

    const rankedBooks = hybridRankItems({
      queryText,
      queryEmbedding,
      items: allBooks,
      getText: buildBookSearchableText,
      getEmbedding: (b) => b.embedding || [],
      topK: 3,
    }).filter((r) => isAdequateTopicMatch(week, r, r.item));

    const rankedDocs = hybridRankItems({
      queryText,
      queryEmbedding,
      items: allDigitalDocs,
      getText: buildDigitalSearchableText,
      getEmbedding: (d) => d.embedding || [],
      topK: 2,
    }).filter((r) => isAdequateTopicMatch(week, r, r.item));

    if (rankedBooks.length === 0 && rankedDocs.length === 0) {
      continue;
    }

    for (const r of rankedBooks.slice(0, 2)) {
      const book = r.item;
      const linkedDoc = docByBookIdMap.get(String(book._id));
      upsertCandidate({
        key: `book:${book._id}`,
        bookTitleId: book._id,
        digitalDocumentId: linkedDoc ? linkedDoc._id : null,
        matchedTitle: book.title,
        matchSource: 'TOPIC_SEMANTIC',
        weekLabel: `${week.weekLabel}: ${week.topicTitle}`,
        relevanceScore: Number((r.score * 10 + r.keywordScore * 0.5 + r.cosineScore).toFixed(3)),
        aiReason: `Phù hợp chủ đề ${week.weekLabel} (${week.topicTitle}) qua đối chiếu ngữ nghĩa & từ khóa`,
      });
    }

    for (const r of rankedDocs.slice(0, 1)) {
      const doc = r.item;
      if (doc.linkedBookTitleId && candidateMap.has(`book:${doc.linkedBookTitleId}`)) {
        continue;
      }
      if (doc.linkedBookTitleId && bookMap.has(String(doc.linkedBookTitleId))) {
        const linkedBook = bookMap.get(String(doc.linkedBookTitleId));
        upsertCandidate({
          key: `book:${linkedBook._id}`,
          bookTitleId: linkedBook._id,
          digitalDocumentId: doc._id,
          matchedTitle: linkedBook.title,
          matchSource: 'TOPIC_SEMANTIC',
          weekLabel: `${week.weekLabel}: ${week.topicTitle}`,
          relevanceScore: Number((r.score * 10 + r.keywordScore * 0.5 + r.cosineScore).toFixed(3)),
          aiReason: `Tài liệu số liên kết phù hợp ${week.weekLabel} (${week.topicTitle})`,
        });
      } else {
        upsertCandidate({
          key: `doc:${doc._id}`,
          bookTitleId: null,
          digitalDocumentId: doc._id,
          matchedTitle: doc.title,
          matchSource: 'TOPIC_SEMANTIC',
          weekLabel: `${week.weekLabel}: ${week.topicTitle}`,
          relevanceScore: Number((r.score * 10 + r.keywordScore * 0.5 + r.cosineScore).toFixed(3)),
          aiReason: `Tài liệu PDF phù hợp ${week.weekLabel} (${week.topicTitle})`,
        });
      }
    }
  }

  // TIER 3: Real-time inventory enrichment + Substitutes
  const bookIds = Array.from(candidateMap.values())
    .map((c) => c.bookTitleId)
    .filter(Boolean);
  const availabilityMap = await getBookAvailabilityMap(bookIds);

  const inStockBooks = allBooks.filter((b) => (b.availableCopies || 0) > 0);
  const matchedRecommendations = [];

  for (const cand of candidateMap.values()) {
    if (cand.bookTitleId) {
      const book = bookMap.get(String(cand.bookTitleId));
      const avail = availabilityMap.get(String(cand.bookTitleId)) || {
        availableCopies: book?.availableCopies || 0,
        shelfLocationLabel: formatShelfLocation(book?.defaultShelfLocation),
        earliestReturnDate: null,
        linkedDigitalDocId: null,
      };

      const isAvailable = (avail.availableCopies || 0) > 0;
      const digitalDocumentId = cand.digitalDocumentId || avail.linkedDigitalDocId || null;

      let substituteBooks = [];
      if (!isAvailable && book) {
        const sameCategoryPool = inStockBooks.filter(
          (b) =>
            String(b._id) !== String(book._id) &&
            normalizeText(b.category) === normalizeText(book.category)
        );
        const searchPool = sameCategoryPool.length > 0 ? sameCategoryPool : inStockBooks.filter((b) => String(b._id) !== String(book._id));
        const rankedSubs = hybridRankItems({
          queryText: buildBookSearchableText(book),
          queryEmbedding: Array.isArray(book.embedding) ? book.embedding : [],
          items: searchPool,
          getText: buildBookSearchableText,
          getEmbedding: (b) => b.embedding || [],
          topK: 2,
        });
        substituteBooks = rankedSubs.slice(0, 2).map((s) => ({
          bookTitleId: s.item._id,
          title: s.item.title,
          coverUrl: s.item.coverUrl || '',
          availableCopies: s.item.availableCopies || 0,
          shelfLocationLabel: formatShelfLocation(s.item.defaultShelfLocation),
        }));
      }

      matchedRecommendations.push({
        bookTitleId: cand.bookTitleId,
        digitalDocumentId,
        matchedTitle: cand.matchedTitle,
        matchedCategory: book?.category || '',
        coverUrl: book?.coverUrl || '',
        matchSource: cand.matchSource,
        relevantWeeks: cand.relevantWeeks,
        relevanceScore: cand.relevanceScore,
        aiReason: cand.aiReason,
        availabilityStatus: isAvailable ? 'IN_STOCK' : 'OUT_OF_STOCK',
        availableCopiesSnapshot: avail.availableCopies || 0,
        shelfLocationLabel: avail.shelfLocationLabel || '',
        earliestReturnDate: !isAvailable ? avail.earliestReturnDate || null : null,
        substituteBooks,
      });
    } else if (cand.digitalDocumentId) {
      const doc = docByIdMap.get(String(cand.digitalDocumentId));
      const linkedBook = doc?.linkedBookTitleId ? bookMap.get(String(doc.linkedBookTitleId)) : null;
      matchedRecommendations.push({
        bookTitleId: null,
        digitalDocumentId: cand.digitalDocumentId,
        matchedTitle: doc?.title || cand.matchedTitle,
        matchedCategory: doc?.category || linkedBook?.category || '',
        coverUrl: linkedBook?.coverUrl || '',
        matchSource: cand.matchSource,
        relevantWeeks: cand.relevantWeeks,
        relevanceScore: cand.relevanceScore,
        aiReason: cand.aiReason,
        availabilityStatus: 'DIGITAL_ONLY',
        availableCopiesSnapshot: 0,
        shelfLocationLabel: 'Kho Tài liệu Số (PDF)',
        earliestReturnDate: null,
        substituteBooks: [],
      });
    }
  }

  // Sort: EXPLICIT_REFERENCE first, then IN_STOCK / DIGITAL_ONLY, then relevanceScore desc
  matchedRecommendations.sort((a, b) => {
    if (a.matchSource !== b.matchSource) {
      return a.matchSource === 'EXPLICIT_REFERENCE' ? -1 : 1;
    }
    return b.relevanceScore - a.relevanceScore;
  });

  const analysis = await SyllabusAnalysis.create({
    userId,
    sourceFileName,
    courseCode: parsed.courseCode,
    courseName: parsed.courseName,
    extractedReferences: parsed.extractedReferences,
    weeklyTopics: parsed.weeklyTopics,
    matchedRecommendations,
    unmatchedTopics: [],
  });

  return analysis.toObject();
}

async function enrichSyllabusCoverUrls(analyses) {
  const list = Array.isArray(analyses) ? analyses : [analyses];
  const bookIds = new Set();
  for (const a of list) {
    for (const rec of a?.matchedRecommendations || []) {
      if (rec.bookTitleId) bookIds.add(String(rec.bookTitleId));
      for (const sub of rec.substituteBooks || []) {
        if (sub.bookTitleId) bookIds.add(String(sub.bookTitleId));
      }
    }
  }
  if (bookIds.size === 0) return analyses;

  const books = await BookTitle.find({ _id: { $in: Array.from(bookIds) } })
    .select('_id category coverUrl')
    .lean();
  const bMap = new Map(books.map((b) => [String(b._id), b]));

  for (const a of list) {
    for (const rec of a?.matchedRecommendations || []) {
      if (rec.bookTitleId) {
        const b = bMap.get(String(rec.bookTitleId));
        if (b) {
          if (!rec.coverUrl && b.coverUrl) rec.coverUrl = b.coverUrl;
          if (!rec.matchedCategory && b.category) rec.matchedCategory = b.category;
        }
      }
      for (const sub of rec.substituteBooks || []) {
        if (sub.bookTitleId) {
          const sb = bMap.get(String(sub.bookTitleId));
          if (sb && !sub.coverUrl && sb.coverUrl) sub.coverUrl = sb.coverUrl;
        }
      }
    }
  }
  return analyses;
}

async function getSyllabusHistory(user, { limit = 20 } = {}) {
  const filter = { userId: user._id };
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);

  const list = await SyllabusAnalysis.find(filter)
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .populate('userId', 'fullName studentCode role')
    .lean();
  for (const item of list) {
    if (item.sourceFileName) item.sourceFileName = decodeUtf8FileName(item.sourceFileName);
    if (item.courseName) item.courseName = decodeUtf8FileName(item.courseName);
  }
  return enrichSyllabusCoverUrls(list);
}

async function getSyllabusById(id, user) {
  const analysis = await SyllabusAnalysis.findById(id)
    .populate('userId', 'fullName studentCode role')
    .lean();

  if (!analysis) {
    throw new AppError('Không tìm thấy bản phân tích đề cương', 404, 'SYLLABUS_NOT_FOUND');
  }

  const ownerId = analysis.userId?._id ? String(analysis.userId._id) : String(analysis.userId);
  if (ownerId !== String(user._id)) {
    throw new AppError('Bạn không có quyền xem bản phân tích đề cương này', 403, 'FORBIDDEN');
  }

  if (analysis.sourceFileName) analysis.sourceFileName = decodeUtf8FileName(analysis.sourceFileName);
  if (analysis.courseName) analysis.courseName = decodeUtf8FileName(analysis.courseName);
  await enrichSyllabusCoverUrls(analysis);
  return analysis;
}

async function deleteSyllabusById(id, user) {
  const analysis = await SyllabusAnalysis.findById(id).select('_id userId').lean();
  if (!analysis) {
    throw new AppError('Không tìm thấy bản phân tích đề cương', 404, 'SYLLABUS_NOT_FOUND');
  }

  if (String(analysis.userId) !== String(user._id)) {
    throw new AppError('Bạn không có quyền xóa bản phân tích đề cương này', 403, 'FORBIDDEN');
  }

  await SyllabusAnalysis.deleteOne({ _id: analysis._id });
  return { deletedId: String(analysis._id) };
}

async function clearMySyllabusHistory(user) {
  const res = await SyllabusAnalysis.deleteMany({ userId: user._id });
  return { deletedCount: res.deletedCount || 0 };
}

module.exports = {
  analyzeAndMatchSyllabus,
  getSyllabusHistory,
  getSyllabusById,
  deleteSyllabusById,
  clearMySyllabusHistory,
};
