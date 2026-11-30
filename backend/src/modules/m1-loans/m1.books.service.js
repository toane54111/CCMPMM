const mongoose = require('mongoose');
const {
  BookTitle,
  BookCopy,
  BookReservation,
  DigitalDocument,
  LoanItem,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { formatShelfLocation } = require('../../shared/services/availability.service');
const { embedText } = require('../../shared/services/aiProvider.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');
const { syncBookTitleCounts } = require('./m1.helpers');

function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildBookEmbeddingInput(data = {}) {
  const parts = [
    data.title || '',
    Array.isArray(data.authors) ? data.authors.join(' ') : '',
    data.category || '',
    Array.isArray(data.keywords) ? data.keywords.join(' ') : '',
    data.description || '',
  ];
  return parts.filter(Boolean).join(' ').trim();
}

function resolveBookSort(sort = 'popular') {
  switch (String(sort || '').toLowerCase()) {
    case 'newest':
      return { publishYear: -1, createdAt: -1 };
    case 'available':
      return { availableCopies: -1, borrowCount: -1, createdAt: -1 };
    case 'title':
      return { title: 1 };
    case 'popular':
    default:
      return { borrowCount: -1, createdAt: -1 };
  }
}

async function listBooks(query = {}) {
  const {
    category,
    availableOnly,
    search,
    sort = 'popular',
    page = 1,
    limit = 24,
  } = query;

  const filter = {};
  if (category && category !== 'ALL') {
    filter.category = category;
  }
  if (String(availableOnly).toLowerCase() === 'true') {
    filter.availableCopies = { $gt: 0 };
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const safePattern = escapeRegex(trimmedSearch);
    const regex = new RegExp(safePattern, 'i');
    filter.$or = [
      { title: regex },
      { authors: regex },
      { isbn: regex },
      { category: regex },
      { keywords: regex },
      { description: regex },
    ];
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 24));
  const skip = (pageNum - 1) * limitNum;

  const sortSpec = resolveBookSort(sort);

  const [rawBooks, total, categories] = await Promise.all([
    BookTitle.find(filter)
      .select('-embedding')
      .sort(sortSpec)
      .skip(skip)
      .limit(limitNum)
      .lean(),
    BookTitle.countDocuments(filter),
    BookTitle.distinct('category'),
  ]);

  let items = rawBooks;

  // Fallback accent-insensitive match if regex missed Vietnamese diacriticless queries
  if (trimmedSearch && items.length === 0) {
    const normQ = normalizeText(trimmedSearch);
    if (normQ) {
      const baseFilter = { ...filter };
      delete baseFilter.$or;
      const allCandidates = await BookTitle.find(baseFilter)
        .select('-embedding')
        .sort(sortSpec)
        .limit(200)
        .lean();

      const matched = allCandidates.filter((b) => {
        const haystack = normalizeText(
          `${b.title} ${(b.authors || []).join(' ')} ${b.isbn || ''} ${b.category || ''} ${(b.keywords || []).join(' ')}`
        );
        return haystack.includes(normQ);
      });

      const totalMatched = matched.length;
      items = matched.slice(skip, skip + limitNum);
      return {
        items: await attachBookMeta(items),
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: totalMatched,
          totalPages: Math.max(1, Math.ceil(totalMatched / limitNum)),
        },
        categories: categories.filter(Boolean).sort(),
      };
    }
  }

  return {
    items: await attachBookMeta(items),
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
    categories: categories.filter(Boolean).sort(),
  };
}

