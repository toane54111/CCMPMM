const mongoose = require('mongoose');
const {
  User,
  BookTitle,
  BookCopy,
  DigitalDocument,
  LoanItem,
  ReadingProgress,
  SyllabusAnalysis,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { formatShelfLocation } = require('../../shared/services/availability.service');
const { embedText, generateStructuredJson } = require('../../shared/services/aiProvider.service');
const { normalizeText, tokenize, hybridRankItems } = require('../../shared/services/vectorSearch.service');
const { buildTaxonomy, resolveBookFields, VALID_BOOK_TYPES } = require('../../shared/utils/academicTaxonomy');
const { getPolicy } = require('../../shared/utils/datePolicy');
const { loanTimeError, syncBookTitleCounts } = require('./m1.helpers');

function computeMissingFields(book = {}) {
  const missing = [];
  if (!String(book.isbn || '').trim()) missing.push('ISBN');
  if (!String(book.publisher || '').trim()) missing.push('Nhà xuất bản');
  if (!book.publishYear) missing.push('Năm xuất bản');
  if (!Array.isArray(book.keywords) || book.keywords.length === 0) missing.push('Từ khóa');
  if (String(book.description || '').trim().length < 20) missing.push('Mô tả');
  return missing;
}

function escapeRegex(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildBookEmbeddingInput(data = {}) {
  const parts = [
    data.title || '',
    Array.isArray(data.authors) ? data.authors.join(' ') : '',
    data.faculty || '',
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

async function loadBookTaxonomy() {
  // Current titles need only a distinct (faculty, category) pair. For old data
  // resolve missing fields once, before counting and paginating the results.
  const [groups, legacy] = await Promise.all([
    BookTitle.aggregate([
      { $match: { faculty: /\S/ } },
      { $group: { _id: { faculty: '$faculty', category: '$category' } } },
    ]),
    BookTitle.find({ $or: [
      { faculty: { $in: [null, '', /^\s|\s$/] } },
      { bookType: { $nin: [...VALID_BOOK_TYPES] } },
    ] })
      .select('title category faculty bookType').lean(),
  ]);
  const resolved = legacy.map(book => ({ ...book, ...resolveBookFields(book) }));
  return {
    taxInfo: buildTaxonomy([...groups.map(group => group._id), ...resolved]),
    legacy: resolved,
  };
}

async function listBooks(query = {}, currentUser = null) {
  const {
    faculty,
    category,
    bookType,
    availableOnly,
    missingMetadata,
    search,
    sort = 'popular',
    page = 1,
    limit = 24,
  } = query;

  const { taxInfo, legacy } = await loadBookTaxonomy();
  const filter = {};
  function matchField(field, value) {
    const ids = legacy.filter(book => book[field] === value).map(book => book._id);
    if (ids.length) {
      filter.$and ??= [];
      filter.$and.push({ $or: [{ [field]: value }, { _id: { $in: ids } }] });
    } else {
      filter[field] = value;
    }
  }
  if (faculty && faculty !== 'ALL') {
    matchField('faculty', String(faculty).trim());
  }
  if (category && category !== 'ALL') {
    filter.category = category;
  }
  if (bookType && bookType !== 'ALL' && VALID_BOOK_TYPES.has(String(bookType).toUpperCase())) {
    matchField('bookType', String(bookType).toUpperCase());
  }
  if (String(availableOnly).toLowerCase() === 'true') {
    filter.availableCopies = { $gt: 0 };
  }
  if (String(missingMetadata).toLowerCase() === 'true') {
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: [
          { isbn: { $in: [null, ''] } },
          { isbn: { $exists: false } },
          { publisher: { $in: [null, ''] } },
          { publisher: { $exists: false } },
          { publishYear: { $in: [null, 0] } },
          { publishYear: { $exists: false } },
          { keywords: { $size: 0 } },
          { keywords: { $exists: false } },
          { description: { $in: [null, ''] } },
          { description: { $regex: /^.{0,19}$/s } },
        ],
      },
    ];
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const safePattern = escapeRegex(trimmedSearch);
    const regex = new RegExp(safePattern, 'i');
    filter.$or = [
      { title: regex },
      { authors: regex },
      { isbn: regex },
      { faculty: regex },
      { category: regex },
      { keywords: regex },
      { description: regex },
    ];
    const ids = legacy.filter(book => regex.test(book.faculty)).map(book => book._id);
    if (ids.length) filter.$or.push({ _id: { $in: ids } });
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 24));
  const skip = (pageNum - 1) * limitNum;

  const sortSpec = { ...resolveBookSort(sort), _id: 1 };

  const [rawBooks, total] = await Promise.all([
    BookTitle.find(filter)
      .select('-embedding')
      .sort(sortSpec)
      .skip(skip)
      .limit(limitNum)
      .lean(),
    BookTitle.countDocuments(filter),
  ]);

  let items = rawBooks;

  // Fallback accent-insensitive match if regex missed Vietnamese diacriticless queries
  if (trimmedSearch && total === 0) {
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
          `${b.title} ${(b.authors || []).join(' ')} ${b.isbn || ''} ${resolveBookFields(b).faculty} ${b.category || ''} ${(b.keywords || []).join(' ')}`
        );
        return haystack.includes(normQ);
      });

      const totalMatched = matched.length;
      items = matched.slice(skip, skip + limitNum);
      return {
        items: await attachBookMeta(items, currentUser),
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: totalMatched,
          totalPages: Math.max(1, Math.ceil(totalMatched / limitNum)),
        },
        faculties: taxInfo.faculties,
        categories: taxInfo.categories,
        taxonomy: taxInfo.taxonomy,
      };
    }
  }

  return {
    items: await attachBookMeta(items, currentUser),
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
    faculties: taxInfo.faculties,
    categories: taxInfo.categories,
    taxonomy: taxInfo.taxonomy,
  };
}

