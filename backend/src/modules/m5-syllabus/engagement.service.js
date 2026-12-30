const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  User,
  ShelfItem,
  Review,
  SupportTicket,
  BookTitle,
  DigitalDocument,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { logAudit } = require('../../shared/services/audit.service');

const { canViewMetadata, enforceDocumentAccess } = require('../m3-digital/m3.service');

const SHELF_BOOK_FIELDS =
  'title authors category coverUrl publishYear totalCopies availableCopies';
const SHELF_DOC_FIELDS =
  'title authors category coverUrl publishYear pageCount accessLevel isArchived isRevoked isLatestVersion ' +
  'isPrivate uploadedById allowedRoles allowedDepartments availableFrom availableUntil';

function assertObjectId(value, code = 'INVALID_ID', message = 'ID không hợp lệ') {
  if (!mongoose.Types.ObjectId.isValid(String(value || ''))) {
    throw new AppError(message, 400, code);
  }
}

function buildTargetKey(itemType, targetId) {
  return `${itemType}:${String(targetId)}`;
}

async function resolveTarget(itemType, targetId, userId) {
  if (!['BOOK', 'DOCUMENT'].includes(itemType)) {
    throw new AppError('Loại tài liệu không hợp lệ', 400, 'INVALID_ITEM_TYPE');
  }
  assertObjectId(targetId, 'INVALID_TARGET_ID', 'ID tài liệu không hợp lệ');

  if (itemType === 'BOOK') {
    const book = await BookTitle.findById(targetId).select('_id title').lean();
    if (!book) {
      throw new AppError('Không tìm thấy đầu sách', 404, 'TARGET_NOT_FOUND');
    }
    return { itemType, item: book };
  }

  const doc = await DigitalDocument.findById(targetId)
    .select(SHELF_DOC_FIELDS)
    .lean();
  if (!doc || doc.isArchived || doc.isRevoked) {
    throw new AppError('Tài liệu số không còn khả dụng', 404, 'TARGET_NOT_FOUND');
  }
  enforceDocumentAccess(doc, userId ? await User.findById(userId).lean() : null);
  return { itemType, item: doc };
}

function shelfReader(userId) {
  return User.findById(userId).select('role department').lean();
}

