const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  DigitalDocument,
  AiReadingSession,
  SyllabusAnalysis,
  AuditLog,
} = require('../../models');
const { loanStatusFilter, effectiveStatus, daysOverdue } = require('../m1-loans/m1.helpers');
const { AppError } = require('../../shared/utils/apiResponse');
const { getPolicy, formatLocalDate } = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');
const { logAudit, listAuditLogs } = require('../../shared/services/audit.service');
const { generateStructuredJson } = require('../../shared/services/aiProvider.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');
const { buildXlsxBuffer } = require('../../shared/utils/xlsxBuilder');

const ALLOWED_NL_INTENTS = [
  'TOP_BORROWED_BOOKS',
  'RESTOCK_RECOMMENDATIONS',
  'OVERDUE_AND_FINES',
  'DIGITAL_AND_AI_QUALITY',
  'MISSING_METADATA_BOOKS',
];

const GENERIC_TOPIC_NOISE = new Set([
  'sach',
  'dau sach',
  'cuon sach',
  'tai lieu',
  'tai lieu so',
  'thu vien',
  'metadata',
  'isbn',
  'nha xuat ban',
  'nxb',
  'phat',
  'tien phat',
  'qua han',
  'bo sung',
  'mua them',
  'mua bo sung',
  'phong hoc',
  'khong gian',
  'hoc ky nay',
  'thang nay',
  'tuan nay',
  'nam nay',
  'tat ca',
  'all',
]);

