const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const env = require('../../config/env');
const { BookTitle, DigitalDocument, ReadingProgress } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getBookAvailabilityMap } = require('../../shared/services/availability.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');
const { logAudit, listAuditLogs } = require('../../shared/services/audit.service');
const {
  createDocBodySchema,
  updateDocBodySchema,
  createVersionBodySchema,
} = require('./m3.validator');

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

function parseAllowedRoles(input) {
  return Array.from(new Set(parseStringList(input).map((role) => role.toUpperCase())));
}

function normalizeDateInput(val) {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const date = val instanceof Date ? val : new Date(val);
  return Number.isNaN(date.getTime()) ? null : date;
}

function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearchableText(doc) {
  return [
    doc.title,
    ...(Array.isArray(doc.authors) ? doc.authors : []),
    doc.category,
    doc.isbn,
    doc.publisher,
    ...(Array.isArray(doc.keywords) ? doc.keywords : []),
    doc.description,
  ]
    .filter(Boolean)
    .join(' ');
}

function enforceDocumentAccess(doc, user, { allowStaffBypass = true } = {}) {
  if (!doc) return;

  const isStaff = Boolean(user && ['LIBRARIAN', 'ADMIN'].includes(user.role));
  const uploaderId = doc.uploadedById?._id
    ? String(doc.uploadedById._id)
    : doc.uploadedById
    ? String(doc.uploadedById)
    : '';
  const isUploader = Boolean(user?._id && uploaderId && uploaderId === String(user._id));

  if (allowStaffBypass && (isStaff || isUploader)) {
    return;
  }

  if (doc.isRevoked) {
    throw new AppError(
      doc.revokedReason || 'Tài liệu này đã bị thu hồi quyền truy cập',
      403,
      'DOC_REVOKED'
    );
  }

  const now = new Date();
  if (doc.availableFrom && new Date(doc.availableFrom) > now) {
    throw new AppError(
      'Tài liệu chưa đến thời điểm mở quyền truy cập',
      403,
      'DOC_NOT_YET_AVAILABLE'
    );
  }

  if (doc.availableUntil && new Date(doc.availableUntil) < now) {
    throw new AppError(
      'Tài liệu đã hết thời hạn mở quyền truy cập',
      403,
      'DOC_EXPIRED'
    );
  }

  if (Array.isArray(doc.allowedRoles) && doc.allowedRoles.length > 0) {
    const normalizedRoles = doc.allowedRoles.map((r) => String(r || '').toUpperCase());
    if (!user || !normalizedRoles.includes(String(user.role || '').toUpperCase())) {
      throw new AppError(
        'Vai trò tài khoản của bạn không nằm trong nhóm được cấp quyền đọc tài liệu này',
        403,
        'DOC_ROLE_FORBIDDEN'
      );
    }
  }

  if (
    Array.isArray(doc.allowedDepartments) &&
    doc.allowedDepartments.length > 0 &&
    user?.role === 'STUDENT'
  ) {
    const userDept = normalizeText(user.department || '');
    const normalizedAllowed = doc.allowedDepartments
      .map((dept) => normalizeText(dept))
      .filter(Boolean);
    if (normalizedAllowed.length > 0 && (!userDept || !normalizedAllowed.includes(userDept))) {
      throw new AppError(
        'Tài liệu chỉ mở cho khoa/ngành được chỉ định',
        403,
        'DOC_DEPT_FORBIDDEN'
      );
    }
  }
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

async function listDigitalDocs(query = {}, user = null) {
  const filter = {};
  if (query.docType) filter.docType = query.docType;
  if (query.category) filter.category = new RegExp(`^${escapeRegex(query.category)}$`, 'i');
  if (query.accessLevel) filter.accessLevel = query.accessLevel;
  if (query.linkedBookTitleId) filter.linkedBookTitleId = query.linkedBookTitleId;
  if (query.language) filter.language = new RegExp(`^${escapeRegex(query.language)}$`, 'i');

  const includeArchived = String(query.includeArchived || '').toLowerCase() === 'true';
  const includeRevoked = String(query.includeRevoked || '').toLowerCase() === 'true';
  const isStaff = Boolean(user && ['LIBRARIAN', 'ADMIN'].includes(user.role));

  if (!includeArchived) {
    filter.isLatestVersion = { $ne: false };
  }

  if (includeRevoked) {
    if (!isStaff) {
      if (user?._id) {
        filter.$or = [{ isRevoked: { $ne: true } }, { uploadedById: user._id }];
      } else {
        filter.isRevoked = { $ne: true };
      }
    }
  } else {
    filter.isRevoked = { $ne: true };
  }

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

  enforceDocumentAccess(doc, user);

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

async function createDigitalDoc({ file, body, user, req = null }) {
  if (!file) {
    throw new AppError('Vui lòng tải lên tệp PDF hợp lệ', 400, 'FILE_REQUIRED');
  }

  let validated;
  let createdDoc = null;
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
    const allowedRoles = parseAllowedRoles(validated.allowedRoles);
    const allowedDepartments = Array.from(new Set(parseStringList(validated.allowedDepartments)));
    const availableFrom = normalizeDateInput(validated.availableFrom) ?? null;
    const availableUntil = normalizeDateInput(validated.availableUntil) ?? null;
    const publishYear =
      validated.publishYear === '' || validated.publishYear === null || validated.publishYear === undefined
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
      isbn: validated.isbn || '',
      publisher: validated.publisher || '',
      language: validated.language || 'vi',
      linkedBookTitleId,
      fileStorageKey: path.basename(file.path),
      originalFileName: file.originalname || path.basename(file.path),
      fileSizeBytes: file.size || fileBuffer.length,
      fileHashSha256,
      pageCount,
      accessLevel: validated.accessLevel,
      previewPageLimit: validated.previewPageLimit || 10,
      allowedRoles,
      allowedDepartments,
      availableFrom,
      availableUntil,
      versionNumber: 1,
      versionNote: validated.versionNote || '',
      isLatestVersion: true,
      isArchived: false,
      ingestionStatus: 'PENDING',
      uploadedById: user._id,
    });
    createdDoc = created;

    triggerM4IngestionAsync(created._id);

    await logAudit({
      actorId: user._id,
      action: 'DOC_CREATE',
      targetType: 'DigitalDocument',
      targetId: created._id,
      metadata: { title: created.title },
      req,
    });

    const plain = created.toObject();
    delete plain.embedding;
    return plain;
  } catch (err) {
    if (!createdDoc) {
      safeUnlink(file.path);
    }
    throw err;
  }
}