// Public catalog and personal suggestions may only link to readable library copies.
// Never expose the title or id of someone else's personal upload as a book edition.
async function getLinkedDocuments(bookIds, user) {
  const { enforceDocumentAccess } = require('../m3-digital/m3.service');
  const candidates = await DigitalDocument.find({
    linkedBookTitleId: { $in: bookIds },
    isPrivate: { $ne: true }, isRevoked: { $ne: true },
    isArchived: { $ne: true }, isLatestVersion: { $ne: false },
  }).select('linkedBookTitleId title docType accessLevel pageCount ingestionStatus previewPageLimit allowedRoles allowedDepartments availableFrom availableUntil uploadedById')
    .sort({ updatedAt: 1 }).lean();
  return candidates.flatMap(doc => {
    try {
      enforceDocumentAccess(doc, user, { allowStaffBypass: false });
    } catch (error) {
      if (error.statusCode === 403) return [];
      throw error;
    }
    const { _id, linkedBookTitleId, title, docType, accessLevel, pageCount, ingestionStatus, previewPageLimit } = doc;
    return [{ _id, linkedBookTitleId, title, docType, accessLevel, pageCount, ingestionStatus, previewPageLimit }];
  });
}

async function attachBookMeta(books = [], user = null) {
  if (!books.length) return [];
  const bookIds = books.map((b) => b._id);

  const [linkedDocs, earliestLoans] = await Promise.all([
    getLinkedDocuments(bookIds, user),
    LoanItem.aggregate([
      {
        $match: {
          bookTitleId: { $in: bookIds },
          status: 'BORROWED', dueDate: { $gte: new Date() },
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
    const missingFields = computeMissingFields(b);
    return {
      ...b,
      ...resolveBookFields(b),
      shelfLocationLabel: formatShelfLocation(b.defaultShelfLocation),
      linkedDigitalDocument: linkedDoc,
      earliestReturnDate: loanMap.get(key) || null,
      missingFields,
      hasMissingMetadata: missingFields.length > 0,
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

  const [copies, linkedDigitalDocument, earliestLoan] = await Promise.all([
    BookCopy.find({ bookTitleId: book._id }).sort({ copyCode: 1 }).lean(),
    getLinkedDocuments([book._id], currentUser).then(docs => docs.at(-1)),
    LoanItem.findOne({
      bookTitleId: book._id,
      status: 'BORROWED', dueDate: { $gte: new Date() },
    })
      .sort({ dueDate: 1 })
      .select('dueDate')
      .lean(),
  ]);

  let myActiveLoan = null;
  if (currentUser?._id) {
    myActiveLoan = await LoanItem.findOne({
      borrowerId: currentUser._id,
      bookTitleId: book._id,
      status: { $in: ['BORROWED', 'OVERDUE'] },
    })
      .populate('bookCopyId', 'copyCode')
      .lean();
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
      ...resolveBookFields(book),
      shelfLocationLabel: formatShelfLocation(book.defaultShelfLocation),
    },
    copies: copiesWithShelf,
    linkedDigitalDocument: linkedDigitalDocument || null,
    earliestReturnDate: earliestLoan?.dueDate || null,
    myActiveLoan,
  };
}

async function createBook(payload) {
  const finalPayload = { ...payload, ...resolveBookFields(payload) };

  const embeddingText = buildBookEmbeddingInput(finalPayload);
  const embedding = embeddingText ? await embedText(embeddingText) : [];

  const created = await BookTitle.create({
    ...finalPayload,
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
  const initialStatus = payload.condition === 'LOST' ? 'LOST'
    : payload.condition === 'DAMAGED' ? 'MAINTENANCE' : 'AVAILABLE';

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
      status: initialStatus,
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
        status: initialStatus,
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
    (payload.status && payload.status !== copy.status) ||
    (payload.borrowType && payload.borrowType !== copy.borrowType)
  ) {
    const activeLoan = await LoanItem.findOne({
      bookCopyId: copy._id,
      status: { $in: ['BORROWED', 'OVERDUE'] },
    }).lean();
    if (activeLoan) {
      throw new AppError(
        'Bản sao đang được mượn, vui lòng thực hiện trả sách tại quầy mượn trả trước khi đổi trạng thái hoặc loại cho mượn',
        409,
        'COPY_CURRENTLY_BORROWED'
      );
    }
  }

  const nextStatus = payload.status ?? copy.status;
  const nextCondition = payload.condition ?? copy.condition;
  const needsInspection = ['LOST', 'MAINTENANCE'].includes(copy.status) && !payload.condition;
  if (nextStatus === 'AVAILABLE' && (needsInspection || ['LOST', 'DAMAGED'].includes(nextCondition))) {
    throw new AppError('Cần xác nhận tình trạng sau khi tìm lại hoặc sửa sách.', 400, 'COPY_INSPECTION_REQUIRED');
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

async function listCopiesForPicker({ scope = 'checkout', search = '', page = 1, limit = 6 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 6));
  const q = String(search || '').trim();
  const skip = (safePage - 1) * safeLimit;

  if (scope === 'return') {
    const filter = { status: { $in: ['BORROWED', 'OVERDUE'] } };
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      const [matchedTitles, matchedCopies, matchedUsers] = await Promise.all([
        BookTitle.find({ $or: [{ title: rx }, { isbn: rx }, { authors: rx }, { category: rx }] })
          .select('_id')
          .lean(),
        BookCopy.find({ copyCode: rx }).select('_id').lean(),
        User.find({ $or: [{ fullName: rx }, { studentCode: rx }, { email: rx }] })
          .select('_id')
          .lean(),
      ]);
      filter.$or = [
        { bookTitleId: { $in: matchedTitles.map((t) => t._id) } },
        { bookCopyId: { $in: matchedCopies.map((c) => c._id) } },
        { borrowerId: { $in: matchedUsers.map((u) => u._id) } },
      ];
    }

    const [total, loanRows] = await Promise.all([
      LoanItem.countDocuments(filter),
      LoanItem.find(filter)
        .populate('bookCopyId', 'copyCode status')
        .populate('bookTitleId', 'title authors category coverUrl')
        .populate('borrowerId', 'fullName studentCode')
        .sort({ dueDate: 1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
    ]);

    const nowMs = Date.now();
    const items = loanRows
      .filter((row) => row.bookCopyId?.copyCode)
      .map((row) => ({
        _id: row._id,
        copyCode: row.bookCopyId.copyCode,
        title: row.bookTitleId?.title || 'Đầu sách',
        authors: row.bookTitleId?.authors || [],
        category: row.bookTitleId?.category || '',
        coverUrl: row.bookTitleId?.coverUrl || '',
        borrowerName: row.borrowerId?.fullName || '',
        borrowerCode: row.borrowerId?.studentCode || '',
        dueDate: row.dueDate,
        isOverdue:
          row.status === 'OVERDUE' ||
          Boolean(row.dueDate && new Date(row.dueDate).getTime() < nowMs),
      }));

    return {
      items,
      pagination: { page: safePage, limit: safeLimit, total },
    };
  }

  const filter = { status: 'AVAILABLE', borrowType: 'CIRCULATING', condition: { $nin: ['LOST', 'DAMAGED'] } };
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    const matchedTitles = await BookTitle.find({
      $or: [{ title: rx }, { isbn: rx }, { authors: rx }, { category: rx }],
    })
      .select('_id')
      .lean();
    filter.$or = [
      { copyCode: rx },
      { bookTitleId: { $in: matchedTitles.map((t) => t._id) } },
    ];
  }

  const [total, copyRows] = await Promise.all([
    BookCopy.countDocuments(filter),
    BookCopy.find(filter)
      .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
      .sort({ copyCode: 1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
  ]);

  const items = copyRows.map((c) => ({
    _id: c._id,
    copyCode: c.copyCode,
    title: c.bookTitleId?.title || 'Đầu sách',
    authors: c.bookTitleId?.authors || [],
    category: c.bookTitleId?.category || '',
    coverUrl: c.bookTitleId?.coverUrl || '',
    shelfLocationLabel: formatShelfLocation(
      c.shelfOverride?.zone ? c.shelfOverride : c.bookTitleId?.defaultShelfLocation
    ),
  }));

  return {
    items,
    pagination: { page: safePage, limit: safeLimit, total },
  };
}

async function lookupCopyByCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    throw new AppError('Mã bản sao không hợp lệ', 400, 'INVALID_COPY_CODE');
  }

  const copy = await BookCopy.findOne({ copyCode: code })
    .populate('bookTitleId', 'title authors isbn category coverUrl defaultShelfLocation')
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

  const policy = await getPolicy();
  return {
    damagedFinePercent: policy.damagedFinePercent ?? 50,
    lostFinePercent: policy.lostFinePercent ?? 100,
    copy: {
      ...copy,
      shelfLocationLabel: formatShelfLocation(
        copy.shelfOverride?.zone ? copy.shelfOverride : copy.bookTitleId?.defaultShelfLocation
      ),
    },
    activeLoan: activeLoan || null,
    returnDisabledReason: activeLoan ? loanTimeError(activeLoan, new Date(), 'trả sách')?.message || '' : '',
  };
}

function buildDeterministicBookMetadata({ title = '', authors = '', description = '' }) {
  const hay = normalizeText(`${title} ${Array.isArray(authors) ? authors.join(' ') : authors} ${description}`);
  const domainRules = [
    {
      category: 'Trí tuệ Nhân tạo',
      match: ['ai', 'machine learning', 'deep learning', 'tri tue nhan tao', 'hoc may', 'neural', 'rag', 'llm', 'nlp'],
      keywords: ['Trí tuệ nhân tạo', 'Machine Learning', 'Deep Learning', 'Xử lý ngôn ngữ tự nhiên', 'Học máy'],
    },
    {
      category: 'Cơ sở Dữ liệu',
      match: ['database', 'mongodb', 'sql', 'co so du lieu', 'data', 'distributed', 'du lieu', 'nosql'],
      keywords: ['Cơ sở dữ liệu', 'Hệ quản trị CSDL', 'MongoDB', 'Tối ưu truy vấn', 'Dữ liệu phân tán'],
    },
    {
      category: 'Kỹ thuật Phần mềm',
      match: ['clean code', 'architecture', 'software', 'phan mem', 'design pattern', 'react', 'node', 'web', 'agile'],
      keywords: ['Kỹ thuật phần mềm', 'Kiến trúc phần mềm', 'Clean Code', 'Thiết kế hệ thống', 'Phát triển Web'],
    },
    {
      category: 'An toàn Thông tin & Mạng',
      match: ['network', 'security', 'mang', 'an toan', 'cryptography', 'bao mat', 'cyber'],
      keywords: ['Mạng máy tính', 'An toàn thông tin', 'Mã hóa', 'Bảo mật hệ thống', 'Giao thức mạng'],
    },
    {
      category: 'Kinh tế & Quản trị',
      match: ['kinh te', 'marketing', 'quan tri', 'tai chinh', 'business', 'economics', 'management'],
      keywords: ['Kinh tế học', 'Quản trị kinh doanh', 'Chiến lược', 'Phân tích thị trường', 'Tài chính'],
    },
  ];

  let picked = {
    category: 'Công nghệ Thông tin',
    keywords: ['Công nghệ thông tin', 'Khoa học máy tính', 'Giáo trình đại học', 'Thuật toán', 'Hệ thống'],
  };
  for (const rule of domainRules) {
    if (rule.match.some((m) => hay.includes(m))) {
      picked = rule;
      break;
    }
  }

  const titleTokens = tokenize(title)
    .filter((t) => t.length >= 4)
    .slice(0, 3)
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1));
  const mergedKeywords = Array.from(new Set([...titleTokens, ...picked.keywords])).slice(0, 6);
  const authorText = Array.isArray(authors) ? authors.join(', ') : String(authors || '').trim();
  const suggestedDescription =
    String(description || '').trim().length >= 20
      ? String(description).trim()
      : `Tài liệu lĩnh vực ${picked.category}: "${title}"${
          authorText ? ` (tác giả: ${authorText})` : ''
        }, cung cấp kiến thức nền tảng và ứng dụng thực tiễn phục vụ học tập, tra cứu và nghiên cứu tại thư viện.`;

  return {
    category: picked.category,
    keywords: mergedKeywords,
    description: suggestedDescription,
  };
}

async function aiAutofillBookMetadata(payload = {}) {
  const title = String(payload.title || '').trim();
  const authors = Array.isArray(payload.authors)
    ? payload.authors.join(', ')
    : String(payload.authors || '').trim();
  const description = String(payload.description || '').trim();

  const existingCategories = (await BookTitle.distinct('category')).filter(Boolean);
  const fallback = buildDeterministicBookMetadata({ title, authors, description });

  const schema = {
    type: 'OBJECT',
    properties: {
      category: { type: 'STRING' },
      keywords: { type: 'ARRAY', items: { type: 'STRING' } },
      description: { type: 'STRING' },
    },
    required: ['category', 'keywords', 'description'],
  };

  const result = await generateStructuredJson({
    systemPrompt:
      'Bạn là chuyên viên biên mục thư viện đại học. Hãy gợi ý lĩnh vực (ưu tiên chọn trong danh mục sẵn có nếu phù hợp), 5-6 từ khóa học thuật và mô tả ngắn 2-3 câu bằng tiếng Việt cho đầu sách.',
    userPrompt: `Tên sách: "${title}"\nTác giả: ${authors || 'Chưa rõ'}\nISBN: ${
      payload.isbn || 'Chưa có'
    }\nNXB: ${payload.publisher || 'Chưa rõ'}\nMô tả hiện có: ${
      description || '(chưa có)'
    }\nDanh mục sẵn có trong thư viện: ${existingCategories.join(', ')}`,
    schema,
    fallbackFn: () => fallback,
  });

  return {
    category: String(result?.category || fallback.category).trim(),
    keywords: Array.isArray(result?.keywords) && result.keywords.length > 0
      ? result.keywords.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 8)
      : fallback.keywords,
    description: String(result?.description || fallback.description).trim(),
  };
}

async function getBookRecommendations(user, { limit = 6 } = {}) {
  const safeLimit = Math.min(12, Math.max(1, Number(limit) || 6));

  const [myLoans, myProgress, mySyllabi, allBooks, activeIds] = await Promise.all([
    LoanItem.find({ borrowerId: user._id })
      .populate('bookTitleId', 'title category keywords')
      .sort({ borrowedAt: -1 })
      .limit(20)
      .lean(),
    ReadingProgress.find({ userId: user._id })
      .populate('documentId', 'title category keywords linkedBookTitleId')
      .sort({ lastReadAt: -1 })
      .limit(15)
      .lean(),
    SyllabusAnalysis.find({ userId: user._id })
      .select('courseName matchedRecommendations.bookTitleId weeklyTopics')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
    BookTitle.find({}).lean(),
    LoanItem.distinct('bookTitleId', { borrowerId: user._id, status: { $in: ['BORROWED', 'OVERDUE'] } }),
  ]);

  const activeBorrowedIds = new Set(activeIds.map(String));

  const syllabusBookIds = new Set();
  const syllabusTerms = [];
  for (const syl of mySyllabi) {
    if (syl.courseName) syllabusTerms.push(syl.courseName);
    for (const mb of syl.matchedRecommendations || []) {
      if (mb.bookTitleId) syllabusBookIds.add(String(mb.bookTitleId));
    }
    for (const wt of syl.weeklyTopics || []) {
      if (wt.topicTitle) syllabusTerms.push(wt.topicTitle);
      if (Array.isArray(wt.keywords)) syllabusTerms.push(...wt.keywords);
    }
  }

  const historyCategories = new Set();
  const historyTerms = [];
  for (const loan of myLoans) {
    if (loan.bookTitleId?.category) historyCategories.add(loan.bookTitleId.category);
    if (loan.bookTitleId?.title) historyTerms.push(loan.bookTitleId.title);
    if (Array.isArray(loan.bookTitleId?.keywords)) historyTerms.push(...loan.bookTitleId.keywords);
  }
  for (const prog of myProgress) {
    if (prog.documentId?.category) historyCategories.add(prog.documentId.category);
    if (prog.documentId?.title) historyTerms.push(prog.documentId.title);
    if (Array.isArray(prog.documentId?.keywords)) historyTerms.push(...prog.documentId.keywords);
  }

  const profileParts = [
    ...syllabusTerms.slice(0, 12),
    ...historyTerms.slice(0, 12),
    user.department || '',
  ].filter(Boolean);
  const profileQuery = profileParts.join(' ').trim();

  const candidates = allBooks.filter((b) => !activeBorrowedIds.has(String(b._id)));
  if (candidates.length === 0) {
    return { items: [], basedOn: { department: user.department || '', signals: [] } };
  }

  let ranked;
  if (profileQuery) {
    const queryEmbedding = await embedText(profileQuery, {
      storedDimension: candidates.find(b => b.embedding?.length)?.embedding.length || 0,
    });
    ranked = hybridRankItems({
      queryText: profileQuery,
      queryEmbedding,
      items: candidates,
      getText: (b) => buildBookEmbeddingInput(b),
      getEmbedding: (b) => b.embedding,
      topK: candidates.length,
    });
  } else {
    ranked = candidates
      .sort((a, b) => (b.borrowCount || 0) - (a.borrowCount || 0))
      .slice(0, safeLimit * 2)
      .map((item) => ({ item, score: (item.borrowCount || 0) / 100 }));
  }

  // Apply gentle business boosts (syllabus match, available on shelf, user history category)
  const scored = ranked
    .map((entry) => {
      const book = entry.item;
      const bid = String(book._id);
      let boost = 0;
      let reasonTag = 'Phổ biến tại thư viện';
      if (syllabusBookIds.has(bid)) {
        boost += 0.45;
        reasonTag = 'Khớp đề cương bạn đã phân tích';
      } else if (historyCategories.has(book.category)) {
        boost += 0.25;
        reasonTag = `Cùng chủ đề "${book.category}"`;
      } else if (
        user.department &&
        normalizeText(user.department).includes(normalizeText(book.category || '').split(' ')[0] || '___')
      ) {
        boost += 0.15;
        reasonTag = `Phù hợp ${user.department}`;
      } else if ((entry.score || 0) > 0.02 && profileQuery) {
        reasonTag = book.category ? `Cùng lĩnh vực ${book.category}` : '';
      }
      if (!reasonTag && (book.borrowCount || 0) > 0) {
        reasonTag = 'Được mượn nhiều tại thư viện';
      }
      if (!reasonTag && book.category) {
        reasonTag = `Lĩnh vực ${book.category}`;
      }
      if ((book.availableCopies || 0) > 0) boost += 0.1;
      return {
        book,
        finalScore: (entry.score || 0) + boost,
        reasonTag,
      };
    })
    .sort((a, b) => b.finalScore - a.finalScore)
    .slice(0, safeLimit);

  const enriched = await attachBookMeta(
    scored.map((s) => {
      const clean = { ...s.book };
      delete clean.embedding;
      return clean;
    }),
    user
  );

  const items = enriched.map((b, idx) => ({
    ...b,
    reasonTag: scored[idx].reasonTag,
  }));

  const signals = [];

  return {
    items,
    basedOn: {
      department: user.department || '',
      signals,
    },
  };
}

function detectCsvDelimiter(headerLine = '') {
  let inQuotes = false;
  const counts = { ',': 0, ';': 0, '\t': 0 };
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i];
    if (ch === '"') {
      if (inQuotes && headerLine[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && counts[ch] !== undefined) {
      counts[ch] += 1;
    }
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

function parseCsvLine(line, delimiter = ',') {
  const values = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      values.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  values.push(current.trim());
  return values;
}

function parseBooksCsv(buffer) {
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer || '');
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let explicitDelim = null;
  if (lines.length > 0 && /^sep=.$/i.test(lines[0])) {
    explicitDelim = lines[0].slice(4);
    lines.shift();
  }

  if (lines.length < 2) return [];
  const delimiter = explicitDelim || detectCsvDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).map((h) => h.toLowerCase().trim());
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i], delimiter);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] !== undefined ? cols[idx] : '';
    });
    rows.push(row);
  }
  return rows;
}