function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const ymd = formatLocalDate(d);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${ymd} ${hh}:${mm}`;
}

function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsv(headers, rows) {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

function sanitizeTopicKeyword(raw = '') {
  let text = String(raw || '').replace(/[?!.,;:()[\]"']/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const norm = normalizeText(text);
  if (!norm || norm.length < 2 || GENERIC_TOPIC_NOISE.has(norm)) {
    return '';
  }
  return text.slice(0, 80);
}

function extractTopicKeyword(rawQuery = '') {
  const norm = normalizeText(rawQuery);
  if (!norm) return '';

  const triggerMatch = norm.match(
    /(?:^|\s)(?:ve chu de|chu de|ve mon|mon hoc|mon|chuyen nganh|nganh|linh vuc|ve)\s+(.+)$/
  );
  if (!triggerMatch || !triggerMatch[1]) {
    return '';
  }

  let candidate = triggerMatch[1].trim();
  candidate = candidate.replace(/^(?:cac\s+)?(?:dau\s+sach|cuon\s+sach|sach|tai\s+lieu\s+so|tai\s+lieu)\s+/, '');
  candidate = candidate
    .replace(
      /\s*\b(?:dang duoc muon|duoc muon|dang muon|muon nhieu|nhieu nhat|pho bien nhat|hot nhat|co nhieu|co dang|co bi|co ai|can mua|mua bo sung|bo sung|thieu ban|het sach|het ban|dang qua han|qua han|thieu metadata|thieu thong tin|trong thu vien|hien nay|hien tai|hoc ky nay|thang nay|tuan nay|nam nay|nhu the nao|la gi|va chat luong|va danh gia|va phan hoi|va ty le|va phi phat)\b.*$/,
      ''
    )
    .replace(/\s+(?:khong|nao|nhieu|nhat)$/, '')
    .trim();

  return sanitizeTopicKeyword(candidate);
}

function classifyQueryDeterministically(rawQuery = '') {
  const raw = String(rawQuery || '').trim();
  const norm = normalizeText(raw);
  const topicKeyword = extractTopicKeyword(raw);

  if (
    /\b(thieu metadata|metadata|thieu isbn|thieu nxb|nha xuat ban|thieu tac gia|thieu mo ta|thieu nam xuat ban|thieu thong tin|phan loai|khong co isbn)\b/.test(
      norm
    )
  ) {
    return { intent: 'MISSING_METADATA_BOOKS', topicKeyword };
  }

  if (
    /\b(qua han|phat|tien phat|cong no|con no|no phi|no phat|tien no|chua thu|overdue|fine)\b/.test(norm) ||
    /\bnợ\b/i.test(raw)
  ) {
    return { intent: 'OVERDUE_AND_FINES', topicKeyword: '' };
  }

  if (
    /\b(mua|bo sung|thieu ban|het sach|het ban|du bao|du toan|nhap them|can mua|de xuat mua|restock)\b/.test(
      norm
    )
  ) {
    return { intent: 'RESTOCK_RECOMMENDATIONS', topicKeyword };
  }

  if (
    /\b(tai lieu so|ebook|pdf|hoc lieu so|phan hoi|danh gia ai|chat luong ai|tro ly ai|feedback|hai long|rag|m4)\b/.test(
      norm
    )
  ) {
    return { intent: 'DIGITAL_AND_AI_QUALITY', topicKeyword };
  }

  return { intent: 'TOP_BORROWED_BOOKS', topicKeyword };
}

function matchesTopicKeyword(haystackText = '', topicKeyword = '') {
  const normTopic = normalizeText(topicKeyword);
  if (!normTopic) return true;
  const normHaystack = normalizeText(haystackText);
  if (!normHaystack) return false;
  if (normHaystack.includes(normTopic)) return true;

  const tokens = normTopic.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  return tokens.every((tok) => normHaystack.includes(tok));
}

async function computePurchaseRecommendations({ limit = 12, includeMeta = false } = {}) {
  const candidates = await BookTitle.find({
    $or: [{ availableCopies: 0 }, { availableCopies: { $lte: 1 }, borrowCount: { $gte: 15 } }],
  })
    .select('title isbn category coverUrl authors keywords totalCopies availableCopies borrowCount')
    .lean();

  const openLoans = await LoanItem.aggregate([
    { $match: { bookTitleId: { $in: candidates.map(b => b._id) }, status: { $in: ['BORROWED', 'OVERDUE'] } } },
    { $group: { _id: '$bookTitleId', count: { $sum: 1 } } },
  ]);
  const activeByTitle = new Map(openLoans.map(row => [String(row._id), row.count]));
  const computed = [];
  for (const b of candidates) {
    const totalCopies = Number(b.totalCopies || 0);
    const availableCopies = Number(b.availableCopies || 0);
    const borrowCount = Number(b.borrowCount || 0);
    const targetByUsage = Math.ceil(borrowCount / 10);
    const usageGap = Math.max(0, targetByUsage - totalCopies);

    if (availableCopies > 0 && usageGap <= 0) {
      continue;
    }

    const recommendedExtraCopies =
      availableCopies === 0 ? Math.max(1, usageGap) : usageGap;
    const activeBorrowed = activeByTitle.get(String(b._id)) || 0;
    const formulaBreakdown =
      availableCopies === 0
        ? `Hết bản trên kệ (đang mượn ${activeBorrowed}/${totalCopies}) · ${borrowCount} lượt mượn`
        : `Chỉ còn ${availableCopies}/${totalCopies} bản · Tải mượn cao (${borrowCount} lượt)`;

    const item = {
      _id: b._id,
      title: b.title,
      isbn: b.isbn || '',
      category: b.category || '',
      coverUrl: b.coverUrl || '',
      totalCopies,
      availableCopies,
      borrowCount,
      recommendedExtraCopies,
      formulaBreakdown,
    };

    if (includeMeta) {
      item._authors = Array.isArray(b.authors) ? b.authors : [];
      item._keywords = Array.isArray(b.keywords) ? b.keywords : [];
    }

    computed.push(item);
  }

  computed.sort(
    (a, b) =>
      b.recommendedExtraCopies - a.recommendedExtraCopies ||
      a.availableCopies - b.availableCopies ||
      b.borrowCount - a.borrowCount
  );

  return computed.slice(0, Math.max(1, Number(limit) || 12));
}

async function computeAiQualityStats() {
  const sessions = await AiReadingSession.find({})
    .select('messages.role messages.feedback')
    .lean();

  const totalSessions = sessions.length;
  let totalAssistantMessages = 0;
  let totalRated = 0;
  let upCount = 0;
  let downCount = 0;
  const issueCountMap = {};

  for (const session of sessions) {
    const msgs = Array.isArray(session.messages) ? session.messages : [];
    for (const msg of msgs) {
      if (msg?.role === 'ASSISTANT') {
        totalAssistantMessages += 1;
      }
      const rating = msg?.feedback?.rating;
      if (rating === 'UP') {
        totalRated += 1;
        upCount += 1;
      } else if (rating === 'DOWN') {
        totalRated += 1;
        downCount += 1;
        const issueType = msg?.feedback?.issueType || 'OTHER';
        issueCountMap[issueType] = (issueCountMap[issueType] || 0) + 1;
      }
    }
  }

  const satisfactionRate =
    totalRated > 0 ? Number(((upCount / totalRated) * 100).toFixed(1)) : 0;
  const issueBreakdown = Object.entries(issueCountMap)
    .map(([issueType, count]) => ({ issueType, count }))
    .sort((a, b) => b.count - a.count);

  return {
    totalSessions,
    totalAssistantMessages,
    totalRated,
    upCount,
    downCount,
    satisfactionRate,
    issueBreakdown,
  };
}

async function getAdminPolicies() {
  return getPolicy();
}

async function updateAdminPolicies(payload, actor = null, req = null) {
  const updateFields = { ...payload };
  delete updateFields.key;
  delete updateFields._id;

  const current = await getPolicy();
  if ((updateFields.openingTime ?? current.openingTime) >= (updateFields.closingTime ?? current.closingTime)) {
    throw new AppError('Giờ đóng cửa phải sau giờ mở cửa.', 400, 'INVALID_HOURS');
  }
  const updated = await SystemPolicy.findOneAndUpdate(
    { key: 'DEFAULT_POLICY' },
    { $set: updateFields },
    { new: true, upsert: true, runValidators: true }
  ).lean();

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: 'POLICY_UPDATE',
    targetType: 'SystemPolicy',
    targetId: updated?._id || null,
    metadata: { updatedFields: Object.keys(updateFields) },
    req,
  });

  return updated;
}

async function listAdminUsers({
  search = '',
  role = '',
  status = '',
  violationReason = '',
  page = 1,
  limit = 20,
} = {}) {
  const filter = {};
  if (role && ['READER', 'LIBRARIAN', 'ADMIN'].includes(role)) {
    filter.role = role;
  }
  if (status && ['ACTIVE', 'SUSPENDED'].includes(status)) {
    filter.status = status;
  }
  if (violationReason === 'UNPAID') {
    filter.unpaidFineTotal = { $gt: 0 };
  } else if (['OVERDUE', 'DAMAGED', 'LOST'].includes(violationReason)) {
    const matchedUserIds = await FineLedger.distinct('userId', { reason: violationReason });
    filter._id = { $in: matchedUserIds };
  }
  const cleanSearch = String(search || '').trim();
  if (cleanSearch) {
    const regex = new RegExp(cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ fullName: regex }, { email: regex }, { studentCode: regex }, { department: regex }];
  }

  const safePage = Math.max(Number(page) || 1, 1);
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const skip = (safePage - 1) * safeLimit;

  const [rawItems, total] = await Promise.all([
    User.find(filter)
      .select('-passwordHash -qrSecretSeed')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    User.countDocuments(filter),
  ]);

  const userIds = rawItems.map((u) => u._id);
  const fineStats =
    userIds.length > 0
      ? await FineLedger.find({ userId: { $in: userIds } })
          .select('userId reason status amount')
          .lean()
      : [];

  const summaryByUser = new Map();
  for (const f of fineStats) {
    const k = String(f.userId);
    if (!summaryByUser.has(k)) {
      summaryByUser.set(k, {
        reasons: new Set(),
        unpaidReasons: new Set(),
        countsByReason: { OVERDUE: 0, DAMAGED: 0, LOST: 0 },
        totalFinesCount: 0,
        unpaidFinesCount: 0,
      });
    }
    const s = summaryByUser.get(k);
    if (f.reason) {
      s.reasons.add(f.reason);
      if (s.countsByReason[f.reason] !== undefined) s.countsByReason[f.reason] += 1;
    }
    s.totalFinesCount += 1;
    if (f.status === 'UNPAID') {
      s.unpaidFinesCount += 1;
      if (f.reason) s.unpaidReasons.add(f.reason);
    }
  }

  const items = rawItems.map((u) => {
    const s = summaryByUser.get(String(u._id));
    return {
      ...u,
      violationSummary: s
        ? {
            reasons: Array.from(s.reasons),
            unpaidReasons: Array.from(s.unpaidReasons),
            countsByReason: s.countsByReason,
            totalFinesCount: s.totalFinesCount,
            unpaidFinesCount: s.unpaidFinesCount,
          }
        : {
            reasons: [],
            unpaidReasons: [],
            countsByReason: { OVERDUE: 0, DAMAGED: 0, LOST: 0 },
            totalFinesCount: 0,
            unpaidFinesCount: 0,
          },
    };
  });

  return {
    items,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit) || 1,
    },
  };
}

async function updateAdminUserStatus(userId, { status, reason = '', cardExpiryDate, renewCard = false }, actor, req = null) {
  if (status === 'SUSPENDED' && String(userId) === String(actor._id)) {
    throw new AppError('Không thể tự tạm khóa chính tài khoản quản trị đang đăng nhập', 400, 'CANNOT_SUSPEND_SELF');
  }

  const user = await User.findById(userId).select('-passwordHash -qrSecretSeed');
  if (!user) {
    throw new AppError('Không tìm thấy người dùng', 404, 'USER_NOT_FOUND');
  }

  if (renewCard) {
    if (status !== undefined || cardExpiryDate !== undefined || !user.cardExpiryDate) {
      throw new AppError('Chỉ gia hạn thẻ có thời hạn, không đổi trạng thái tài khoản.', 400, 'INVALID_RENEWAL');
    }
    const next = new Date(Math.max(Date.now(), user.cardExpiryDate.getTime()));
    const month = next.getUTCMonth();
    next.setUTCFullYear(next.getUTCFullYear() + 1);
    if (next.getUTCMonth() !== month) next.setUTCDate(0); // 29 February
    cardExpiryDate = next;
  }
  if (status === 'SUSPENDED' && user.status !== status) user.sessionVersion += 1;
  if (status) user.status = status;
  if (cardExpiryDate !== undefined) {
    user.cardExpiryDate = cardExpiryDate ? new Date(cardExpiryDate) : null;
  }
  await user.save();
  if (cardExpiryDate !== undefined && user.role === 'READER') {
    await require('../m3-digital/digitalLoan.service').syncCardDeadline(user._id, user.cardExpiryDate);
  }

  await notifyUser(user._id, {
    type: 'SYSTEM',
    title:
      cardExpiryDate !== undefined
        ? 'Thẻ bạn đọc đã được cập nhật'
        : status === 'ACTIVE'
          ? 'Tài khoản đã được mở khóa'
          : 'Tài khoản bị tạm khóa',
    message: reason || `Thông tin tài khoản/thẻ bạn đọc của bạn đã được cập nhật.`,
    link: '/profile',
  });

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: 'USER_STATUS_CHANGE',
    targetType: 'User',
    targetId: user._id,
    metadata: { status: status || user.status, reason, cardExpiryDate: user.cardExpiryDate || null },
    req,
  });

  return user.toObject();
}

async function getStaffUserProfile(userId) {
  if (!/^[a-f0-9]{24}$/i.test(String(userId || ''))) {
    throw new AppError('Mã người dùng không hợp lệ', 400, 'INVALID_USER_ID');
  }
  const user = await User.findById(userId).select('-passwordHash -qrSecretSeed').lean();
  if (!user) {
    throw new AppError('Không tìm thấy người dùng', 404, 'USER_NOT_FOUND');
  }

  const [activeLoansRaw, finesRaw] = await Promise.all([
    LoanItem.find({
      borrowerId: user._id,
      $or: [
        { status: { $in: ['BORROWED', 'OVERDUE', 'LOST'] } },
        { conditionIn: { $in: ['DAMAGED', 'LOST'] } },
      ],
    })
      .populate('bookTitleId', 'title authors category coverUrl')
      .populate('bookCopyId', 'copyCode status condition')
      .sort({ updatedAt: -1 })
      .lean(),
    FineLedger.find({ userId: user._id })
      .populate({
        path: 'loanItemId',
        select: 'status conditionIn bookTitleId bookCopyId',
        populate: [
          { path: 'bookTitleId', select: 'title' },
          { path: 'bookCopyId', select: 'copyCode status condition' },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
  ]);

  const now = new Date();
  return {
    user: {
      _id: user._id,
      fullName: user.fullName || '',
      studentCode: user.studentCode || '',
      email: user.email || '',
      role: user.role || 'READER',
      department: user.department || '',
      status: user.status || 'ACTIVE',
      cardExpiryDate: user.cardExpiryDate || null,
      unpaidFineTotal: Number(user.unpaidFineTotal) || 0,
      createdAt: user.createdAt || null,
    },
    activeLoans: activeLoansRaw.map((item) => ({
      _id: item._id,
      title: item.bookTitleId?.title || '—',
      authors: item.bookTitleId?.authors || [],
      category: item.bookTitleId?.category || '',
      coverUrl: item.bookTitleId?.coverUrl || '',
      copyCode: item.bookCopyId?.copyCode || '',
      borrowedAt: item.borrowedAt,
      dueDate: item.dueDate,
      returnedAt: item.returnedAt || null,
      status: effectiveStatus(item, now),
      conditionIn: item.conditionIn || null,
      daysOverdue: daysOverdue(item, now),
    })),
    fines: finesRaw.map((fine) => ({
      _id: fine._id,
      amount: Number(fine.amount) || 0,
      reason: fine.reason || 'OTHER',
      overdueDays: Number(fine.overdueDays) || 0,
      status: fine.status,
      paymentMethod: fine.paymentMethod || null,
      paidAt: fine.paidAt || null,
      createdAt: fine.createdAt,
      title: fine.loanItemId?.bookTitleId?.title || fine.notes || '—',
      copyCode: fine.loanItemId?.bookCopyId?.copyCode || '',
    })),
  };
}

async function getAnalyticsDashboard({ days = 14 } = {}) {
  const rawDays = String(days ?? '').trim().toLowerCase();
  const isAllTime = rawDays === 'all' || rawDays === '0' || Number(days) <= 0 || days === undefined || days === null;
  const safeDays = isAllTime ? 0 : Math.min(Math.max(Number(days) || 14, 7), 3650);
  const now = new Date();
  const rangeStart = new Date(now);
  if (isAllTime) {
    rangeStart.setFullYear(1970, 0, 1);
    rangeStart.setHours(0, 0, 0, 0);
  } else {
    rangeStart.setDate(rangeStart.getDate() - (safeDays - 1));
    rangeStart.setHours(0, 0, 0, 0);
  }

  const [
    totalUsers,
    activeUsers,
    suspendedUsers,
    totalBookTitles,
    totalBookCopies,
    availableCopiesAgg,
    borrowedCopies,
    activeLoans,
    overdueLoans,
    totalDigitalDocs,
    readyDigitalDocs,
    loanTicketsInRange,
    returnedItemsInRange,
    topBorrowedBooks,
    outOfStockBooks,
    fineStatusAgg,
    fineReasonAgg,
    unpaidFineRecords,
    purchaseRecommendations,
    aiQualityStats,
    facultyInventory,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ status: 'ACTIVE' }),
    User.countDocuments({ status: 'SUSPENDED' }),
    BookTitle.countDocuments({}),
    BookCopy.countDocuments({}),
    BookCopy.countDocuments({ status: 'AVAILABLE' }),
    BookCopy.countDocuments({ status: 'BORROWED' }),
    LoanItem.countDocuments({ status: { $in: ['BORROWED', 'OVERDUE'] } }),
    LoanItem.countDocuments(loanStatusFilter('OVERDUE', now)),
    DigitalDocument.countDocuments({}),
    DigitalDocument.countDocuments({ ingestionStatus: 'READY' }),
    LoanTicket.find(isAllTime ? {} : { borrowedAt: { $gte: rangeStart } }).select('borrowedAt totalItems').lean(),
    LoanItem.find(isAllTime ? { status: 'RETURNED' } : { returnedAt: { $gte: rangeStart }, status: 'RETURNED' }).select('returnedAt').lean(),
    BookTitle.find({})
      .sort({ borrowCount: -1, totalCopies: -1 })
      .limit(8)
      .select('title authors category coverUrl borrowCount totalCopies availableCopies defaultShelfLocation')
      .lean(),
    BookTitle.find({ availableCopies: 0 })
      .sort({ borrowCount: -1, totalCopies: -1 })
      .select('title authors category coverUrl borrowCount totalCopies availableCopies isbn')
      .lean(),
    FineLedger.aggregate([
      {
        $group: {
          _id: '$status',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]),
    FineLedger.aggregate([
      {
        $group: {
          _id: '$reason',
          totalAmount: { $sum: '$amount' },
          count: { $sum: 1 },
        },
      },
    ]),
    FineLedger.find({ status: 'UNPAID' })
      .populate('userId', 'fullName studentCode email department status')
      .populate({
        path: 'loanItemId',
        select: 'bookTitleId bookCopyId dueDate returnedAt overdueDays',
        populate: [
          { path: 'bookTitleId', select: 'title' },
          { path: 'bookCopyId', select: 'copyCode' },
        ],
      })
      .sort({ createdAt: -1 })
      .lean(),
    computePurchaseRecommendations({ limit: 50 }),
    computeAiQualityStats(),
    BookTitle.aggregate([
      {
        $group: {
          _id: { $ifNull: ['$faculty', 'Khoa Công nghệ Thông tin'] },
          titleCount: { $sum: 1 },
          totalCopies: { $sum: { $ifNull: ['$totalCopies', 0] } },
          availableCopies: { $sum: { $ifNull: ['$availableCopies', 0] } },
        },
      },
      { $sort: { titleCount: -1, _id: 1 } },
      {
        $project: {
          _id: 0,
          faculty: '$_id',
          titleCount: 1,
          totalCopies: 1,
          availableCopies: 1,
        },
      },
    ]),
  ]);

  // Build loan circulation trend map for every day in range
  let trendStart = new Date(rangeStart);
  let trendDays = safeDays;
  if (isAllTime) {
    let earliest = null;
    for (const t of loanTicketsInRange) {
      const dt = new Date(t.borrowedAt);
      if (!earliest || dt < earliest) earliest = dt;
    }
    for (const r of returnedItemsInRange) {
      const dt = new Date(r.returnedAt);
      if (!earliest || dt < earliest) earliest = dt;
    }
    if (!earliest) {
      earliest = new Date(now.getTime() - 29 * 86400000);
    }
    trendStart = new Date(earliest);
    trendStart.setHours(0, 0, 0, 0);
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    trendDays = Math.max(1, Math.round((today - trendStart) / 86400000) + 1);
  }
  const trendMap = new Map();
  for (let i = 0; i < trendDays; i += 1) {
    const d = new Date(trendStart);
    d.setDate(d.getDate() + i);
    const key = formatLocalDate(d);
    trendMap.set(key, { date: key, borrowed: 0, returned: 0 });
  }
  for (const t of loanTicketsInRange) {
    const key = formatLocalDate(t.borrowedAt);
    if (trendMap.has(key)) {
      trendMap.get(key).borrowed += Number(t.totalItems) || 1;
    }
  }
  for (const item of returnedItemsInRange) {
    const key = formatLocalDate(item.returnedAt);
    if (trendMap.has(key)) {
      trendMap.get(key).returned += 1;
    }
  }
  const loanCirculationTrend = Array.from(trendMap.values());

  // Fine summary
  const fineSummary = {
    unpaidAmount: 0,
    unpaidCount: 0,
    collectedAmount: 0,
    collectedCount: 0,
    waivedAmount: 0,
    waivedCount: 0,
    byReason: fineReasonAgg.map((r) => ({
      reason: r._id,
      totalAmount: r.totalAmount,
      count: r.count,
    })),
    unpaidRecords: [],
    debtors: [],
  };
  const debtorMap = new Map();
  for (const fine of unpaidFineRecords) {
    const user = fine.userId && typeof fine.userId === 'object' ? fine.userId : null;
    const record = {
      _id: fine._id,
      amount: Number(fine.amount) || 0,
      reason: fine.reason || 'OTHER',
      overdueDays: Number(fine.overdueDays) || 0,
      notes: fine.notes || '',
      createdAt: fine.createdAt,
      user: user
        ? {
            _id: user._id,
            fullName: user.fullName || 'Không rõ',
            studentCode: user.studentCode || '',
            email: user.email || '',
            department: user.department || '',
            status: user.status || '',
          }
        : null,
      bookTitle: fine.loanItemId?.bookTitleId?.title || fine.notes || '—',
      copyCode: fine.loanItemId?.bookCopyId?.copyCode || '',
    };
    fineSummary.unpaidRecords.push(record);
    const key = user?._id ? String(user._id) : 'unknown';
    if (!debtorMap.has(key)) {
      debtorMap.set(key, {
        userId: key,
        fullName: record.user?.fullName || 'Không rõ',
        studentCode: record.user?.studentCode || '',
        email: record.user?.email || '',
        department: record.user?.department || '',
        count: 0,
        totalAmount: 0,
        reasonsSet: new Set(),
      });
    }
    const debtor = debtorMap.get(key);
    debtor.count += 1;
    debtor.totalAmount += record.amount;
    if (record.reason) debtor.reasonsSet.add(record.reason);
  }
  fineSummary.debtors = Array.from(debtorMap.values())
    .map(({ reasonsSet, ...rest }) => ({
      ...rest,
      reasons: Array.from(reasonsSet),
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
  for (const row of fineStatusAgg) {
    if (row._id === 'UNPAID') {
      fineSummary.unpaidAmount = row.totalAmount;
      fineSummary.unpaidCount = row.count;
    } else if (row._id === 'PAID') {
      fineSummary.collectedAmount = row.totalAmount;
      fineSummary.collectedCount = row.count;
    } else if (row._id === 'WAIVED') {
      fineSummary.waivedAmount = row.totalAmount;
      fineSummary.waivedCount = row.count;
    }
  }

  const outOfStockTitlesCount = outOfStockBooks.length;

  return {
    kpis: {
      totalUsers,
      activeUsers,
      suspendedUsers,
      totalBookTitles,
      totalBookCopies,
      availableCopies: availableCopiesAgg,
      borrowedCopies,
      activeLoans,
      overdueLoans,
      totalDigitalDocs,
      readyDigitalDocs,
      unpaidFineTotal: fineSummary.unpaidAmount,
      collectedFineTotal: fineSummary.collectedAmount,
      outOfStockTitlesCount,
    },
    loanCirculationTrend,
    topBorrowedBooks,
    outOfStockBooks,
    facultyInventory,
    fineSummary,
    purchaseRecommendations,
    aiQualityStats,
  };
}

async function runNaturalLanguageAnalyticsQuery({ query, user = null, req = null }) {
  const rawQuery = String(query || '').trim();
  const deterministic = classifyQueryDeterministically(rawQuery);
  let resolvedIntent = deterministic.intent;
  let resolvedTopic = deterministic.topicKeyword;

  try {
    const aiClassified = await generateStructuredJson({
      systemPrompt:
        'Bạn là bộ phân loại ý định tra cứu thống kê thư viện SmartLib AI. Chỉ trả về JSON với 2 trường: "intent" (thuộc đúng danh sách cho phép) và "topicKeyword" (từ khóa môn học/chủ đề ngắn gọn hoặc chuỗi rỗng ""). TUYỆT ĐỐI không tạo truy vấn cơ sở dữ liệu.',
      userPrompt: [
        `Câu hỏi tra cứu: "${rawQuery}"`,
        `Danh sách intent cho phép: ${ALLOWED_NL_INTENTS.join(', ')}`,
        'Quy ước:',
        '- TOP_BORROWED_BOOKS: sách được mượn nhiều, xu hướng mượn theo chủ đề/môn học.',
        '- RESTOCK_RECOMMENDATIONS: dự báo mua bổ sung sách, sách hết bản, thiếu đề cương.',
        '- OVERDUE_AND_FINES: sách quá hạn, tiền phạt, công nợ chưa thu.',
        '- DIGITAL_AND_AI_QUALITY: tài liệu số PDF, chất lượng và phản hồi trợ lý AI (M4).',
        '- MISSING_METADATA_BOOKS: đầu sách thiếu metadata (ISBN, nhà xuất bản, năm xuất bản, mô tả, từ khóa).',
        'Trả về JSON: { "intent": "...", "topicKeyword": "..." }',
      ].join('\n'),
      fallbackFn: () => deterministic,
    });

    if (aiClassified && typeof aiClassified === 'object') {
      if (ALLOWED_NL_INTENTS.includes(aiClassified.intent)) {
        resolvedIntent = aiClassified.intent;
      }
      if (typeof aiClassified.topicKeyword === 'string') {
        const cleanedAiTopic = sanitizeTopicKeyword(aiClassified.topicKeyword);
        if (cleanedAiTopic) {
          resolvedTopic = cleanedAiTopic;
        }
      }
    }
  } catch (_err) {
    // Fallback deterministically
  }

  // Only keep topicKeyword for book/restock/digital intents that support topic filtering
  if (!['TOP_BORROWED_BOOKS', 'RESTOCK_RECOMMENDATIONS', 'DIGITAL_AND_AI_QUALITY'].includes(resolvedIntent)) {
    resolvedTopic = '';
  }

  let interpretedQuery = '';
  let answerMarkdown = '';
  let columns = [];
  let rows = [];
  let totalMatched = 0;

  if (resolvedIntent === 'TOP_BORROWED_BOOKS') {
    interpretedQuery = resolvedTopic
      ? `Top đầu sách được mượn nhiều về chủ đề "${resolvedTopic}"`
      : 'Top đầu sách được mượn nhiều nhất toàn thư viện';

    const allBooks = await BookTitle.find({})
      .sort({ borrowCount: -1, totalCopies: -1 })
      .limit(120)
      .select('title isbn authors category keywords borrowCount totalCopies availableCopies')
      .lean();

    const matched = resolvedTopic
      ? allBooks.filter((b) =>
          matchesTopicKeyword(
            [b.title, b.category, ...(b.authors || []), ...(b.keywords || [])].join(' '),
            resolvedTopic
          )
        )
      : allBooks;

    totalMatched = matched.length;
    columns = [
      { key: 'title', label: 'Đầu sách' },
      { key: 'category', label: 'Danh mục' },
      { key: 'borrowCount', label: 'Lượt mượn' },
      { key: 'availableCopies', label: 'Còn lại' },
      { key: 'totalCopies', label: 'Tổng bản' },
    ];
    rows = matched.slice(0, 15).map((b) => ({
      _id: String(b._id),
      title: b.title,
      category: b.category || '-',
      borrowCount: Number(b.borrowCount || 0),
      availableCopies: Number(b.availableCopies || 0),
      totalCopies: Number(b.totalCopies || 0),
    }));

    if (rows.length === 0) {
      answerMarkdown = resolvedTopic
        ? `Hiện chưa có đầu sách nào trong kho khớp với chủ đề **"${resolvedTopic}"**. Bạn có thể thử từ khóa ngắn hơn.`
        : 'Hiện chưa có dữ liệu thống kê lượt mượn sách trong hệ thống.';
    } else {
      const top = rows[0];
      const totalBorrows = rows.reduce((sum, r) => sum + r.borrowCount, 0);
      answerMarkdown = [
        resolvedTopic
          ? `Tìm thấy **${totalMatched} đầu sách** liên quan đến chủ đề **"${resolvedTopic}"** (hiển thị tối đa ${rows.length} đầu sách nổi bật nhất).`
          : `Thống kê **${rows.length} đầu sách** có lượt mượn cao nhất toàn thư viện (tổng **${totalBorrows} lượt mượn** trong nhóm top).`,
        `- Dẫn đầu là **${top.title}** (${top.category}) với **${top.borrowCount} lượt mượn**, hiện còn **${top.availableCopies}/${top.totalCopies}** bản trên kệ.`,
      ].join('\n');
    }
  } else if (resolvedIntent === 'RESTOCK_RECOMMENDATIONS') {
    interpretedQuery = resolvedTopic
      ? `Dự báo mua bổ sung sách về chủ đề "${resolvedTopic}"`
      : 'Dự báo định lượng số lượng bản sách cần mua bổ sung';

    const allRecs = await computePurchaseRecommendations({ limit: 100, includeMeta: true });
    const matched = resolvedTopic
      ? allRecs.filter((item) =>
          matchesTopicKeyword(
            [item.title, item.category, ...(item._authors || []), ...(item._keywords || [])].join(' '),
            resolvedTopic
          )
        )
      : allRecs;

    totalMatched = matched.length;
    columns = [
      { key: 'title', label: 'Đầu sách' },
      { key: 'category', label: 'Danh mục' },
      { key: 'availableCopies', label: 'Còn trên kệ' },
      { key: 'totalCopies', label: 'Tổng bản' },
      { key: 'borrowCount', label: 'Lượt mượn' },
      { key: 'recommendedExtraCopies', label: 'Đề xuất mua thêm' },
      { key: 'formulaBreakdown', label: 'Căn cứ' },
    ];
    rows = matched.slice(0, 15).map((item) => ({
      _id: String(item._id),
      title: item.title,
      category: item.category || '-',
      availableCopies: item.availableCopies,
      totalCopies: item.totalCopies,
      borrowCount: item.borrowCount,
      recommendedExtraCopies: item.recommendedExtraCopies,
      formulaBreakdown: item.formulaBreakdown,
    }));

    if (rows.length === 0) {
      answerMarkdown = resolvedTopic
        ? `Hiện chưa ghi nhận đầu sách nào thuộc chủ đề **"${resolvedTopic}"** rơi vào diện thiếu bản hoặc cần mua bổ sung.`
        : 'Kho sách hiện đang đáp ứng tốt nhu cầu; chưa có đầu sách nào cần mua bổ sung.';
    } else {
      const totalExtra = matched.reduce((sum, r) => sum + r.recommendedExtraCopies, 0);
      const top = rows[0];
      answerMarkdown = [
        `Hệ thống đề xuất mua bổ sung **${totalExtra} bản sao** cho **${totalMatched} đầu sách**${resolvedTopic ? ` thuộc chủ đề **"${resolvedTopic}"**` : ''}.`,
        `- Cần bổ sung nhiều nhất: **${top.title}** — đề xuất nhập thêm **+${top.recommendedExtraCopies} cuốn** (${top.formulaBreakdown}).`,
      ].join('\n');
    }
  } else if (resolvedIntent === 'OVERDUE_AND_FINES') {
    interpretedQuery = 'Thống kê sách đang quá hạn và tình hình phí phạt chưa thu';

    const now = new Date();
    const filter = loanStatusFilter('OVERDUE', now);
    const [overdueTotal, overdueItems, fineStatusAgg, unpaidFines] = await Promise.all([
      LoanItem.countDocuments(filter),
      LoanItem.find(filter)
        .populate('borrowerId', 'fullName studentCode email')
        .populate('bookTitleId', 'title isbn')
        .populate('bookCopyId', 'copyCode')
        .sort({ dueDate: 1 })
        .limit(30)
        .lean(),
      FineLedger.aggregate([
        {
          $group: {
            _id: '$status',
            totalAmount: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
      ]),
      FineLedger.find({ status: 'UNPAID' })
        .populate('userId', 'fullName studentCode email')
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

    let unpaidAmount = 0;
    let unpaidCount = 0;
    let paidAmount = 0;
    let paidCount = 0;
    for (const row of fineStatusAgg) {
      if (row._id === 'UNPAID') {
        unpaidAmount = Number(row.totalAmount || 0);
        unpaidCount = Number(row.count || 0);
      } else if (row._id === 'PAID') {
        paidAmount = Number(row.totalAmount || 0);
        paidCount = Number(row.count || 0);
      }
    }

    if (overdueItems.length > 0) {
      totalMatched = overdueTotal;
      columns = [
        { key: 'studentCode', label: 'Mã SV' },
        { key: 'borrowerName', label: 'Người mượn' },
        { key: 'bookTitle', label: 'Đầu sách' },
        { key: 'copyCode', label: 'Mã bản sao' },
        { key: 'dueDate', label: 'Hạn trả' },
        { key: 'overdueDays', label: 'Ngày quá hạn' },
      ];
      rows = overdueItems.map((item) => {
        const diffDays = daysOverdue(item, now);
        return {
          _id: String(item._id),
          studentCode: item.borrowerId?.studentCode || '-',
          borrowerName: item.borrowerId?.fullName || '-',
          bookTitle: item.bookTitleId?.title || '-',
          copyCode: item.bookCopyId?.copyCode || '-',
          dueDate: item.dueDate ? formatLocalDate(item.dueDate) : '-',
          overdueDays: diffDays,
        };
      });
    } else if (unpaidFines.length > 0) {
      totalMatched = unpaidCount;
      columns = [
        { key: 'studentCode', label: 'Mã SV' },
        { key: 'fullName', label: 'Người mượn' },
        { key: 'reason', label: 'Lý do phạt' },
        { key: 'amount', label: 'Số tiền (VNĐ)' },
        { key: 'status', label: 'Trạng thái' },
        { key: 'createdAt', label: 'Ngày ghi nhận' },
      ];
      rows = unpaidFines.map((f) => ({
        _id: String(f._id),
        studentCode: f.userId?.studentCode || '-',
        fullName: f.userId?.fullName || '-',
        reason: f.reason || '-',
        amount: Number(f.amount || 0),
        status: f.status || 'UNPAID',
        createdAt: formatDateTime(f.createdAt),
      }));
    } else {
      totalMatched = 0;
      columns = [
        { key: 'studentCode', label: 'Mã SV' },
        { key: 'borrowerName', label: 'Người mượn' },
        { key: 'bookTitle', label: 'Đầu sách' },
        { key: 'copyCode', label: 'Mã bản sao' },
        { key: 'dueDate', label: 'Hạn trả' },
      ];
      rows = [];
    }

    answerMarkdown = [
      `Tổng quan công nợ & quá hạn hiện tại:`,
      `- **Sách đang quá hạn**: **${overdueTotal}** bản sao.`,
      ...(overdueTotal > overdueItems.length ? [`Bảng hiển thị ${overdueItems.length} trong ${overdueTotal} bản quá hạn.`] : []),
      `- **Phí phạt chưa thu (UNPAID)**: **${unpaidAmount.toLocaleString('vi-VN')} VNĐ** (${unpaidCount} khoản).`,
      `- **Phí phạt đã thu (PAID)**: **${paidAmount.toLocaleString('vi-VN')} VNĐ** (${paidCount} khoản).`,
    ].join('\n');
  } else if (resolvedIntent === 'DIGITAL_AND_AI_QUALITY') {
    interpretedQuery = resolvedTopic
      ? `Thống kê tài liệu số về "${resolvedTopic}" & Chất lượng Trợ lý AI (M4)`
      : 'Thống kê kho tài liệu số PDF & Chất lượng Trợ lý AI (M4)';

    const [docs, aiStats] = await Promise.all([
      DigitalDocument.find({})
        .sort({ viewCount: -1, createdAt: -1 })
        .limit(100)
        .select('title category docType authors keywords viewCount pageCount ingestionStatus')
        .lean(),
      computeAiQualityStats(),
    ]);

    const matchedDocs = resolvedTopic
      ? docs.filter((d) =>
          matchesTopicKeyword(
            [d.title, d.category, ...(d.authors || []), ...(d.keywords || [])].join(' '),
            resolvedTopic
          )
        )
      : docs;

    totalMatched = matchedDocs.length;
    columns = [
      { key: 'title', label: 'Tài liệu số' },
      { key: 'category', label: 'Danh mục' },
      { key: 'docType', label: 'Loại tài liệu' },
      { key: 'pageCount', label: 'Số trang' },
      { key: 'viewCount', label: 'Lượt xem' },
      { key: 'ingestionStatus', label: 'Chỉ mục AI' },
    ];
    rows = matchedDocs.slice(0, 15).map((d) => ({
      _id: String(d._id),
      title: d.title,
      category: d.category || '-',
      docType: d.docType || 'TEXTBOOK',
      pageCount: Number(d.pageCount || 0),
      viewCount: Number(d.viewCount || 0),
      ingestionStatus: d.ingestionStatus || 'PENDING',
    }));

    const readyCount = matchedDocs.filter((d) => d.ingestionStatus === 'READY').length;
    const topIssue = aiStats.issueBreakdown[0];
    answerMarkdown = [
      resolvedTopic && matchedDocs.length === 0
        ? `Chưa có tài liệu số nào khớp với chủ đề **"${resolvedTopic}"**.`
        : `Kho học liệu số có **${totalMatched} tài liệu**${resolvedTopic ? ` về **"${resolvedTopic}"**` : ''} (**${readyCount}** đã sẵn sàng hỏi đáp AI).`,
      `- **Chất lượng Trợ lý AI (M4)**: **${aiStats.totalSessions}** phiên đọc, **${aiStats.totalAssistantMessages}** câu trả lời AI, tỷ lệ hài lòng **${aiStats.satisfactionRate}%** (👍 ${aiStats.upCount} / 👎 ${aiStats.downCount}).`,
      topIssue ? `- Nhóm góp ý phổ biến nhất: **${topIssue.issueType}** (${topIssue.count} lượt).` : '',
    ]
      .filter(Boolean)
      .join('\n');
  } else {
    // MISSING_METADATA_BOOKS
    interpretedQuery = resolvedTopic
      ? `Kiểm tra đầu sách thiếu metadata về chủ đề "${resolvedTopic}"`
      : 'Danh sách đầu sách đang thiếu trường metadata biên mục';

    const missingBooks = await BookTitle.find({
      $or: [
        { isbn: { $in: [null, ''] } },
        { isbn: { $exists: false } },
        { publisher: { $in: [null, ''] } },
        { publisher: { $exists: false } },
        { publishYear: null },
        { publishYear: { $exists: false } },
        { description: { $in: [null, ''] } },
        { description: { $exists: false } },
        { keywords: { $size: 0 } },
        { authors: { $size: 0 } },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .select('title isbn authors publisher publishYear category keywords description')
      .lean();

    const matched = resolvedTopic
      ? missingBooks.filter((b) =>
          matchesTopicKeyword(
            [b.title, b.category, ...(b.authors || []), ...(b.keywords || [])].join(' '),
            resolvedTopic
          )
        )
      : missingBooks;

    totalMatched = matched.length;
    columns = [
      { key: 'title', label: 'Đầu sách' },
      { key: 'category', label: 'Danh mục' },
      { key: 'isbn', label: 'ISBN' },
      { key: 'publisher', label: 'Nhà xuất bản' },
      { key: 'missingFields', label: 'Trường còn thiếu' },
    ];
    rows = matched.slice(0, 20).map((b) => {
      const missingList = [];
      if (!b.isbn || !String(b.isbn).trim()) missingList.push('ISBN');
      if (!b.publisher || !String(b.publisher).trim()) missingList.push('Nhà xuất bản');
      if (!b.publishYear) missingList.push('Năm xuất bản');
      if (!b.description || !String(b.description).trim()) missingList.push('Mô tả');
      if (!Array.isArray(b.authors) || b.authors.length === 0) missingList.push('Tác giả');
      if (!Array.isArray(b.keywords) || b.keywords.length === 0) missingList.push('Từ khóa');
      return {
        _id: String(b._id),
        title: b.title,
        category: b.category || '-',
        isbn: b.isbn && String(b.isbn).trim() ? b.isbn : '(Thiếu)',
        publisher: b.publisher && String(b.publisher).trim() ? b.publisher : '(Thiếu)',
        missingFields: missingList.join(', '),
      };
    });

    answerMarkdown =
      rows.length === 0
        ? resolvedTopic
          ? `Không có đầu sách nào thuộc chủ đề **"${resolvedTopic}"** đang thiếu trường metadata.`
          : 'Tuyệt vời! Tất cả đầu sách hiện tại đều đã có đầy đủ thông tin metadata cơ bản.'
        : `Phát hiện **${totalMatched} đầu sách**${resolvedTopic ? ` thuộc chủ đề **"${resolvedTopic}"**` : ''} đang thiếu một hoặc nhiều trường metadata biên mục (ISBN, nhà xuất bản, năm xuất bản, mô tả, từ khóa). Thủ thư có thể dùng công cụ AI tự động điền metadata để hoàn thiện nhanh.`;
  }

  await logAudit({
    actorId: user?._id || req?.user?._id || null,
    action: 'ADMIN_NL_QUERY',
    targetType: 'Analytics',
    metadata: { query: rawQuery, intent: resolvedIntent, topicKeyword: resolvedTopic },
    req,
  });

  return {
    intent: resolvedIntent,
    topicKeyword: resolvedTopic,
    interpretedQuery,
    answerMarkdown,
    columns,
    rows,
    totalMatched,
  };
}

const EXPORT_FINE_REASON_VI = {
  OVERDUE: 'Trễ hạn trả sách',
  DAMAGED: 'Làm hư hỏng sách',
  LOST: 'Làm mất sách',
};

const EXPORT_FINE_STATUS_VI = {
  UNPAID: 'Chưa thanh toán',
  PAID: 'Đã thanh toán',
  WAIVED: 'Đã miễn giảm',
};

const EXPORT_PAYMENT_METHOD_VI = {
  CASH: 'Tiền mặt',
  VIETQR_MOCK: 'Chuyển khoản VietQR',
  WAIVED: 'Miễn giảm',
};

const EXPORT_PRIORITY_VI = {
  CRITICAL: 'Khẩn cấp',
  HIGH: 'Cao',
  NORMAL: 'Bình thường',
};

const EXPORT_ROLE_VI = {
  ADMIN: 'Quản trị viên',
  LIBRARIAN: 'Thủ thư',
  READER: 'Bạn đọc',
  LECTURER: 'Giảng viên',
  STUDENT: 'Sinh viên',
};

const EXPORT_AUDIT_ACTION_VI = {
  POLICY_UPDATE: 'Cập nhật chính sách',
  USER_STATUS_CHANGE: 'Cập nhật tài khoản / thẻ',
  BOOK_CREATE: 'Thêm đầu sách mới',
  BOOK_UPDATE: 'Chỉnh sửa đầu sách',
  REVIEW_HIDE: 'Ẩn đánh giá tài liệu',
  REVIEW_UNHIDE: 'Hiển thị lại đánh giá',
  TICKET_STATUS_UPDATE: 'Xử lý yêu cầu hỗ trợ',
  DOC_UPLOAD: 'Tải lên tài liệu số',
  DOC_CREATE: 'Tải lên tài liệu số',
  DOC_UPDATE: 'Cập nhật / phân quyền tài liệu',
  DOC_NEW_VERSION: 'Cập nhật phiên bản PDF',
  DOC_REVOKE: 'Thu hồi quyền tài liệu',
  DOC_UNREVOKE: 'Khôi phục quyền tài liệu',
  DOC_STREAM: 'Đọc trực tuyến tài liệu',
  DOC_VIEW: 'Xem tài liệu số',
  DIGITAL_BORROW: 'Mượn tài liệu số',
  DIGITAL_RENEW: 'Gia hạn mượn số',
  DIGITAL_RETURN: 'Trả sớm tài liệu số',
  LOAN_CHECKOUT: 'Xuất phiếu mượn sách',
  LOAN_RETURN: 'Nhận hoàn trả sách',
  FINE_PAY_CASH: 'Thu phạt tiền mặt',
  FINE_PAY_VIETQR: 'Thu phạt VietQR',
  FINE_REVERT_UNPAID: 'Hoàn tác thu phạt',
  ANALYTICS_NL_QUERY: 'Tra cứu dữ liệu điều hành',
  ADMIN_NL_QUERY: 'Tra cứu dữ liệu điều hành',
};

const EXPORT_TARGET_TYPE_VI = {
  SystemPolicy: 'Chính sách hệ thống',
  User: 'Người dùng',
  BookTitle: 'Đầu sách',
  BookCopy: 'Bản sao sách',
  DigitalDocument: 'Tài liệu số (PDF)',
  LoanTicket: 'Phiếu mượn',
  LoanItem: 'Chi tiết mượn',
  FineLedger: 'Sổ phạt',
  Analytics: 'Báo cáo thống kê',
  Review: 'Đánh giá tài liệu',
  SupportTicket: 'Yêu cầu hỗ trợ',
  ShelfItem: 'Tủ sách cá nhân',
};

const EXPORT_SHEET_NAMES = {
  restock: 'DuToanMuaBoSung',
  fines: 'SoPhatCongNo',
  overdue: 'SachQuaHan',
  audit: 'NhatKyHeThong',
};

async function exportAnalyticsCsv({ type = 'restock', format = 'csv' } = {}) {
  const normalizedType = String(type || 'restock').trim().toLowerCase();
  const normalizedFormat = String(format || 'csv').trim().toLowerCase();
  if (!['restock', 'fines', 'overdue', 'audit'].includes(normalizedType)) {
    throw new AppError(
      'Loại báo cáo cần xuất không hợp lệ',
      400,
      'INVALID_EXPORT_TYPE'
    );
  }

  let headers = [];
  let dataRows = [];

  if (normalizedType === 'restock') {
    const recommendations = await computePurchaseRecommendations({ limit: 100 });
    headers = [
      'Đầu sách',
      'ISBN',
      'Danh mục',
      'Tổng bản',
      'Còn trên kệ',
      'Lượt mượn',
      'Đề xuất mua thêm',
      'Căn cứ',
    ];
    dataRows = recommendations.map((item) => [
      item.title,
      String(item.isbn || ''),
      item.category || '',
      Number(item.totalCopies || 0),
      Number(item.availableCopies || 0),
      Number(item.borrowCount || 0),
      Number(item.recommendedExtraCopies || 0),
      item.formulaBreakdown || '',
    ]);
  } else if (normalizedType === 'fines') {
    const fines = await FineLedger.find({})
      .populate('userId', 'fullName studentCode email')
      .populate({
        path: 'loanItemId',
        select: 'bookTitleId bookCopyId',
        populate: [
          { path: 'bookTitleId', select: 'title' },
          { path: 'bookCopyId', select: 'copyCode' },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    headers = [
      'Mã SV',
      'Họ tên',
      'Email',
      'Đầu sách',
      'Mã bản sao',
      'Lý do',
      'Số ngày trễ',
      'Số tiền (VNĐ)',
      'Trạng thái',
      'Phương thức',
      'Ngày tạo',
    ];
    dataRows = fines.map((f) => [
      String(f.userId?.studentCode || ''),
      f.userId?.fullName || '',
      f.userId?.email || '',
      f.loanItemId?.bookTitleId?.title || '',
      f.loanItemId?.bookCopyId?.copyCode || '',
      EXPORT_FINE_REASON_VI[f.reason] || f.reason || '',
      Number(f.overdueDays || 0),
      Number(f.amount || 0),
      EXPORT_FINE_STATUS_VI[f.status] || f.status || '',
      f.paymentMethod
        ? EXPORT_PAYMENT_METHOD_VI[f.paymentMethod] || f.paymentMethod
        : 'Chưa thu',
      formatDateTime(f.createdAt),
    ]);
  } else if (normalizedType === 'overdue') {
    const now = new Date();
    const overdueItems = await LoanItem.find(loanStatusFilter('OVERDUE', now))
      .populate('borrowerId', 'fullName studentCode email')
      .populate('bookTitleId', 'title isbn')
      .populate('bookCopyId', 'copyCode')
      .sort({ dueDate: 1 })
      .limit(500)
      .lean();
    headers = [
      'Mã SV',
      'Họ tên',
      'Email',
      'Đầu sách',
      'Mã bản sao',
      'Hạn trả',
      'Số ngày quá hạn',
      'Trạng thái',
    ];
    dataRows = overdueItems.map((item) => {
      const due = item.dueDate ? new Date(item.dueDate) : null;
      const daysLate = daysOverdue(item, now);
      return [
        String(item.borrowerId?.studentCode || ''),
        item.borrowerId?.fullName || '',
        item.borrowerId?.email || '',
        item.bookTitleId?.title || '',
        item.bookCopyId?.copyCode || '',
        due ? formatLocalDate(due) : '',
        daysLate,
        'Quá hạn chưa trả',
      ];
    });
  } else if (normalizedType === 'audit') {
    const logs = await listAuditLogs({ limit: 200 });
    headers = [
      'Thời gian',
      'Hành động',
      'Người thực hiện',
      'Vai trò',
      'Đối tượng',
      'Mã đối tượng',
      'IP',
    ];
    dataRows = logs.map((log) => [
      formatDateTime(log.createdAt),
      EXPORT_AUDIT_ACTION_VI[log.action] || 'Hoạt động hệ thống',
      log.actorId?.fullName || log.actorId?.email || 'Hệ thống',
      EXPORT_ROLE_VI[log.actorId?.role] || 'Hệ thống',
      EXPORT_TARGET_TYPE_VI[log.targetType] || 'Hệ thống',
      log.targetId ? String(log.targetId) : '',
      log.ipAddress || '',
    ]);
  }

  const dateTag = formatLocalDate(new Date());
  if (normalizedFormat === 'xlsx') {
    const xlsxBuffer = buildXlsxBuffer({
      sheetName: EXPORT_SHEET_NAMES[normalizedType] || 'BaoCao',
      headers,
      rows: dataRows,
    });
    return {
      xlsxBuffer,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileName: `smartlib-${normalizedType}-${dateTag}.xlsx`,
    };
  }

  const csv = buildCsv(headers, dataRows);
  return {
    csv,
    contentType: 'text/csv; charset=utf-8',
    fileName: `smartlib-${normalizedType}-${dateTag}.csv`,
  };
}

async function getAdminAuditLogs({ action = '', targetType = '', search = '', page = 1, limit = 20 } = {}) {
  const filter = {};
  if (action && String(action).trim()) {
    filter.action = String(action).trim();
  }
  if (targetType && String(targetType).trim()) {
    filter.targetType = String(targetType).trim();
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const cleanSearch = String(search || '').trim().toLowerCase();

  const [allActions, rawItems] = await Promise.all([
    AuditLog.distinct('action'),
    AuditLog.find(filter)
      .populate('actorId', 'fullName email studentCode role')
      .sort({ createdAt: -1 })
      .limit(cleanSearch ? 300 : safeLimit)
      .skip(cleanSearch ? 0 : (safePage - 1) * safeLimit)
      .lean(),
  ]);

  let items = rawItems;
  let total = 0;

  if (cleanSearch) {
    items = rawItems.filter((log) => {
      const actorName = (log.actorId?.fullName || '').toLowerCase();
      const actorEmail = (log.actorId?.email || '').toLowerCase();
      const act = (log.action || '').toLowerCase();
      const tgt = (log.targetType || '').toLowerCase();
      const ip = (log.ipAddress || '').toLowerCase();
      const meta = JSON.stringify(log.metadata || {}).toLowerCase();
      return (
        actorName.includes(cleanSearch) ||
        actorEmail.includes(cleanSearch) ||
        act.includes(cleanSearch) ||
        tgt.includes(cleanSearch) ||
        ip.includes(cleanSearch) ||
        meta.includes(cleanSearch)
      );
    });
    total = items.length;
    items = items.slice((safePage - 1) * safeLimit, safePage * safeLimit);
  } else {
    total = await AuditLog.countDocuments(filter);
  }

  return {
    items,
    availableActions: allActions.filter(Boolean).sort(),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

// Keep AuditLog referenced for model schema registration / direct diagnostics if needed
void AuditLog;

module.exports = {
  getAdminPolicies,
  updateAdminPolicies,
  listAdminUsers,
  updateAdminUserStatus,
  getStaffUserProfile,
  getAnalyticsDashboard,
  runNaturalLanguageAnalyticsQuery,
  exportAnalyticsCsv,
  getAdminAuditLogs,
};