function formatShelfItem(raw, reader) {
  const item = raw || {};
  let target = null;

  if (item.itemType === 'BOOK') {
    const book = item.bookTitleId;
    if (book && typeof book === 'object' && book._id) {
      target = {
        id: book._id,
        type: 'BOOK',
        title: book.title,
        authors: book.authors || [],
        category: book.category || '',
        coverUrl: book.coverUrl || '',
        publishYear: book.publishYear || null,
        totalCopies: book.totalCopies ?? 0,
        availableCopies: book.availableCopies ?? 0,
        available: true,
        href: `/books/${book._id}`,
      };
    }
  } else if (item.itemType === 'DOCUMENT') {
    const doc = item.digitalDocumentId;
    if (doc && typeof doc === 'object' && doc._id) {
      const accessible = !doc.isArchived && !doc.isRevoked && canViewMetadata(doc, reader);
      target = {
        id: doc._id,
        type: 'DOCUMENT',
        title: doc.title,
        authors: doc.authors || [],
        category: doc.category || '',
        coverUrl: doc.coverUrl || '',
        publishYear: doc.publishYear || null,
        pageCount: doc.pageCount ?? 0,
        accessLevel: doc.accessLevel || 'STREAM_ONLY',
        available: accessible,
        href: accessible ? `/digital/${doc._id}` : '',
      };
    }
  }

  if (!target) {
    target = {
      id: null,
      type: item.itemType,
      title: 'Tài liệu không còn khả dụng',
      authors: [],
      category: '',
      coverUrl: '',
      publishYear: null,
      available: false,
      href: '',
    };
  }

  return {
    _id: item._id,
    itemType: item.itemType,
    notes: (item.notes || []).map((note) => ({
      _id: note._id,
      text: note.text,
      createdAt: note.createdAt,
    })),
    target,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

async function findFormattedShelfItem(userId, itemId) {
  const raw = await ShelfItem.findOne({ _id: itemId, userId })
    .populate('bookTitleId', SHELF_BOOK_FIELDS)
    .populate('digitalDocumentId', SHELF_DOC_FIELDS)
    .lean();
  return raw ? formatShelfItem(raw, await shelfReader(userId)) : null;
}

function populateShelfQuery(query) {
  return query
    .populate('bookTitleId', SHELF_BOOK_FIELDS)
    .populate('digitalDocumentId', SHELF_DOC_FIELDS);
}

// ==========================================
// Personal Shelf
// ==========================================

async function listShelf(userId) {
  const rawItems = await populateShelfQuery(
    ShelfItem.find({ userId }).sort({ updatedAt: -1, createdAt: -1 })
  ).lean();

  const reader = await shelfReader(userId);
  const items = rawItems.map(item => formatShelfItem(item, reader));
  const now = Date.now();
  const changes = rawItems.flatMap(row => {
    const doc = row.digitalDocumentId;
    return [doc?.availableFrom, doc?.availableUntil].filter(date => date && +date >= now);
  });
  const refreshAfterMs = changes.length ? Math.min(...changes.map(date => +date - now)) + 1 : null;
  return { items, refreshAfterMs };
}

async function getShelfItemByTarget(userId, { itemType, targetId }) {
  assertObjectId(targetId, 'INVALID_TARGET_ID', 'ID tài liệu không hợp lệ');
  const targetKey = buildTargetKey(itemType, targetId);
  const raw = await populateShelfQuery(ShelfItem.findOne({ userId, targetKey })).lean();
  return raw ? formatShelfItem(raw, await shelfReader(userId)) : null;
}

async function addToShelf(userId, { itemType, targetId }) {
  await resolveTarget(itemType, targetId, userId);
  const targetKey = buildTargetKey(itemType, targetId);
  const existing = await ShelfItem.findOne({ userId, targetKey });
  if (existing) {
    return findFormattedShelfItem(userId, existing._id);
  }

  const created = await ShelfItem.create({
    userId,
    itemType,
    targetKey,
    bookTitleId: itemType === 'BOOK' ? targetId : null,
    digitalDocumentId: itemType === 'DOCUMENT' ? targetId : null,
    notes: [],
  });

  return findFormattedShelfItem(userId, created._id);
}

async function removeShelfItem(userId, itemId) {
  assertObjectId(itemId, 'INVALID_SHELF_ITEM_ID', 'ID mục tủ sách không hợp lệ');
  const deleted = await ShelfItem.findOneAndDelete({ _id: itemId, userId }).lean();
  if (!deleted) {
    throw new AppError('Không tìm thấy mục trong tủ sách cá nhân', 404, 'SHELF_ITEM_NOT_FOUND');
  }
  return { _id: deleted._id };
}

async function addShelfNote(userId, itemId, { text }) {
  assertObjectId(itemId, 'INVALID_SHELF_ITEM_ID', 'ID mục tủ sách không hợp lệ');
  const item = await ShelfItem.findOne({ _id: itemId, userId });
  if (!item) {
    throw new AppError('Không tìm thấy mục trong tủ sách cá nhân', 404, 'SHELF_ITEM_NOT_FOUND');
  }
  item.notes.push({ text: String(text || '').trim() });
  await item.save();
  return findFormattedShelfItem(userId, item._id);
}

async function removeShelfNote(userId, itemId, noteId) {
  assertObjectId(itemId, 'INVALID_SHELF_ITEM_ID', 'ID mục tủ sách không hợp lệ');
  assertObjectId(noteId, 'INVALID_NOTE_ID', 'ID ghi chú không hợp lệ');
  const item = await ShelfItem.findOne({ _id: itemId, userId });
  if (!item) {
    throw new AppError('Không tìm thấy mục trong tủ sách cá nhân', 404, 'SHELF_ITEM_NOT_FOUND');
  }
  const before = item.notes.length;
  item.notes = item.notes.filter((note) => String(note._id) !== String(noteId));
  if (item.notes.length === before) {
    throw new AppError('Không tìm thấy ghi chú cần xóa', 404, 'NOTE_NOT_FOUND');
  }
  await item.save();
  return findFormattedShelfItem(userId, item._id);
}

// ==========================================
// Reviews
// ==========================================

function formatPublicReview(raw) {
  const author = raw.userId && typeof raw.userId === 'object' ? raw.userId : null;
  return {
    _id: raw._id,
    rating: raw.rating,
    comment: raw.comment || '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    author: {
      fullName: author?.fullName || 'Bạn đọc SmartLib',
    },
  };
}

async function listReviews({ itemType, targetId, page = 1, limit = 10, currentUserId = null }) {
  await resolveTarget(itemType, targetId, currentUserId);
  const targetKey = buildTargetKey(itemType, targetId);
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 10));
  const publicFilter = { itemType, targetKey, isHidden: false };

  const [agg, total, rawItems, myRaw] = await Promise.all([
    Review.aggregate([
      { $match: publicFilter },
      { $group: { _id: null, averageRating: { $avg: '$rating' } } },
    ]),
    Review.countDocuments(publicFilter),
    Review.find(publicFilter)
      .populate('userId', 'fullName')
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    currentUserId
      ? Review.findOne({ userId: currentUserId, targetKey }).lean()
      : Promise.resolve(null),
  ]);

  const averageRating = agg[0]?.averageRating ? Number(agg[0].averageRating.toFixed(1)) : 0;

  return {
    summary: {
      averageRating,
      total,
    },
    items: rawItems.map(formatPublicReview),
    myReview: myRaw
      ? {
          _id: myRaw._id,
          rating: myRaw.rating,
          comment: myRaw.comment || '',
          isHidden: Boolean(myRaw.isHidden),
          hiddenReason: myRaw.isHidden ? myRaw.hiddenReason || '' : '',
          createdAt: myRaw.createdAt,
          updatedAt: myRaw.updatedAt,
        }
      : null,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function upsertReview(userId, { itemType, targetId, rating, comment = '' }) {
  await resolveTarget(itemType, targetId, userId);
  const targetKey = buildTargetKey(itemType, targetId);
  const cleanComment = String(comment || '').trim();

  let review = await Review.findOne({ userId, targetKey });
  let updated = false;
  if (review) {
    review.rating = Number(rating);
    review.comment = cleanComment;
    await review.save();
    updated = true;
  } else {
    review = await Review.create({
      userId,
      itemType,
      targetKey,
      bookTitleId: itemType === 'BOOK' ? targetId : null,
      digitalDocumentId: itemType === 'DOCUMENT' ? targetId : null,
      rating: Number(rating),
      comment: cleanComment,
    });
  }

  return {
    updated,
    review: {
      _id: review._id,
      rating: review.rating,
      comment: review.comment || '',
      isHidden: Boolean(review.isHidden),
      createdAt: review.createdAt,
      updatedAt: review.updatedAt,
    },
  };
}

async function listReviewsForStaff({ itemType = '', hidden = '', search = '', page = 1, limit = 20 } = {}) {
  const filter = {};
  if (itemType) filter.itemType = itemType;
  if (hidden === 'true') filter.isHidden = true;
  if (hidden === 'false') filter.isHidden = false;

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const cleanSearch = String(search || '').trim().toLowerCase();

  const rawItems = await Review.find(filter)
    .populate('userId', 'fullName email studentCode role')
    .populate('bookTitleId', 'title')
    .populate('digitalDocumentId', 'title')
    .sort({ createdAt: -1, _id: -1 })
    .limit(cleanSearch ? 500 : safeLimit)
    .skip(cleanSearch ? 0 : (safePage - 1) * safeLimit)
    .lean();

  const mapped = rawItems.map((raw) => {
    const targetTitle =
      raw.itemType === 'BOOK'
        ? raw.bookTitleId?.title || 'Đầu sách không còn khả dụng'
        : raw.digitalDocumentId?.title || 'Tài liệu số không còn khả dụng';
    return {
      _id: raw._id,
      itemType: raw.itemType,
      rating: raw.rating,
      comment: raw.comment || '',
      isHidden: Boolean(raw.isHidden),
      hiddenReason: raw.hiddenReason || '',
      hiddenAt: raw.hiddenAt || null,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
      targetTitle,
      targetId:
        raw.itemType === 'BOOK' ? raw.bookTitleId?._id || null : raw.digitalDocumentId?._id || null,
      reader: {
        _id: raw.userId?._id || null,
        fullName: raw.userId?.fullName || 'Bạn đọc',
        email: raw.userId?.email || '',
        studentCode: raw.userId?.studentCode || '',
      },
    };
  });

  let items = mapped;
  let total = 0;
  if (cleanSearch) {
    items = mapped.filter((r) =>
      [r.targetTitle, r.comment, r.reader.fullName, r.reader.email, r.reader.studentCode]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(cleanSearch))
    );
    total = items.length;
    items = items.slice((safePage - 1) * safeLimit, safePage * safeLimit);
  } else {
    total = await Review.countDocuments(filter);
  }

  return {
    items,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function moderateReview(reviewId, { hidden, reason = '' }, actor, req = null) {
  assertObjectId(reviewId, 'INVALID_REVIEW_ID', 'ID đánh giá không hợp lệ');
  const review = await Review.findById(reviewId);
  if (!review) {
    throw new AppError('Không tìm thấy đánh giá', 404, 'REVIEW_NOT_FOUND');
  }

  review.isHidden = Boolean(hidden);
  review.hiddenReason = hidden ? String(reason || '').trim() : '';
  review.hiddenById = hidden ? actor?._id || req?.user?._id || null : null;
  review.hiddenAt = hidden ? new Date() : null;
  await review.save();

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: hidden ? 'REVIEW_HIDE' : 'REVIEW_UNHIDE',
    targetType: 'Review',
    targetId: review._id,
    metadata: {
      rating: review.rating,
      targetKey: review.targetKey,
      reason: reason || '',
    },
    req,
  });

  return {
    _id: review._id,
    isHidden: review.isHidden,
    hiddenReason: review.hiddenReason,
    hiddenAt: review.hiddenAt,
  };
}

