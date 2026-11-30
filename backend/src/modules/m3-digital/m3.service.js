const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const env = require('../../config/env');
const { BookTitle, DigitalDocument, ReadingProgress } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getBookAvailabilityMap } = require('../../shared/services/availability.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');
const { createDocBodySchema } = require('./m3.validator');

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('[M3] Could not remove temp file:', err.message);
  }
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

function parseStringList(input) {
  if (Array.isArray(input)) {
    return input.map((item) => String(item || '').trim()).filter(Boolean);
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item || '').trim()).filter(Boolean);
        }
      } catch (err) {
        // Fallback to comma-separated parsing
      }
    }
    return trimmed
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearchableText(doc) {
  return [
    doc.title,
    ...(Array.isArray(doc.authors) ? doc.authors : []),
    doc.category,
    ...(Array.isArray(doc.keywords) ? doc.keywords : []),
    doc.description,
  ]
    .filter(Boolean)
    .join(' ');
}

function triggerM4IngestionAsync(documentId) {
  try {
    const m4 = require('../m4-rag-ai');
    if (m4 && typeof m4.triggerDocumentIngestion === 'function') {
      setImmediate(() => {
        Promise.resolve(m4.triggerDocumentIngestion(documentId)).catch((err) => {
          console.error('[M3] Async M4 ingestion failed:', err.message);
        });
      });
    }
  } catch (err) {
    // M4 module may not be present during isolated M3 runs
  }
}

async function listDigitalDocs(query = {}) {
  const filter = {};
  if (query.docType) filter.docType = query.docType;
  if (query.category) filter.category = new RegExp(`^${escapeRegex(query.category)}$`, 'i');
  if (query.accessLevel) filter.accessLevel = query.accessLevel;
  if (query.linkedBookTitleId) filter.linkedBookTitleId = query.linkedBookTitleId;

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));

  let docs = await DigitalDocument.find(filter)
    .select('-embedding')
    .sort({ createdAt: -1 })
    .lean();

  if (query.search) {
    const rawSearch = query.search.trim().toLowerCase();
    const normSearch = normalizeText(query.search);
    docs = docs.filter((doc) => {
      const hay = buildSearchableText(doc);
      if (hay.toLowerCase().includes(rawSearch)) return true;
      if (normSearch && normalizeText(hay).includes(normSearch)) return true;
      return false;
    });
  }

  const total = docs.length;
  const start = (page - 1) * limit;
  const pagedDocs = docs.slice(start, start + limit);

  const linkedIds = pagedDocs
    .map((d) => d.linkedBookTitleId)
    .filter(Boolean);

  const [availabilityMap, linkedBooks, distinctCategories] = await Promise.all([
    getBookAvailabilityMap(linkedIds),
    linkedIds.length > 0
      ? BookTitle.find({ _id: { $in: linkedIds } })
          .select('_id title authors isbn category coverUrl defaultShelfLocation totalCopies availableCopies')
          .lean()
      : [],
    DigitalDocument.distinct('category'),
  ]);

  const bookMap = new Map(linkedBooks.map((b) => [String(b._id), b]));

  const items = pagedDocs.map((doc) => {
    const linkedId = doc.linkedBookTitleId ? String(doc.linkedBookTitleId) : null;
    return {
      ...doc,
      linkedBook: linkedId ? bookMap.get(linkedId) || null : null,
      availabilitySummary: linkedId ? availabilityMap.get(linkedId) || null : null,
    };
  });

  return {
    items,
    total,
    page,
    limit,
    categories: distinctCategories.filter(Boolean).sort(),
  };
}

async function getDigitalDocById(docId, user = null) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  let availabilitySummary = null;
  let linkedBook = null;
  if (doc.linkedBookTitleId) {
    const [availMap, book] = await Promise.all([
      getBookAvailabilityMap([doc.linkedBookTitleId]),
      BookTitle.findById(doc.linkedBookTitleId)
        .select('_id title authors isbn category defaultShelfLocation totalCopies availableCopies')
        .lean(),
    ]);
    availabilitySummary = availMap.get(String(doc.linkedBookTitleId)) || null;
    linkedBook = book || null;
  }

  const isPreviewOnly = doc.accessLevel === 'PUBLIC_PREVIEW' && !user;
  const effectivePageLimit = isPreviewOnly
    ? Math.min(doc.previewPageLimit || 10, doc.pageCount || 10)
    : doc.pageCount;

  return {
    ...doc,
    linkedBook,
    availabilitySummary,
    accessSummary: {
      accessLevel: doc.accessLevel,
      isPreviewOnly,
      effectivePageLimit,
      canDownload: doc.accessLevel === 'ALLOW_DOWNLOAD',
      requiresAuth: doc.accessLevel !== 'PUBLIC_PREVIEW',
    },
  };
}