async function updateDigitalDoc(docId, body, user, req = null) {
  const prevDoc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!prevDoc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  if (user?.role === 'LECTURER' && String(prevDoc.uploadedById) !== String(user._id)) {
    throw new AppError(
      'Bạn chỉ có quyền chỉnh sửa tài liệu do chính mình tải lên',
      403,
      'FORBIDDEN'
    );
  }

  const parsedResult = updateDocBodySchema.safeParse(body || {});
  if (!parsedResult.success) {
    const details = parsedResult.error.errors.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError('Thông tin cập nhật tài liệu không hợp lệ', 400, 'VALIDATION_ERROR', details);
  }
  const validated = parsedResult.data;

  const updateFields = {};
  if (validated.title !== undefined) updateFields.title = validated.title;
  if (validated.docType !== undefined) updateFields.docType = validated.docType;
  if (validated.category !== undefined) updateFields.category = validated.category;
  if (validated.description !== undefined) updateFields.description = validated.description;
  if (validated.isbn !== undefined) updateFields.isbn = validated.isbn;
  if (validated.publisher !== undefined) updateFields.publisher = validated.publisher;
  if (validated.language !== undefined) updateFields.language = validated.language;
  if (validated.accessLevel !== undefined) updateFields.accessLevel = validated.accessLevel;
  if (typeof validated.previewPageLimit === 'number') {
    updateFields.previewPageLimit = validated.previewPageLimit;
  }
  if (validated.versionNote !== undefined) updateFields.versionNote = validated.versionNote;

  if (validated.publishYear !== undefined) {
    updateFields.publishYear =
      validated.publishYear === '' || validated.publishYear === null
        ? null
        : Number(validated.publishYear);
  }

  if (validated.authors !== undefined) {
    updateFields.authors = parseStringList(validated.authors);
  }
  if (validated.keywords !== undefined) {
    updateFields.keywords = parseStringList(validated.keywords);
  }
  if (validated.allowedRoles !== undefined) {
    updateFields.allowedRoles = parseAllowedRoles(validated.allowedRoles);
  }
  if (validated.allowedDepartments !== undefined) {
    updateFields.allowedDepartments = Array.from(new Set(parseStringList(validated.allowedDepartments)));
  }

  if (validated.linkedBookTitleId !== undefined) {
    if (validated.linkedBookTitleId === '' || validated.linkedBookTitleId === null) {
      updateFields.linkedBookTitleId = null;
    } else {
      const bookExists = await BookTitle.exists({ _id: validated.linkedBookTitleId });
      if (!bookExists) {
        throw new AppError('Đầu sách giấy liên kết không tồn tại', 404, 'BOOK_NOT_FOUND');
      }
      updateFields.linkedBookTitleId = validated.linkedBookTitleId;
    }
  }

  if (validated.availableFrom !== undefined) {
    updateFields.availableFrom = normalizeDateInput(validated.availableFrom);
  }
  if (validated.availableUntil !== undefined) {
    updateFields.availableUntil = normalizeDateInput(validated.availableUntil);
  }

  if (validated.isRevoked !== undefined) {
    updateFields.isRevoked = validated.isRevoked;
    if (validated.isRevoked === false && validated.revokedReason === undefined) {
      updateFields.revokedReason = '';
    }
  }
  if (validated.revokedReason !== undefined) {
    updateFields.revokedReason = validated.revokedReason;
  }

  const updated = await DigitalDocument.findByIdAndUpdate(
    docId,
    { $set: updateFields },
    { new: true, runValidators: true }
  )
    .select('-embedding')
    .lean();

  const auditAction =
    validated.isRevoked === true && !prevDoc.isRevoked ? 'DOC_REVOKE' : 'DOC_UPDATE';
  await logAudit({
    actorId: user._id,
    action: auditAction,
    targetType: 'DigitalDocument',
    targetId: updated._id,
    metadata: {
      updatedFields: Object.keys(updateFields),
      isRevoked: Boolean(updated.isRevoked),
      revokedReason: updated.revokedReason || '',
    },
    req,
  });

  return updated;
}

