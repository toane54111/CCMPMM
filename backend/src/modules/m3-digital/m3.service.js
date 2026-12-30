const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');
const { acquireResourceLock } = require('../../shared/utils/resourceLock');
const { withSafeTransaction } = require('../../config/db');
const { BookTitle, DigitalDocument, ReadingProgress, User } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { decodeUtf8FileName } = require('../../shared/utils/utf8FileName');
const { getBookAvailabilityMap } = require('../../shared/services/availability.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');
const { buildTaxonomy, resolveFaculty, resolveBookFields, inferFacultyFromCategory } = require('../../shared/utils/academicTaxonomy');
const { logAudit, listAuditLogs } = require('../../shared/services/audit.service');
const { renderWatermarkedPage, extractPageTextLayout } = require('./m3.pages.service');
const digitalLoans = require('./digitalLoan.service');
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
    doc.faculty,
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

  if (doc.isPrivate) {
    const isAdmin = user?.role === 'ADMIN';
    if (!isUploader && !isAdmin) {
      throw new AppError(
        'Tài liệu cá nhân chỉ chủ sở hữu mới được truy cập',
        403,
        'DOC_PRIVATE'
      );
    }
    return;
  }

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

  if (doc.availableUntil && new Date(doc.availableUntil) <= now) {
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
    (!user || user.role === 'READER')
  ) {
    const userDept = normalizeText(user?.department || '');
    const normalizedAllowed = doc.allowedDepartments
      .map((dept) => normalizeText(dept))
      .filter(Boolean);
    if (normalizedAllowed.length > 0 && !normalizedAllowed.includes(userDept) && !normalizedAllowed.includes(user?.facultyCode)) {
      throw new AppError(
        'Tài liệu chỉ mở cho khoa/ngành được chỉ định',
        403,
        'DOC_DEPT_FORBIDDEN'
      );
    }
  }
}

// Catalog visibility is independent of the right to fetch content.
async function enforceReadingAccess(doc, user, options) {
  enforceDocumentAccess(doc, user, options);
  return digitalLoans.requireDigitalLoan(doc, user);
}

async function borrowDigitalDoc(docId, user, req) {
  return digitalLoans.withDocumentLock(docId, doc => {
    enforceDocumentAccess(doc, user, { allowStaffBypass: false });
    return digitalLoans.borrow(doc, user, req);
  });
}

function previewPages(doc, user) {
  return Math.min(user ? 2 : 1, doc.pageCount || 1, doc.previewPageLimit || 2);
}

function canViewMetadata(doc, user) {
  try {
    enforceDocumentAccess(doc, user);
    return true;
  } catch (err) {
    if (err.statusCode === 403) return false;
    throw err;
  }
}