async function createDigitalDoc({ file, body, user }) {
  if (!file) {
    throw new AppError('Vui lòng tải lên tệp PDF hợp lệ', 400, 'FILE_REQUIRED');
  }

  let validated;
  try {
    const parsedResult = createDocBodySchema.safeParse(body || {});
    if (!parsedResult.success) {
      const details = parsedResult.error.errors.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new AppError('Thông tin tài liệu không hợp lệ', 400, 'VALIDATION_ERROR', details);
    }
    validated = parsedResult.data;

    const fileBuffer = fs.readFileSync(file.path);
    const fileHashSha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    const duplicate = await DigitalDocument.findOne({ fileHashSha256 })
      .select('_id title docType')
      .lean();
    if (duplicate) {
      safeUnlink(file.path);
      throw new AppError(
        `Tài liệu PDF này đã tồn tại trong kho số ("${duplicate.title}")`,
        409,
        'DUPLICATE_FILE',
        {
          existingDocId: duplicate._id,
          existingTitle: duplicate.title,
        }
      );
    }

    let pageCount = 0;
    try {
      const pdfDoc = await PDFDocument.load(fileBuffer, { ignoreEncryption: true });
      pageCount = pdfDoc.getPageCount();
    } catch (pdfErr) {
      safeUnlink(file.path);
      throw new AppError('Tệp PDF không hợp lệ hoặc bị hỏng', 400, 'INVALID_PDF_FILE');
    }

    if (pageCount < 1) {
      safeUnlink(file.path);
      throw new AppError('Tệp PDF không có trang nào', 400, 'EMPTY_PDF_FILE');
    }

    let linkedBookTitleId = null;
    if (validated.linkedBookTitleId) {
      const bookExists = await BookTitle.exists({ _id: validated.linkedBookTitleId });
      if (!bookExists) {
        safeUnlink(file.path);
        throw new AppError('Đầu sách giấy liên kết không tồn tại', 404, 'BOOK_NOT_FOUND');
      }
      linkedBookTitleId = validated.linkedBookTitleId;
    }

    const authors = parseStringList(validated.authors);
    const keywords = parseStringList(validated.keywords);
    const publishYear =
      validated.publishYear === '' || validated.publishYear === undefined
        ? undefined
        : Number(validated.publishYear);

    const created = await DigitalDocument.create({
      title: validated.title,
      authors,
      docType: validated.docType,
      category: validated.category,
      publishYear,
      description: validated.description || '',
      keywords,
      linkedBookTitleId,
      fileStorageKey: path.basename(file.path),
      originalFileName: file.originalname || path.basename(file.path),
      fileSizeBytes: file.size || fileBuffer.length,
      fileHashSha256,
      pageCount,
      accessLevel: validated.accessLevel,
      previewPageLimit: validated.previewPageLimit || 10,
      ingestionStatus: 'PENDING',
      uploadedById: user._id,
    });

    triggerM4IngestionAsync(created._id);

    const plain = created.toObject();
    delete plain.embedding;
    return plain;
  } catch (err) {
    safeUnlink(file.path);
    throw err;
  }
}