async function createDocumentVersion({ docId, file, body, user, req = null }) {
  if (!file) {
    throw new AppError('Vui lòng tải lên tệp PDF hợp lệ', 400, 'FILE_REQUIRED');
  }

  let createdDoc = null;
  try {
    const prevDoc = await DigitalDocument.findById(docId).select('-embedding').lean();
    if (!prevDoc) {
      throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
    }

    if (user?.role === 'LECTURER' && String(prevDoc.uploadedById) !== String(user._id)) {
      throw new AppError(
        'Bạn chỉ có quyền tải lên phiên bản mới cho tài liệu do chính mình tải lên',
        403,
        'FORBIDDEN'
      );
    }

    const parsedResult = createVersionBodySchema.safeParse(body || {});
    if (!parsedResult.success) {
      const details = parsedResult.error.errors.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new AppError('Thông tin phiên bản mới không hợp lệ', 400, 'VALIDATION_ERROR', details);
    }
    const validated = parsedResult.data;

    const fileBuffer = fs.readFileSync(file.path);
    const fileHashSha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    const duplicate = await DigitalDocument.findOne({ fileHashSha256 })
      .select('_id title docType')
      .lean();
    if (duplicate) {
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
      throw new AppError('Tệp PDF không hợp lệ hoặc bị hỏng', 400, 'INVALID_PDF_FILE');
    }

    if (pageCount < 1) {
      throw new AppError('Tệp PDF không có trang nào', 400, 'EMPTY_PDF_FILE');
    }

    const rootParentId = prevDoc.parentDocumentId || prevDoc._id;
    const lineageDocs = await DigitalDocument.find({
      $or: [{ _id: rootParentId }, { parentDocumentId: rootParentId }],
    })
      .select('_id versionNumber')
      .lean();

    const maxVer = lineageDocs.reduce(
      (max, item) => Math.max(max, Number(item.versionNumber) || 1),
      Number(prevDoc.versionNumber) || 1
    );
    const nextVersionNumber = maxVer + 1;

    const nextTitle =
      validated.title && validated.title.trim() ? validated.title.trim() : prevDoc.title;
    const nextAccessLevel =
      validated.accessLevel && validated.accessLevel !== ''
        ? validated.accessLevel
        : prevDoc.accessLevel;
    const nextPreviewPageLimit =
      typeof validated.previewPageLimit === 'number'
        ? validated.previewPageLimit
        : prevDoc.previewPageLimit || 10;

    const created = await DigitalDocument.create({
      title: nextTitle,
      authors: Array.isArray(prevDoc.authors) ? prevDoc.authors : [],
      docType: prevDoc.docType,
      category: prevDoc.category,
      publishYear: prevDoc.publishYear,
      description: prevDoc.description || '',
      keywords: Array.isArray(prevDoc.keywords) ? prevDoc.keywords : [],
      isbn: prevDoc.isbn || '',
      publisher: prevDoc.publisher || '',
      language: prevDoc.language || 'vi',
      linkedBookTitleId: prevDoc.linkedBookTitleId || null,
      fileStorageKey: path.basename(file.path),
      originalFileName: file.originalname || path.basename(file.path),
      fileSizeBytes: file.size || fileBuffer.length,
      fileHashSha256,
      pageCount,
      accessLevel: nextAccessLevel,
      previewPageLimit: nextPreviewPageLimit,
      availableFrom: prevDoc.availableFrom || null,
      availableUntil: prevDoc.availableUntil || null,
      allowedRoles: Array.isArray(prevDoc.allowedRoles) ? prevDoc.allowedRoles : [],
      allowedDepartments: Array.isArray(prevDoc.allowedDepartments)
        ? prevDoc.allowedDepartments
        : [],
      isRevoked: false,
      revokedReason: '',
      versionNumber: nextVersionNumber,
      versionNote: validated.versionNote || '',
      parentDocumentId: rootParentId,
      previousVersionId: prevDoc._id,
      isLatestVersion: true,
      isArchived: false,
      ingestionStatus: 'PENDING',
      uploadedById: user._id,
    });
    createdDoc = created;

    await DigitalDocument.updateMany(
      {
        $and: [
          { $or: [{ _id: rootParentId }, { parentDocumentId: rootParentId }] },
          { _id: { $ne: created._id } },
        ],
      },
      {
        $set: {
          isLatestVersion: false,
          isArchived: true,
        },
      }
    );

    triggerM4IngestionAsync(created._id);

    await logAudit({
      actorId: user._id,
      action: 'DOC_NEW_VERSION',
      targetType: 'DigitalDocument',
      targetId: created._id,
      metadata: {
        previousVersionId: prevDoc._id,
        parentDocumentId: rootParentId,
        versionNumber: nextVersionNumber,
        versionNote: created.versionNote || '',
      },
      req,
    });

    const plain = created.toObject();
    delete plain.embedding;
    return plain;
  } catch (err) {
    if (!createdDoc) {
      safeUnlink(file.path);
    }
    throw err;
  }
}

async function listDocumentVersions(docId) {
  const doc = await DigitalDocument.findById(docId).select('_id parentDocumentId').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  const rootParentId = doc.parentDocumentId || doc._id;
  const items = await DigitalDocument.find({
    $or: [{ _id: rootParentId }, { parentDocumentId: rootParentId }],
  })
    .select('-embedding')
    .sort({ versionNumber: -1, createdAt: -1 })
    .lean();

  return { items };
}

async function getDocumentAccessLogs(docId) {
  const exists = await DigitalDocument.exists({ _id: docId });
  if (!exists) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  const items = await listAuditLogs({
    targetType: 'DigitalDocument',
    targetId: docId,
    limit: 80,
  });

  return { items };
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

  enforceDocumentAccess(doc, user);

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

async function getDownloadPayload(docId, user = null) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  enforceDocumentAccess(doc, user);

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
  enforceDocumentAccess,
  listDigitalDocs,
  getDigitalDocById,
  createDigitalDoc,
  updateDigitalDoc,
  createDocumentVersion,
  listDocumentVersions,
  getDocumentAccessLogs,
  getStreamPayload,
  recordDocumentView,
  getDownloadPayload,
  getReadingProgress,
  upsertReadingProgress,
  getBookTitleOptions,
};