async function importBooksFromCsv(buffer) {
  const rows = parseBooksCsv(buffer);
  if (rows.length === 0) {
    throw new AppError('File CSV rỗng hoặc thiếu dòng tiêu đề', 400, 'INVALID_CSV');
  }
  if (rows.length > 500) {
    throw new AppError('Mỗi lần chỉ nhập tối đa 500 đầu sách', 400, 'CSV_TOO_LARGE');
  }

  const result = { total: rows.length, created: 0, skipped: 0, errors: [] };

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];
    const rowNo = idx + 2;
    const title = String(row.title || row['tên sách'] || row['ten sach'] || '').trim();
    if (!title) {
      result.skipped += 1;
      result.errors.push({ row: rowNo, message: 'Thiếu tên sách' });
      continue;
    }
    const isbn = String(row.isbn || '').trim();
    if (isbn) {
      const dup = await BookTitle.findOne({ isbn }).select('_id').lean();
      if (dup) {
        result.skipped += 1;
        result.errors.push({ row: rowNo, message: `ISBN ${isbn} đã tồn tại` });
        continue;
      }
    }
    try {
      const authorRaw =
        row.authors || row.author || row['tác giả'] || row['tac gia'] || '';
      const authors = String(authorRaw)
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const keywordRaw = row.keywords || row['từ khóa'] || row['tu khoa'] || '';
      const keywords = String(keywordRaw)
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        title,
        isbn,
        authors,
        category:
          String(row.category || row['danh mục'] || row['danh muc'] || 'Chưa phân loại').trim() ||
          'Chưa phân loại',
        publisher: String(row.publisher || row['nhà xuất bản'] || row['nha xuat ban'] || '').trim(),
        publishYear:
          Number(
            row.publishyear || row['publish_year'] || row.year || row['năm xuất bản'] || row['nam xuat ban']
          ) || undefined,
        language: String(row.language || 'vi').trim() || 'vi',
        keywords,
        description: String(row.description || row['mô tả'] || row['mo ta'] || '').trim(),
        defaultShelfLocation: {
          floor: Number(row.floor || row['tầng'] || row['tang']) || 1,
          zone: String(row.zone || row['khu'] || 'Khu chung').trim() || 'Khu chung',
          rack: String(row.rack || row['kệ'] || row['ke'] || 'Kệ 01').trim() || 'Kệ 01',
          shelf: String(row.shelf || row['ngăn'] || row['ngan'] || 'Ngăn 1').trim() || 'Ngăn 1',
        },
      };
      const created = await createBook(payload);
      result.created += 1;
      const copiesCount = Number(row.copies || row['số bản'] || row['so ban']) || 0;
      if (copiesCount > 0) {
        const count = Math.min(50, Math.max(1, Math.floor(copiesCount)));
        const condition = String(row.condition || 'NEW').trim().toUpperCase() || 'NEW';
        const borrowType = String(row.borrowType || 'CIRCULATING').trim().toUpperCase() || 'CIRCULATING';
        const price = Math.max(1000, Number(row.price || row['giá'] || row['giá bìa'] || row['gia']) || 0);
        await createBookCopies(created._id, { count, condition, borrowType, price });
      }
    } catch (err) {
      result.skipped += 1;
      result.errors.push({ row: rowNo, message: err.message || 'Dữ liệu không hợp lệ' });
    }
  }

  return result;
}