async function attachBookMeta(books = []) {
  if (!books.length) return [];
  const bookIds = books.map((b) => b._id);

  const [linkedDocs, earliestLoans] = await Promise.all([
    DigitalDocument.find({ linkedBookTitleId: { $in: bookIds } })
      .select('_id linkedBookTitleId title accessLevel ingestionStatus')
      .lean(),
    LoanItem.aggregate([
      {
        $match: {
          bookTitleId: { $in: bookIds },
          status: { $in: ['BORROWED', 'OVERDUE'] },
        },
      },
      {
        $group: {
          _id: '$bookTitleId',
          earliestReturnDate: { $min: '$dueDate' },
        },
      },
    ]),
  ]);

  const docMap = new Map(linkedDocs.map((d) => [String(d.linkedBookTitleId), d]));
  const loanMap = new Map(earliestLoans.map((l) => [String(l._id), l.earliestReturnDate]));

  return books.map((b) => {
    const key = String(b._id);
    const linkedDoc = docMap.get(key) || null;
    return {
      ...b,
      shelfLocationLabel: formatShelfLocation(b.defaultShelfLocation),
      linkedDigitalDocument: linkedDoc,
      earliestReturnDate: loanMap.get(key) || null,
    };
  });
}

async function getBookDetail(bookId, currentUser = null) {
  if (!mongoose.Types.ObjectId.isValid(bookId)) {
    throw new AppError('ID đầu sách không hợp lệ', 400, 'INVALID_BOOK_ID');
  }

  const book = await BookTitle.findById(bookId).select('-embedding').lean();
  if (!book) {
    throw new AppError('Không tìm thấy đầu sách', 404, 'BOOK_NOT_FOUND');
  }

  const [copies, linkedDigitalDocument, waitlistCount, earliestLoan] = await Promise.all([
    BookCopy.find({ bookTitleId: book._id }).sort({ copyCode: 1 }).lean(),
    DigitalDocument.findOne({ linkedBookTitleId: book._id })
      .select('_id title docType accessLevel pageCount ingestionStatus previewPageLimit')
      .lean(),
    BookReservation.countDocuments({ bookTitleId: book._id, status: 'WAITLISTED' }),
    LoanItem.findOne({
      bookTitleId: book._id,
      status: { $in: ['BORROWED', 'OVERDUE'] },
    })
      .sort({ dueDate: 1 })
      .select('dueDate')
      .lean(),
  ]);

  let myReservation = null;
  let myActiveLoan = null;
  if (currentUser?._id) {
    [myReservation, myActiveLoan] = await Promise.all([
      BookReservation.findOne({
        userId: currentUser._id,
        bookTitleId: book._id,
        status: { $in: ['HOLDING', 'WAITLISTED'] },
      })
        .populate('assignedCopyId', 'copyCode shelfOverride')
        .lean(),
      LoanItem.findOne({
        borrowerId: currentUser._id,
        bookTitleId: book._id,
        status: { $in: ['BORROWED', 'OVERDUE'] },
      })
        .populate('bookCopyId', 'copyCode')
        .lean(),
    ]);
  }

  const copiesWithShelf = copies.map((c) => {
    const effectiveShelf = c.shelfOverride?.zone ? c.shelfOverride : book.defaultShelfLocation;
    return {
      ...c,
      effectiveShelfLocation: effectiveShelf,
      shelfLocationLabel: formatShelfLocation(effectiveShelf),
    };
  });

  return {
    book: {
      ...book,
      shelfLocationLabel: formatShelfLocation(book.defaultShelfLocation),
    },
    copies: copiesWithShelf,
    linkedDigitalDocument: linkedDigitalDocument || null,
    waitlistCount,
    earliestReturnDate: earliestLoan?.dueDate || null,
    myReservation,
    myActiveLoan,
  };
}

async function createBook(payload) {
  const embeddingText = buildBookEmbeddingInput(payload);
  const embedding = embeddingText ? await embedText(embeddingText) : [];

  const created = await BookTitle.create({
    ...payload,
    embedding,
  });

  const obj = created.toObject();
  delete obj.embedding;
  return {
    ...obj,
    shelfLocationLabel: formatShelfLocation(obj.defaultShelfLocation),
  };
}