// ==========================================
// Reader Support Tickets
// ==========================================

function generateTicketCode() {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `SP-${stamp}-${rand}`;
}

function formatTicket(raw) {
  const reader = raw.userId && typeof raw.userId === 'object' ? raw.userId : null;
  const handler = raw.handledById && typeof raw.handledById === 'object' ? raw.handledById : null;
  return {
    _id: raw._id,
    ticketCode: raw.ticketCode,
    type: raw.type,
    title: raw.title,
    description: raw.description,
    itemType: raw.itemType || null,
    targetId:
      raw.itemType === 'BOOK'
        ? raw.bookTitleId || null
        : raw.itemType === 'DOCUMENT'
          ? raw.digitalDocumentId || null
          : null,
    relatedLabel: raw.relatedLabel || '',
    attachment:
      raw.attachment?.dataBase64 && raw.attachment?.mimeType
        ? {
            fileName: raw.attachment.fileName || 'anh-minh-hoa',
            mimeType: raw.attachment.mimeType,
            sizeBytes: raw.attachment.sizeBytes || 0,
            dataUrl: `data:${raw.attachment.mimeType};base64,${raw.attachment.dataBase64}`,
          }
        : null,
    status: raw.status,
    resolutionNote: raw.resolutionNote || '',
    resolvedAt: raw.resolvedAt || null,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    reader: reader
      ? {
          _id: reader._id,
          fullName: reader.fullName || 'Bạn đọc',
          email: reader.email || '',
          studentCode: reader.studentCode || '',
        }
      : null,
    handler: handler
      ? {
          _id: handler._id,
          fullName: handler.fullName || 'Thủ thư',
        }
      : null,
  };
}