async function rejectDuplicatePdf(fileHashSha256, user) {
  const doc = await DigitalDocument.findOne({ fileHashSha256 }).select('-embedding').lean();
  if (!doc) return;
  if (!canViewMetadata(doc, user)) {
    throw new AppError('Tệp đã tồn tại nhưng bạn không có quyền mở bản này. Hãy chọn tệp khác.', 409, 'DUPLICATE_FILE');
  }
  throw new AppError(
    `Tài liệu PDF này đã tồn tại trong kho số ("${doc.title}")`,
    409, 'DUPLICATE_FILE', { existingDocId: doc._id, existingTitle: doc.title }
  );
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
  if (query.linkedBookTitleId) filter.linkedBookTitleId = query.linkedBookTitleId;
  if (query.language) filter.language = new RegExp(`^${escapeRegex(query.language)}$`, 'i');

  const includeArchived = String(query.includeArchived || '').toLowerCase() === 'true';
  const includeRevoked = String(query.includeRevoked || '').toLowerCase() === 'true';
  const isStaff = Boolean(user && ['LIBRARIAN', 'ADMIN'].includes(user.role));

  if (!includeArchived) {
    filter.isLatestVersion = { $ne: false };
  }

  const privateVisibility = user?._id
    ? {
        $or: [
          { isPrivate: { $ne: true } },
          { uploadedById: user._id },
        ],
      }
    : { isPrivate: { $ne: true } };
  filter.$and = [...(Array.isArray(filter.$and) ? filter.$and : []), privateVisibility];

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
    .sort({ createdAt: -1, _id: 1 })
    .lean();

  // Derive choices and results from the same visible documents, including
  // older uploads whose faculty was never stored.
  docs = docs.filter(doc => canViewMetadata(doc, user));
  for (const doc of docs) doc.faculty = resolveFaculty(doc);
  const taxInfo = buildTaxonomy(docs);
  for (const field of ['faculty', 'category', 'docType', 'accessLevel']) {
    if (!query[field] || query[field] === 'ALL') continue;
    const target = query[field].toLowerCase();
    docs = docs.filter(doc => doc[field]?.toLowerCase() === target);
  }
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
  await digitalLoans.attachLoans(pagedDocs, user);

  const linkedIds = pagedDocs
    .map((d) => d.linkedBookTitleId)
    .filter(Boolean);

  const [availabilityMap, linkedBooks] = await Promise.all([
    getBookAvailabilityMap(linkedIds),
    linkedIds.length > 0
      ? BookTitle.find({ _id: { $in: linkedIds } })
          .select('_id title authors isbn faculty category bookType coverUrl defaultShelfLocation totalCopies availableCopies')
          .lean()
      : [],
  ]);

  const bookMap = new Map(linkedBooks.map(b => [String(b._id), { ...b, ...resolveBookFields(b) }]));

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
    faculties: taxInfo.faculties,
    categories: taxInfo.categories,
    taxonomy: taxInfo.taxonomy,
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
        .select('_id title authors isbn faculty category bookType coverUrl defaultShelfLocation totalCopies availableCopies')
        .lean(),
    ]);
    availabilitySummary = availMap.get(String(doc.linkedBookTitleId)) || null;
    linkedBook = book ? { ...book, ...resolveBookFields(book) } : null;
  }

  await digitalLoans.attachLoans([doc], user);
  const isPreviewOnly = !user || Boolean(doc.loanSummary?.locked);
  const effectivePageLimit = isPreviewOnly ? previewPages(doc, user) : doc.pageCount;

  return {
    ...doc,
    faculty: resolveFaculty(doc),
    linkedBook,
    availabilitySummary,
    accessSummary: {
      accessLevel: doc.accessLevel,
      isPreviewOnly,
      effectivePageLimit,
      canDownload: false,
      requiresAuth: !user,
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

    await rejectDuplicatePdf(fileHashSha256, user);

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

    const isStudentUploader = user?.role === 'READER';
    const isPrivate =
      isStudentUploader ||
      validated.isPrivate === true ||
      validated.isPrivate === 'true';
    const authors = parseStringList(validated.authors);
    const keywords = parseStringList(validated.keywords);
    const allowedRoles = isPrivate ? [] : parseAllowedRoles(validated.allowedRoles);
    const allowedDepartments = isPrivate
      ? []
      : Array.from(new Set(parseStringList(validated.allowedDepartments)));
    const availableFrom = isPrivate ? null : normalizeDateInput(validated.availableFrom) ?? null;
    const availableUntil = isPrivate ? null : normalizeDateInput(validated.availableUntil) ?? null;
    const publishYear =
      validated.publishYear === '' || validated.publishYear === null || validated.publishYear === undefined
        ? undefined
        : Number(validated.publishYear);

    await digitalLoans.validatePolicyChange({ isPrivate }, validated);
    const created = await DigitalDocument.create({
      loanDurationDays: validated.loanDurationDays ?? null,
      maxConcurrentLoans: validated.maxConcurrentLoans ?? null,
      title: validated.title,
      authors,
      docType: validated.docType,
      faculty: resolveFaculty(validated),
      category: validated.category,
      publishYear,
      description: validated.description || '',
      keywords,
      isbn: validated.isbn || '',
      publisher: validated.publisher || '',
      language: validated.language || 'vi',
      linkedBookTitleId,
      fileStorageKey: path.basename(file.path),
      originalFileName: decodeUtf8FileName(file.originalname || path.basename(file.path)),
      fileSizeBytes: file.size || fileBuffer.length,
      fileHashSha256,
      pageCount,
      isPrivate,
      accessLevel: isStudentUploader ? 'STREAM_ONLY' : validated.accessLevel,
      previewPageLimit: isStudentUploader ? 10 : validated.previewPageLimit || 10,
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
  return digitalLoans.withDocumentLock(docId, doc => updateLockedDoc(doc, body, user, req));
}

async function updateLockedDoc(prevDoc, body, user, req) {
  const docId = prevDoc._id;
  enforceDocumentAccess(prevDoc, user);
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
  if (validated.loanDurationDays !== undefined) updateFields.loanDurationDays = validated.loanDurationDays;
  if (validated.maxConcurrentLoans !== undefined) updateFields.maxConcurrentLoans = validated.maxConcurrentLoans;
  if (validated.title !== undefined) updateFields.title = validated.title;
  if (validated.docType !== undefined) updateFields.docType = validated.docType;
  if (validated.faculty !== undefined) {
    updateFields.faculty =
      String(validated.faculty || '').trim() ||
      inferFacultyFromCategory(validated.category || prevDoc.category, validated.title || prevDoc.title);
  }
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

  await digitalLoans.validatePolicyChange(prevDoc, updateFields);
  const updated = await DigitalDocument.findByIdAndUpdate(
    docId,
    { $set: updateFields },
    { new: true, runValidators: true }
  )
    .select('-embedding')
    .lean();

  if (!updated.isPrivate) await digitalLoans.syncPolicy(updated);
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
  let release;
  try {
    let prevDoc = await DigitalDocument.findById(docId).select('-embedding').lean();
    if (!prevDoc) {
      throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
    }

    enforceDocumentAccess(prevDoc, user);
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

    await rejectDuplicatePdf(fileHashSha256, user);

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
    const conflict = new AppError('Phiên bản đang được cập nhật hoặc đã thay đổi. Vui lòng tải lại.', 409, 'VERSION_CONFLICT');
    release = await acquireResourceLock('version:' + rootParentId, conflict);
    prevDoc = await DigitalDocument.findById(docId).select('-embedding').lean();
    if (!prevDoc || prevDoc.isLatestVersion === false || prevDoc.isArchived) throw conflict;
    enforceDocumentAccess(prevDoc, user);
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

    const version = {
      title: nextTitle,
      faculty: prevDoc.faculty,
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
      originalFileName: decodeUtf8FileName(file.originalname || path.basename(file.path)),
      fileSizeBytes: file.size || fileBuffer.length,
      fileHashSha256,
      pageCount,
      isPrivate: Boolean(prevDoc.isPrivate),
      accessLevel: nextAccessLevel,
      loanDurationDays: prevDoc.loanDurationDays ?? null,
      maxConcurrentLoans: prevDoc.maxConcurrentLoans ?? null,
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
    };

    const created = await withSafeTransaction(async session => {
      // Insert first so a failed insert never hides the original document.
      const [next] = await DigitalDocument.create([version], { session });
      try {
        const result = await DigitalDocument.updateOne(
          { _id: prevDoc._id, isLatestVersion: { $ne: false }, isArchived: { $ne: true } },
          { $set: { isLatestVersion: false, isArchived: true } },
          { session }
        );
        if (!result.matchedCount) throw conflict;
      } catch (err) {
        if (!session) {
          // A lost acknowledgement may mean the archive actually succeeded.
          createdDoc = next;
          const original = await DigitalDocument.findById(prevDoc._id).select('isLatestVersion').lean();
          if (original && original.isLatestVersion !== false) {
            await DigitalDocument.deleteOne({ _id: next._id });
            createdDoc = null;
          } else if (original && err !== conflict) {
            return next;
          }
        }
        throw err;
      }
      return next;
    });
    createdDoc = created;

    if (!prevDoc.isPrivate) await digitalLoans.syncPolicy({ ...prevDoc, isArchived: true });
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
  } finally {
    if (release) await release();
  }
}

async function listDocumentVersions(docId, user) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  enforceDocumentAccess(doc, user);
  const rootParentId = doc.parentDocumentId || doc._id;
  const items = await DigitalDocument.find({
    $or: [{ _id: rootParentId }, { parentDocumentId: rootParentId }],
  })
    .select('-embedding')
    .sort({ versionNumber: -1, createdAt: -1 })
    .lean();

  return { items: items.filter(item => canViewMetadata(item, user)) };
}

async function getDocumentAccessLogs(docId) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  const items = await listAuditLogs({
    targetType: 'DigitalDocument',
    targetId: docId,
    limit: 80,
  });

  return { items };
}

async function resolvePageAccess(docId, pageNumberRaw, { user = null, isPreviewQuery = false } = {}) {
  const doc = await DigitalDocument.findById(docId).select('-embedding').lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  enforceDocumentAccess(doc, user);

  const pageNumber = Number(pageNumberRaw);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new AppError('Số trang tài liệu không hợp lệ', 400, 'INVALID_PAGE_NUMBER');
  }

  // Guest (unauthenticated): strictly limited to Page 1 (cover page) only.
  if (!user) {
    const guestCoverLimit = 1;
    if (pageNumber > guestCoverLimit) {
      throw new AppError(
        'Khách chỉ được xem trang đầu. Hãy đăng nhập và mượn để đọc toàn văn.',
        401,
        'GUEST_COVER_ONLY',
        { previewPageLimit: guestCoverLimit }
      );
    }
    return { doc, pageNumber, isPreviewOnly: true, previewLimit: guestCoverLimit };
  }

  // Never trust a browser flag as proof of a checkout. Apply the same boundary
  // to the JPEG, word positions and citation highlighting requests.
  const previewLimit = previewPages(doc, user);
  let isPreviewOnly = Boolean(isPreviewQuery) && !doc.isPrivate;
  if (!isPreviewOnly) {
    try {
      await digitalLoans.requireDigitalLoan(doc, user);
    } catch (err) {
      if (!['DIGITAL_LOAN_REQUIRED', 'DIGITAL_LOAN_EXPIRED'].includes(err.errorCode)) throw err;
      isPreviewOnly = true;
    }
  }

  if (isPreviewOnly && pageNumber > previewLimit) {
    throw new AppError(
      `Chỉ được xem trước ${previewLimit} trang đầu. Hãy mượn tài liệu để đọc tiếp.`,
      403,
      'PREVIEW_PAGE_LIMIT',
      { previewPageLimit: previewLimit }
    );
  }

  if (doc.pageCount && pageNumber > doc.pageCount) {
    throw new AppError('Trang tài liệu không tồn tại', 404, 'PAGE_NOT_FOUND');
  }

  return { doc, pageNumber, isPreviewOnly, previewLimit };
}