async function updateBook(bookId, payload) {
  if (!mongoose.Types.ObjectId.isValid(bookId)) {
    throw new AppError('ID đầu sách không hợp lệ', 400, 'INVALID_BOOK_ID');
  }

  const existing = await BookTitle.findById(bookId);
  if (!existing) {
    throw new AppError('Không tìm thấy đầu sách', 404, 'BOOK_NOT_FOUND');
  }

  Object.assign(existing, payload);

  const shouldReembed = ['title', 'authors', 'category', 'keywords', 'description'].some(
    (field) => payload[field] !== undefined
  );
  if (shouldReembed) {
    const text = buildBookEmbeddingInput(existing);
    existing.embedding = text ? await embedText(text) : [];
  }

  await existing.save();
  const obj = existing.toObject();
  delete obj.embedding;
  return {
    ...obj,
    shelfLocationLabel: formatShelfLocation(obj.defaultShelfLocation),
  };
}

async function createBookCopies(bookId, payload) {
  if (!mongoose.Types.ObjectId.isValid(bookId)) {
    throw new AppError('ID đầu sách không hợp lệ', 400, 'INVALID_BOOK_ID');
  }

  const book = await BookTitle.findById(bookId).select('_id title').lean();
  if (!book) {
    throw new AppError('Không tìm thấy đầu sách', 404, 'BOOK_NOT_FOUND');
  }

  const createdCopies = [];

  if (payload.copyCode) {
    const code = payload.copyCode.trim().toUpperCase();
    const dup = await BookCopy.findOne({ copyCode: code }).lean();
    if (dup) {
      throw new AppError(`Mã bản sao ${code} đã tồn tại`, 409, 'COPY_CODE_EXISTS');
    }

    const copy = await BookCopy.create({
      bookTitleId: book._id,
      copyCode: code,
      condition: payload.condition,
      borrowType: payload.borrowType,
      status: 'AVAILABLE',
      price: payload.price,
      shelfOverride: payload.shelfOverride,
      notes: payload.notes || '',
    });
    createdCopies.push(copy.toObject());
  } else {
    const count = Math.max(1, Math.min(50, Number(payload.count) || 1));
    const year = new Date().getFullYear();
    const prefix = (payload.prefix || `BC-${year}`).trim().toUpperCase();
    const regex = new RegExp(`^${escapeRegex(prefix)}-(\\d+)$`);
    const existingWithPrefix = await BookCopy.find({ copyCode: regex }).select('copyCode').lean();
    let maxSeq = 0;
    for (const c of existingWithPrefix) {
      const match = c.copyCode.match(regex);
      if (match) {
        const n = Number(match[1]);
        if (n > maxSeq) maxSeq = n;
      }
    }

    const docs = [];
    for (let i = 1; i <= count; i += 1) {
      const seqStr = String(maxSeq + i).padStart(4, '0');
      docs.push({
        bookTitleId: book._id,
        copyCode: `${prefix}-${seqStr}`,
        condition: payload.condition,
        borrowType: payload.borrowType,
        status: 'AVAILABLE',
        price: payload.price,
        shelfOverride: payload.shelfOverride,
        notes: payload.notes || '',
      });
    }

    const inserted = await BookCopy.insertMany(docs);
    for (const doc of inserted) {
      createdCopies.push(doc.toObject());
    }
  }

  const counts = await syncBookTitleCounts(book._id);
  return {
    createdCopies,
    ...counts,
  };
}