async function createTicket(userId, payload, req = null) {
  const { type, title, description, itemType, targetId, relatedLabel } = payload;
  let resolvedItemType = null;
  let bookTitleId = null;
  let digitalDocumentId = null;
  let finalRelatedLabel = String(relatedLabel || '').trim();
  let attachment = {
    fileName: '',
    mimeType: '',
    sizeBytes: 0,
    dataBase64: '',
  };

  if (req?.file?.buffer) {
    attachment = {
      fileName: String(req.file.originalname || 'anh-minh-hoa').slice(0, 200),
      mimeType: String(req.file.mimetype || ''),
      sizeBytes: Number(req.file.size) || req.file.buffer.length,
      dataBase64: req.file.buffer.toString('base64'),
    };
  }

  if (itemType && targetId) {
    const resolved = await resolveTarget(itemType, targetId, userId);
    resolvedItemType = itemType;
    if (itemType === 'BOOK') {
      bookTitleId = resolved.item._id;
    } else {
      digitalDocumentId = resolved.item._id;
    }
    if (!finalRelatedLabel) finalRelatedLabel = resolved.item.title || '';
  }

  const created = await SupportTicket.create({
    ticketCode: generateTicketCode(),
    userId,
    type,
    title: String(title || '').trim(),
    description: String(description || '').trim(),
    itemType: resolvedItemType,
    bookTitleId,
    digitalDocumentId,
    relatedLabel: finalRelatedLabel,
    attachment,
    status: 'NEW',
  });

  const raw = await SupportTicket.findById(created._id)
    .populate('userId', 'fullName email studentCode role')
    .lean();
  return formatTicket(raw);
}