async function getPageImagePayload(docId, pageNumberRaw, { user = null, isPreviewQuery = false } = {}) {
  const { doc, pageNumber, isPreviewOnly, previewLimit } = await resolvePageAccess(
    docId,
    pageNumberRaw,
    { user, isPreviewQuery }
  );

  const buffer = await renderWatermarkedPage({
    doc,
    pageNumber,
    user,
    isPreviewOnly,
  });

  return {
    buffer,
    doc,
    pageNumber,
    isPreviewOnly,
    previewLimit,
  };
}

// Only send positions to the reader. Resolve both citation highlighting and
// selection text here, after checking access to this specific page.
function findQuoteRange(items, quote) {
  const target = normalizeText(quote).split(' ').filter(Boolean);
  if (!target.length) return null;
  const words = items.flatMap(({ str }, index) =>
    normalizeText(str).split(' ').filter(Boolean).map(word => ({ word, index })));
  for (let i = 0; i <= words.length - target.length; i++) {
    // A length-capped citation may end partway through its last word.
    if (target.every((word, j) => word === words[i + j].word ||
        (j > 0 && j === target.length - 1 && words[i + j].word.startsWith(word)))) {
      return { start: words[i].index, end: words[i + target.length - 1].index };
    }
  }
  return null;
}

async function getPageTextPayload(docId, pageNumberRaw, { user = null, isPreviewQuery = false, quote = '' } = {}) {
  const { doc, pageNumber, isPreviewOnly, previewLimit } = await resolvePageAccess(
    docId,
    pageNumberRaw,
    { user, isPreviewQuery }
  );
  const { items, baseWidth, baseHeight } = await extractPageTextLayout({ doc, pageNumber });
  return {
    baseWidth, baseHeight,
    items: items.map(({ left, top, width, height, angle }) => ({ left, top, width, height, angle })),
    highlight: quote ? findQuoteRange(items, quote) : null,
    docId: String(doc._id),
    pageNumber,
    isPreviewOnly,
    previewLimit,
  };
}