async function updateBookCopy(copyId, payload) {
  if (!mongoose.Types.ObjectId.isValid(copyId)) {
    throw new AppError('ID bản sao không hợp lệ', 400, 'INVALID_COPY_ID');
  }

  const copy = await BookCopy.findById(copyId);
  if (!copy) {
    throw new AppError('Không tìm thấy bản sao sách', 404, 'COPY_NOT_FOUND');
  }

  if (
    payload.status &&
    payload.status !== copy.status &&
    (copy.status === 'BORROWED' || copy.status === 'RESERVED')
  ) {
    const activeLoan = await LoanItem.findOne({
      bookCopyId: copy._id,
      status: { $in: ['BORROWED', 'OVERDUE'] },
    }).lean();
    if (activeLoan) {
      throw new AppError(
        'Bản sao đang được mượn, vui lòng thực hiện trả sách tại quầy POS trước khi đổi trạng thái',
        409,
        'COPY_CURRENTLY_BORROWED'
      );
    }
  }

  if (payload.condition !== undefined) copy.condition = payload.condition;
  if (payload.borrowType !== undefined) copy.borrowType = payload.borrowType;
  if (payload.status !== undefined) copy.status = payload.status;
  if (payload.price !== undefined) copy.price = payload.price;
  if (payload.shelfOverride !== undefined) copy.shelfOverride = payload.shelfOverride;
  if (payload.notes !== undefined) copy.notes = payload.notes;

  await copy.save();
  const counts = await syncBookTitleCounts(copy.bookTitleId);

  return {
    copy: copy.toObject(),
    ...counts,
  };
}

async function getBookCopiesQrSheet(bookId) {
  if (!mongoose.Types.ObjectId.isValid(bookId)) {
    throw new AppError('ID đầu sách không hợp lệ', 400, 'INVALID_BOOK_ID');
  }

  const book = await BookTitle.findById(bookId)
    .select('_id title isbn authors category defaultShelfLocation')
    .lean();
  if (!book) {
    throw new AppError('Không tìm thấy đầu sách', 404, 'BOOK_NOT_FOUND');
  }

  const copies = await BookCopy.find({ bookTitleId: book._id }).sort({ copyCode: 1 }).lean();

  const tags = copies.map((copy) => {
    const loc = copy.shelfOverride?.zone ? copy.shelfOverride : book.defaultShelfLocation;
    return {
      _id: copy._id,
      copyCode: copy.copyCode,
      qrValue: copy.copyCode,
      borrowType: copy.borrowType,
      status: copy.status,
      condition: copy.condition,
      price: copy.price,
      shelfLocationLabel: formatShelfLocation(loc),
      bookTitle: book.title,
      isbn: book.isbn || '',
    };
  });

  return {
    book: {
      ...book,
      shelfLocationLabel: formatShelfLocation(book.defaultShelfLocation),
    },
    tags,
  };
}

async function lookupCopyByCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    throw new AppError('Mã bản sao không hợp lệ', 400, 'INVALID_COPY_CODE');
  }

  const copy = await BookCopy.findOne({ copyCode: code })
    .populate('bookTitleId', 'title authors isbn category defaultShelfLocation')
    .lean();
  if (!copy) {
    throw new AppError(`Không tìm thấy bản sao có mã ${code}`, 404, 'COPY_NOT_FOUND');
  }

  const activeLoan = await LoanItem.findOne({
    bookCopyId: copy._id,
    status: { $in: ['BORROWED', 'OVERDUE'] },
  })
    .populate('borrowerId', 'studentCode fullName email role unpaidFineTotal')
    .populate('ticketId', 'ticketCode borrowedAt')
    .lean();

  const activeReservation = await BookReservation.findOne({
    assignedCopyId: copy._id,
    status: 'HOLDING',
  })
    .populate('userId', 'studentCode fullName')
    .lean();

  return {
    copy: {
      ...copy,
      shelfLocationLabel: formatShelfLocation(
        copy.shelfOverride?.zone ? copy.shelfOverride : copy.bookTitleId?.defaultShelfLocation
      ),
    },
    activeLoan: activeLoan || null,
    activeReservation: activeReservation || null,
  };
}

module.exports = {
  listBooks,
  getBookDetail,
  createBook,
  updateBook,
  createBookCopies,
  updateBookCopy,
  getBookCopiesQrSheet,
  lookupCopyByCode,
};