async function stocktakeInventory({ scannedCodes = [], note = '' } = {}) {
  const copies = await BookCopy.find({})
    .populate('bookTitleId', 'title isbn')
    .lean();
  const allCodes = new Set(copies.map((c) => String(c.copyCode || '').toUpperCase()));
  const scannedSet = new Set();
  const duplicateCodes = new Set();
  const unknownCodes = [];

  for (const raw of scannedCodes) {
    const code = String(raw || '').trim().toUpperCase();
    if (!code) continue;
    if (scannedSet.has(code)) {
      duplicateCodes.add(code);
      continue;
    }
    scannedSet.add(code);
    if (!allCodes.has(code)) unknownCodes.push(code);
  }

  const found = [];
  const missingOnShelf = [];
  const checkedOut = [];
  for (const copy of copies) {
    const code = String(copy.copyCode || '').toUpperCase();
    const snapshot = {
      copyCode: copy.copyCode,
      title: copy.bookTitleId?.title || '',
      status: copy.status,
      condition: copy.condition,
    };
    if (scannedSet.has(code)) {
      found.push(snapshot);
    } else if (copy.status === 'BORROWED' || copy.status === 'RESERVED') {
      checkedOut.push(snapshot);
    } else {
      missingOnShelf.push(snapshot);
    }
  }

  return {
    note,
    scannedCount: scannedSet.size,
    totalCopies: copies.length,
    foundCount: found.length,
    missingCount: missingOnShelf.length,
    checkedOutCount: checkedOut.length,
    unknownCodes,
    duplicateCodes: Array.from(duplicateCodes),
    found,
    missingOnShelf,
    checkedOut,
  };
}

module.exports = {
  listBooks,
  getBookDetail,
  createBook,
  importBooksFromCsv,
  stocktakeInventory,
  updateBook,
  createBookCopies,
  updateBookCopy,
  getBookCopiesQrSheet,
  listCopiesForPicker,
  lookupCopyByCode,
  aiAutofillBookMetadata,
  getBookRecommendations,
  computeMissingFields,
};