async function getStreamPayload(docId, { user = null, isPreviewQuery = false } = {}) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  if (doc.accessLevel !== 'PUBLIC_PREVIEW' && !user) {
    throw new AppError(
      'Vui lòng đăng nhập để đọc trực tuyến tài liệu này',
      401,
      'UNAUTHORIZED'
    );
  }

  const filePath = resolvePdfPath(doc.fileStorageKey);
  if (!fs.existsSync(filePath)) {
    throw new AppError('Không tìm thấy tệp PDF gốc trên máy chủ', 404, 'PDF_FILE_NOT_FOUND');
  }

  const shouldSlicePreview =
    doc.accessLevel === 'PUBLIC_PREVIEW' && (!user || Boolean(isPreviewQuery));

  if (shouldSlicePreview) {
    const rawBytes = fs.readFileSync(filePath);
    const sourcePdf = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    const totalPdfPages = sourcePdf.getPageCount();
    const limit = Math.max(
      1,
      Math.min(doc.previewPageLimit || 10, doc.pageCount || totalPdfPages, totalPdfPages)
    );

    const previewPdf = await PDFDocument.create();
    const pageIndices = Array.from({ length: limit }, (_, idx) => idx);
    const copiedPages = await previewPdf.copyPages(sourcePdf, pageIndices);
    copiedPages.forEach((p) => previewPdf.addPage(p));
    const slicedBytes = await previewPdf.save();

    return {
      mode: 'buffer',
      buffer: Buffer.from(slicedBytes),
      fileName: doc.originalFileName || `${doc._id}-preview.pdf`,
      isPreview: true,
      previewPageLimit: limit,
      doc,
    };
  }

  const stat = fs.statSync(filePath);
  return {
    mode: 'file',
    filePath,
    fileSize: stat.size,
    fileName: doc.originalFileName || `${doc._id}.pdf`,
    isPreview: false,
    doc,
  };
}

async function recordDocumentView(docId) {
  await DigitalDocument.updateOne({ _id: docId }, { $inc: { viewCount: 1 } }).catch(() => {});
}

async function getDownloadPayload(docId) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  if (doc.accessLevel !== 'ALLOW_DOWNLOAD') {
    throw new AppError(
      'Tài liệu này chỉ cho phép xem trực tuyến, không hỗ trợ tải xuống',
      403,
      'FORBIDDEN',
      { accessLevel: doc.accessLevel }
    );
  }

  const filePath = resolvePdfPath(doc.fileStorageKey);
  if (!fs.existsSync(filePath)) {
    throw new AppError('Không tìm thấy tệp PDF gốc trên máy chủ', 404, 'PDF_FILE_NOT_FOUND');
  }

  return {
    filePath,
    fileName: doc.originalFileName || `${doc.title || doc._id}.pdf`,
    doc,
  };
}

async function getReadingProgress(docId, userId) {
  const exists = await DigitalDocument.exists({ _id: docId });
  if (!exists) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  const progress = await ReadingProgress.findOne({ userId, documentId: docId }).lean();
  if (!progress) {
    return {
      userId,
      documentId: docId,
      lastReadPage: 1,
      bookmarks: [],
      highlights: [],
      lastReadAt: null,
    };
  }
  return progress;
}

async function upsertReadingProgress(docId, userId, payload = {}) {
  const doc = await DigitalDocument.findById(docId).select('_id pageCount').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  const updateFields = {
    lastReadAt: new Date(),
  };

  if (payload.lastReadPage !== undefined) {
    const maxPage = doc.pageCount > 0 ? doc.pageCount : payload.lastReadPage;
    updateFields.lastReadPage = Math.max(1, Math.min(Number(payload.lastReadPage) || 1, maxPage));
  }

  if (Array.isArray(payload.bookmarks)) {
    updateFields.bookmarks = payload.bookmarks.map((b) => ({
      pdfPageNumber: Math.max(1, Number(b.pdfPageNumber) || 1),
      label: b.label || '',
      createdAt: b.createdAt || new Date(),
    }));
  }

  if (Array.isArray(payload.highlights)) {
    updateFields.highlights = payload.highlights.map((h) => ({
      pdfPageNumber: Math.max(1, Number(h.pdfPageNumber) || 1),
      quoteSnippet: h.quoteSnippet,
      note: h.note || '',
      createdAt: h.createdAt || new Date(),
    }));
  }

  const updated = await ReadingProgress.findOneAndUpdate(
    { userId, documentId: docId },
    {
      $set: updateFields,
      $setOnInsert: { userId, documentId: docId },
    },
    {
      new: true,
      upsert: true,
      runValidators: true,
    }
  ).lean();

  return updated;
}

async function getBookTitleOptions() {
  const books = await BookTitle.find({})
    .select('_id title authors isbn category')
    .sort({ title: 1 })
    .limit(200)
    .lean();
  return books;
}

module.exports = {
  listDigitalDocs,
  getDigitalDocById,
  createDigitalDoc,
  getStreamPayload,
  recordDocumentView,
  getDownloadPayload,
  getReadingProgress,
  upsertReadingProgress,
  getBookTitleOptions,
};