async function resolveSelectedWords(doc, pageNumber, { start, end }) {
  const { items } = await extractPageTextLayout({ doc, pageNumber });
  if (!Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end < start || end >= items.length || end - start >= 80) {
    throw new AppError('Hãy chọn tối đa 80 từ trong cùng một trang.', 400, 'INVALID_SELECTION_RANGE');
  }
  const text = items.slice(start, end + 1).map(item => item.str).join(' ');
  if (text.length < 2 || text.length > 500) {
    throw new AppError('Đoạn được chọn cần có từ 2 đến 500 ký tự.', 400, 'INVALID_SELECTION_LENGTH');
  }
  return text;
}

async function recordDocumentView(docId) {
  await DigitalDocument.updateOne({ _id: docId }, { $inc: { viewCount: 1 } }).catch(() => {});
}

async function getReadingProgress(docId, userId) {
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  await enforceReadingAccess(doc, await User.findById(userId).lean());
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
  const doc = await DigitalDocument.findById(docId).lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOC_NOT_FOUND');
  }

  await enforceReadingAccess(doc, await User.findById(userId).lean());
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
  enforceReadingAccess,
  borrowDigitalDoc,
  canViewMetadata,
  listDigitalDocs,
  getDigitalDocById,
  createDigitalDoc,
  updateDigitalDoc,
  createDocumentVersion,
  listDocumentVersions,
  getDocumentAccessLogs,
  getPageImagePayload,
  getPageTextPayload,
  resolveSelectedWords,
  recordDocumentView,
  getReadingProgress,
  upsertReadingProgress,
  getBookTitleOptions,
};