async function listMyTickets(userId) {
  const rawItems = await SupportTicket.find({ userId })
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  return { items: rawItems.map(formatTicket) };
}

async function listTicketsForStaff({ status = '', type = '', search = '', page = 1, limit = 20 } = {}) {
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const cleanSearch = String(search || '').trim().toLowerCase();

  const rawItems = await SupportTicket.find(filter)
    .populate('userId', 'fullName email studentCode')
    .populate('handledById', 'fullName')
    .sort({ createdAt: -1, _id: -1 })
    .limit(cleanSearch ? 500 : safeLimit)
    .skip(cleanSearch ? 0 : (safePage - 1) * safeLimit)
    .lean();

  const mapped = rawItems.map(formatTicket);
  let items = mapped;
  let total = 0;
  if (cleanSearch) {
    items = mapped.filter((t) =>
      [
        t.ticketCode,
        t.title,
        t.description,
        t.relatedLabel,
        t.reader?.fullName,
        t.reader?.email,
        t.reader?.studentCode,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(cleanSearch))
    );
    total = items.length;
    items = items.slice((safePage - 1) * safeLimit, safePage * safeLimit);
  } else {
    total = await SupportTicket.countDocuments(filter);
  }

  const statusAgg = await SupportTicket.aggregate([
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const counts = { all: 0, NEW: 0, IN_PROGRESS: 0, RESOLVED: 0 };
  statusAgg.forEach((row) => {
    counts[row._id] = row.count;
    counts.all += row.count;
  });

  return {
    items,
    counts,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function updateTicketStatus(ticketId, { status, resolutionNote = '' }, actor, req = null) {
  assertObjectId(ticketId, 'INVALID_TICKET_ID', 'ID yêu cầu không hợp lệ');
  const ticket = await SupportTicket.findById(ticketId);
  if (!ticket) {
    throw new AppError('Không tìm thấy yêu cầu hỗ trợ', 404, 'TICKET_NOT_FOUND');
  }

  const allowedNextStatuses = {
    NEW: ['NEW', 'IN_PROGRESS', 'RESOLVED'],
    IN_PROGRESS: ['IN_PROGRESS', 'RESOLVED'],
    RESOLVED: ['RESOLVED'],
  };
  if (!allowedNextStatuses[ticket.status]?.includes(status)) {
    throw new AppError(
      'Không thể chuyển trạng thái yêu cầu theo chiều ngược lại',
      400,
      'INVALID_TICKET_STATUS_TRANSITION'
    );
  }

  const now = new Date();
  if (now < ticket.createdAt || now < ticket.updatedAt || now < ticket.resolvedAt) {
    throw new AppError('Giờ máy chủ sớm hơn lúc tạo hoặc cập nhật yêu cầu. Hãy kiểm tra lại.', 409, 'TICKET_TIME_CONFLICT');
  }
  const changed = await SupportTicket.updateOne(
    { _id: ticket._id, status: ticket.status, updatedAt: ticket.updatedAt },
    { $set: {
      status,
      resolutionNote: resolutionNote ? String(resolutionNote).trim() : ticket.resolutionNote,
      handledById: actor?._id || req?.user?._id || null,
      resolvedAt: status === 'RESOLVED' ? ticket.resolvedAt || now : null,
    } },
    { runValidators: true }
  );
  if (!changed.matchedCount) {
    throw new AppError('Yêu cầu đã thay đổi. Vui lòng tải lại.', 409, 'TICKET_CHANGED');
  }

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: 'TICKET_STATUS_UPDATE',
    targetType: 'SupportTicket',
    targetId: ticket._id,
    metadata: {
      ticketCode: ticket.ticketCode,
      previousStatus: ticket.status,
      status,
      type: ticket.type,
    },
    req,
  });

  const raw = await SupportTicket.findById(ticket._id)
    .populate('userId', 'fullName email studentCode')
    .populate('handledById', 'fullName')
    .lean();
  return formatTicket(raw);
}

module.exports = {
  listShelf,
  getShelfItemByTarget,
  addToShelf,
  removeShelfItem,
  addShelfNote,
  removeShelfNote,
  listReviews,
  upsertReview,
  listReviewsForStaff,
  moderateReview,
  createTicket,
  listMyTickets,
  listTicketsForStaff,
  updateTicketStatus,
};
