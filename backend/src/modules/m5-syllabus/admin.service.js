const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  BookReservation,
  LoanTicket,
  LoanItem,
  FineLedger,
  StudySpace,
  ShiftTemplate,
  SpaceBooking,
  DigitalDocument,
  AiReadingSession,
  SyllabusAnalysis,
  AuditLog,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getPolicy, formatLocalDate } = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');
const { logAudit, listAuditLogs } = require('../../shared/services/audit.service');
const { generateStructuredJson } = require('../../shared/services/aiProvider.service');
const { normalizeText } = require('../../shared/services/vectorSearch.service');

const ALLOWED_NL_INTENTS = [
  'TOP_BORROWED_BOOKS',
  'RESTOCK_RECOMMENDATIONS',
  'OVERDUE_AND_FINES',
  'SPACE_UTILIZATION',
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
    /\b(phong|ghe|cho ngoi|no show|khong gian|dat cho|dat phong|su dung phong|study space)\b/.test(norm)
  ) {
    return { intent: 'SPACE_UTILIZATION', topicKeyword: '' };
  }

  if (
    /\b(qua han|phat|tien phat|cong no|con no|no phi|no phat|tien no|chua thu|overdue|fine)\b/.test(norm) ||
    /\bnợ\b/i.test(raw)
  ) {
    return { intent: 'OVERDUE_AND_FINES', topicKeyword: '' };
  }

  if (
    /\b(mua|bo sung|thieu ban|het sach|het ban|du bao|du toan|waitlist|hang cho|nhap them|can mua|de xuat mua|restock)\b/.test(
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
  const waitlistAgg = await BookReservation.aggregate([
    { $match: { status: 'WAITLISTED' } },
    {
      $group: {
        _id: '$bookTitleId',
        activeWaitlistCount: { $sum: 1 },
      },
    },
  ]);

  const waitlistMap = new Map();
  const waitlistedBookIds = [];
  for (const row of waitlistAgg) {
    if (row._id) {
      waitlistMap.set(String(row._id), Number(row.activeWaitlistCount) || 0);
      waitlistedBookIds.push(row._id);
    }
  }

  const candidates = await BookTitle.find({
    $or: [
      { demandMissCount: { $gt: 0 } },
      { availableCopies: 0 },
      { _id: { $in: waitlistedBookIds } },
    ],
  })
    .select('title isbn category authors keywords totalCopies availableCopies borrowCount demandMissCount')
    .lean();

  const computed = candidates.map((b) => {
    const miss = Number(b.demandMissCount || 0);
    const wait = Number(waitlistMap.get(String(b._id)) || 0);
    const totalCopies = Number(b.totalCopies || 0);
    const availableCopies = Number(b.availableCopies || 0);
    const borrowCount = Number(b.borrowCount || 0);
    const usageGap = Math.max(0, Math.ceil(borrowCount / 15) - totalCopies);
    const recommendedExtraCopies = Math.max(1, Math.ceil(0.5 * miss + wait + usageGap));
    const priority =
      availableCopies === 0 && (miss >= 2 || wait >= 1)
        ? 'CRITICAL'
        : miss >= 1 || wait >= 1
          ? 'HIGH'
          : 'NORMAL';
    const formulaBreakdown = `0.5×Miss(${miss}) + Waitlist(${wait}) + Cao tải(${usageGap})`;

    const item = {
      _id: b._id,
      title: b.title,
      isbn: b.isbn || '',
      category: b.category || '',
      totalCopies,
      availableCopies,
      borrowCount,
      demandMissCount: miss,
      activeWaitlistCount: wait,
      recommendedExtraCopies,
      priority,
      formulaBreakdown,
    };

    if (includeMeta) {
      item._authors = Array.isArray(b.authors) ? b.authors : [];
      item._keywords = Array.isArray(b.keywords) ? b.keywords : [];
    }

    return item;
  });

  computed.sort(
    (a, b) =>
      b.recommendedExtraCopies - a.recommendedExtraCopies ||
      b.demandMissCount - a.demandMissCount ||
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
    totalRated > 0 ? Number(((upCount / totalRated) * 100).toFixed(1)) : 100;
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

async function listAdminUsers({ search = '', role = '', status = '', page = 1, limit = 20 } = {}) {
  const filter = {};
  if (role && ['STUDENT', 'LECTURER', 'LIBRARIAN', 'ADMIN'].includes(role)) {
    filter.role = role;
  }
  if (status && ['ACTIVE', 'SUSPENDED'].includes(status)) {
    filter.status = status;
  }
  const cleanSearch = String(search || '').trim();
  if (cleanSearch) {
    const regex = new RegExp(cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ fullName: regex }, { email: regex }, { studentCode: regex }];
  }

  const safePage = Math.max(Number(page) || 1, 1);
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const skip = (safePage - 1) * safeLimit;

  const [items, total] = await Promise.all([
    User.find(filter)
      .select('-passwordHash -qrSecretSeed')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    User.countDocuments(filter),
  ]);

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

async function updateAdminUserStatus(userId, { status, reason = '' }, actor, req = null) {
  if (String(userId) === String(actor._id) && status === 'SUSPENDED') {
    throw new AppError('Không thể tự tạm khóa chính tài khoản quản trị đang đăng nhập', 400, 'CANNOT_SUSPEND_SELF');
  }

  const user = await User.findById(userId).select('-passwordHash -qrSecretSeed');
  if (!user) {
    throw new AppError('Không tìm thấy người dùng', 404, 'USER_NOT_FOUND');
  }

  user.status = status;
  await user.save();

  await notifyUser(user._id, {
    type: 'SYSTEM',
    title: status === 'ACTIVE' ? 'Tài khoản đã được mở khóa' : 'Tài khoản bị tạm khóa',
    message: reason || `Trạng thái tài khoản của bạn đã chuyển sang ${status}.`,
    link: '/profile',
  });

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: 'USER_STATUS_CHANGE',
    targetType: 'User',
    targetId: user._id,
    metadata: { status, reason },
    req,
  });

  return user.toObject();
}

async function updateAdminUserReputation(
  userId,
  { delta, reputationScore, reason, clearBan },
  actor,
  req = null
) {
  const user = await User.findById(userId).select('-passwordHash -qrSecretSeed');
  if (!user) {
    throw new AppError('Không tìm thấy người dùng', 404, 'USER_NOT_FOUND');
  }

  const prevScore = Number(user.reputationScore ?? 100);
  let nextScore;
  let actualDelta;

  if (delta !== undefined) {
    nextScore = Math.max(0, Math.min(100, prevScore + Number(delta)));
    actualDelta = nextScore - prevScore;
  } else {
    nextScore = Math.max(0, Math.min(100, Number(reputationScore)));
    actualDelta = nextScore - prevScore;
  }

  const policy = await getPolicy();
  const minRep = Number(policy?.minReputationToBook ?? 70);
  const banDays = Number(policy?.bookingBanDays ?? 7);

  user.reputationScore = nextScore;
  user.reputationHistory.push({
    delta: actualDelta,
    reason,
    createdAt: new Date(),
    actorId: actor._id,
  });

  if (clearBan || nextScore >= minRep) {
    user.bookingBanUntil = null;
  } else if (nextScore < minRep) {
    user.bookingBanUntil = new Date(Date.now() + banDays * 24 * 60 * 60 * 1000);
  }

  await user.save();

  await notifyUser(user._id, {
    type: 'REPUTATION_ALERT',
    title: `Điều chỉnh điểm uy tín (${actualDelta >= 0 ? `+${actualDelta}` : actualDelta})`,
    message: `${reason}. Điểm hiện tại: ${nextScore}/100.`,
    link: '/profile',
  });

  await logAudit({
    actorId: actor?._id || req?.user?._id || null,
    action: 'USER_REPUTATION_ADJUST',
    targetType: 'User',
    targetId: user._id,
    metadata: { prevScore, nextScore, actualDelta, reason },
    req,
  });

  return user.toObject();
}

async function getAnalyticsDashboard({ days = 14 } = {}) {
  const safeDays = Math.min(Math.max(Number(days) || 14, 7), 60);
  const now = new Date();
  const rangeStart = new Date(now);
  rangeStart.setDate(rangeStart.getDate() - (safeDays - 1));
  rangeStart.setHours(0, 0, 0, 0);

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
    totalStudySpaces,
    totalSyllabusAnalyses,
    loanTicketsInRange,
    returnedItemsInRange,
    topBorrowedBooks,
    outOfStockDemandBooks,
    unmatchedTopicsAgg,
    spaceFloorAgg,
    spaceShiftAgg,
    fineStatusAgg,
    fineReasonAgg,
    purchaseRecommendations,
    aiQualityStats,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ status: 'ACTIVE' }),
    User.countDocuments({ status: 'SUSPENDED' }),
    BookTitle.countDocuments({}),
    BookCopy.countDocuments({}),
    BookCopy.countDocuments({ status: 'AVAILABLE' }),
    BookCopy.countDocuments({ status: 'BORROWED' }),
    LoanItem.countDocuments({ status: { $in: ['BORROWED', 'OVERDUE'] } }),
    LoanItem.countDocuments({ status: 'OVERDUE' }),
    DigitalDocument.countDocuments({}),
    DigitalDocument.countDocuments({ ingestionStatus: 'READY' }),
    StudySpace.countDocuments({}),
    SyllabusAnalysis.countDocuments({}),
    LoanTicket.find({ borrowedAt: { $gte: rangeStart } }).select('borrowedAt totalItems').lean(),
    LoanItem.find({ returnedAt: { $gte: rangeStart }, status: 'RETURNED' }).select('returnedAt').lean(),
    BookTitle.find({})
      .sort({ borrowCount: -1, totalCopies: -1 })
      .limit(8)
      .select('title authors category borrowCount totalCopies availableCopies defaultShelfLocation')
      .lean(),
    BookTitle.find({ $or: [{ demandMissCount: { $gt: 0 } }, { availableCopies: 0 }] })
      .sort({ demandMissCount: -1, borrowCount: -1 })
      .limit(10)
      .select('title authors category demandMissCount borrowCount totalCopies availableCopies isbn')
      .lean(),
    SyllabusAnalysis.aggregate([
      { $unwind: '$unmatchedTopics' },
      {
        $group: {
          _id: '$unmatchedTopics.topicTitle',
          missCount: { $sum: 1 },
          suggestedPurchaseTitle: { $first: '$unmatchedTopics.suggestedPurchaseTitle' },
          latestCourse: { $last: '$courseName' },
          lastRequestedAt: { $max: '$createdAt' },
        },
      },
      { $sort: { missCount: -1, lastRequestedAt: -1 } },
      { $limit: 10 },
      {
        $project: {
          _id: 0,
          topicTitle: '$_id',
          missCount: 1,
          suggestedPurchaseTitle: 1,
          latestCourse: 1,
          lastRequestedAt: 1,
        },
      },
    ]),
    SpaceBooking.aggregate([
      {
        $lookup: {
          from: 'studyspaces',
          localField: 'spaceId',
          foreignField: '_id',
          as: 'space',
        },
      },
      { $unwind: { path: '$space', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$space.floor',
          totalBookings: { $sum: 1 },
          activeOrCompleted: {
            $sum: {
              $cond: [{ $in: ['$status', ['CONFIRMED', 'CHECKED_IN', 'COMPLETED']] }, 1, 0],
            },
          },
          checkedInOrCompleted: {
            $sum: {
              $cond: [{ $in: ['$status', ['CHECKED_IN', 'COMPLETED']] }, 1, 0],
            },
          },
          noShowCount: {
            $sum: { $cond: [{ $eq: ['$status', 'NO_SHOW'] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    SpaceBooking.aggregate([
      {
        $lookup: {
          from: 'shifttemplates',
          localField: 'shiftId',
          foreignField: '_id',
          as: 'shift',
        },
      },
      { $unwind: { path: '$shift', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$shiftId',
          shiftCode: { $first: '$shift.shiftCode' },
          name: { $first: '$shift.name' },
          startTime: { $first: '$shift.startTime' },
          endTime: { $first: '$shift.endTime' },
          order: { $first: '$shift.order' },
          totalBookings: { $sum: 1 },
          checkedInOrCompleted: {
            $sum: {
              $cond: [{ $in: ['$status', ['CHECKED_IN', 'COMPLETED']] }, 1, 0],
            },
          },
          noShowCount: {
            $sum: { $cond: [{ $eq: ['$status', 'NO_SHOW'] }, 1, 0] },
          },
        },
      },
      { $sort: { order: 1 } },
    ]),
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
    computePurchaseRecommendations({ limit: 12 }),
    computeAiQualityStats(),
  ]);

  // Build loan circulation trend map for every day in range
  const trendMap = new Map();
  for (let i = 0; i < safeDays; i += 1) {
    const d = new Date(rangeStart);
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
  };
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

  // Space breakdown
  let totalBookings = 0;
  let totalNoShows = 0;
  const byFloor = spaceFloorAgg
    .filter((f) => f._id !== null && f._id !== undefined)
    .map((f) => {
      totalBookings += f.totalBookings;
      totalNoShows += f.noShowCount;
      return {
        floor: f._id,
        totalBookings: f.totalBookings,
        checkedInOrCompleted: f.checkedInOrCompleted,
        noShowCount: f.noShowCount,
        utilizationRate: f.totalBookings > 0 ? Number(((f.checkedInOrCompleted / f.totalBookings) * 100).toFixed(1)) : 0,
        noShowRate: f.totalBookings > 0 ? Number(((f.noShowCount / f.totalBookings) * 100).toFixed(1)) : 0,
      };
    });

  const byShift = spaceShiftAgg
    .filter((s) => s._id)
    .map((s) => ({
      shiftId: s._id,
      shiftCode: s.shiftCode || 'SHIFT',
      name: s.name || 'Ca học',
      startTime: s.startTime || '',
      endTime: s.endTime || '',
      totalBookings: s.totalBookings,
      checkedInOrCompleted: s.checkedInOrCompleted,
      noShowCount: s.noShowCount,
      utilizationRate: s.totalBookings > 0 ? Number(((s.checkedInOrCompleted / s.totalBookings) * 100).toFixed(1)) : 0,
      noShowRate: s.totalBookings > 0 ? Number(((s.noShowCount / s.totalBookings) * 100).toFixed(1)) : 0,
    }));

  const overallNoShowRate = totalBookings > 0 ? Number(((totalNoShows / totalBookings) * 100).toFixed(1)) : 0;
  const totalDemandMisses = outOfStockDemandBooks.reduce((acc, b) => acc + (b.demandMissCount || 0), 0);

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
      totalStudySpaces,
      totalBookings,
      overallNoShowRate,
      unpaidFineTotal: fineSummary.unpaidAmount,
      collectedFineTotal: fineSummary.collectedAmount,
      totalSyllabusAnalyses,
      totalDemandMisses,
    },
    loanCirculationTrend,
    topBorrowedBooks,
    syllabusDemandGaps: {
      outOfStockDemandBooks,
      topUnmatchedTopics: unmatchedTopicsAgg,
    },
    spaceStats: {
      totalBookings,
      totalNoShows,
      overallNoShowRate,
      byFloor,
      byShift,
    },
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
        '- RESTOCK_RECOMMENDATIONS: dự báo mua bổ sung sách, sách hết bản, thiếu đề cương, hàng chờ waitlist.',
        '- OVERDUE_AND_FINES: sách quá hạn, tiền phạt, công nợ chưa thu.',
        '- SPACE_UTILIZATION: hiệu suất sử dụng phòng học, ghế ngồi, tỷ lệ no-show.',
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
      .select('title isbn authors category keywords borrowCount totalCopies availableCopies demandMissCount')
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
      { key: 'demandMissCount', label: 'Thiếu đề cương' },
    ];
    rows = matched.slice(0, 15).map((b) => ({
      _id: String(b._id),
      title: b.title,
      category: b.category || '-',
      borrowCount: Number(b.borrowCount || 0),
      availableCopies: Number(b.availableCopies || 0),
      totalCopies: Number(b.totalCopies || 0),
      demandMissCount: Number(b.demandMissCount || 0),
    }));

    if (rows.length === 0) {
      answerMarkdown = resolvedTopic
        ? `Hiện chưa có đầu sách nào trong kho khớp với chủ đề **"${resolvedTopic}"**. Bạn có thể thử từ khóa ngắn hơn hoặc kiểm tra báo cáo thiếu hụt đề cương.`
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
      { key: 'availableCopies', label: 'Còn lại' },
      { key: 'demandMissCount', label: 'Thiếu đề cương' },
      { key: 'activeWaitlistCount', label: 'Đang chờ' },
      { key: 'recommendedExtraCopies', label: 'Đề xuất mua thêm' },
      { key: 'priority', label: 'Mức ưu tiên' },
      { key: 'formulaBreakdown', label: 'Công thức dự toán' },
    ];
    rows = matched.slice(0, 15).map((item) => ({
      _id: String(item._id),
      title: item.title,
      category: item.category || '-',
      availableCopies: item.availableCopies,
      demandMissCount: item.demandMissCount,
      activeWaitlistCount: item.activeWaitlistCount,
      recommendedExtraCopies: item.recommendedExtraCopies,
      priority: item.priority,
      formulaBreakdown: item.formulaBreakdown,
    }));

    if (rows.length === 0) {
      answerMarkdown = resolvedTopic
        ? `Hiện chưa ghi nhận đầu sách nào thuộc chủ đề **"${resolvedTopic}"** rơi vào diện thiếu bản hoặc cần mua bổ sung.`
        : 'Kho sách hiện đang đáp ứng tốt nhu cầu; chưa có đầu sách nào cần mua bổ sung khẩn cấp.';
    } else {
      const totalExtra = matched.reduce((sum, r) => sum + r.recommendedExtraCopies, 0);
      const criticalCount = matched.filter((r) => r.priority === 'CRITICAL').length;
      const top = rows[0];
      answerMarkdown = [
        `Hệ thống đề xuất mua bổ sung **${totalExtra} bản sao** cho **${totalMatched} đầu sách**${resolvedTopic ? ` thuộc chủ đề **"${resolvedTopic}"**` : ''} (trong đó có **${criticalCount}** đầu sách mức **CRITICAL**).`,
        `- Ưu tiên cao nhất: **${top.title}** — đề xuất nhập thêm **+${top.recommendedExtraCopies} cuốn** (${top.formulaBreakdown}).`,
      ].join('\n');
    }
  } else if (resolvedIntent === 'OVERDUE_AND_FINES') {
    interpretedQuery = 'Thống kê sách đang quá hạn và tình hình phí phạt chưa thu';

    const [overdueItems, fineStatusAgg, unpaidFines] = await Promise.all([
      LoanItem.find({ status: 'OVERDUE' })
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

    const nowMs = Date.now();
    if (overdueItems.length > 0) {
      totalMatched = overdueItems.length;
      columns = [
        { key: 'studentCode', label: 'Mã SV' },
        { key: 'borrowerName', label: 'Người mượn' },
        { key: 'bookTitle', label: 'Đầu sách' },
        { key: 'copyCode', label: 'Mã bản sao' },
        { key: 'dueDate', label: 'Hạn trả' },
        { key: 'overdueDays', label: 'Ngày quá hạn' },
      ];
      rows = overdueItems.map((item) => {
        const diffDays = item.dueDate
          ? Math.max(1, Math.floor((nowMs - new Date(item.dueDate).getTime()) / (24 * 60 * 60 * 1000)))
          : 0;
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
      totalMatched = unpaidFines.length;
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
      `- **Sách đang quá hạn**: **${overdueItems.length}** bản sao.`,
      `- **Phí phạt chưa thu (UNPAID)**: **${unpaidAmount.toLocaleString('vi-VN')} VNĐ** (${unpaidCount} khoản).`,
      `- **Phí phạt đã thu (PAID)**: **${paidAmount.toLocaleString('vi-VN')} VNĐ** (${paidCount} khoản).`,
    ].join('\n');
  } else if (resolvedIntent === 'SPACE_UTILIZATION') {
    interpretedQuery = 'Thống kê hiệu suất sử dụng không gian học tập và tỷ lệ No-Show';

    const floorAgg = await SpaceBooking.aggregate([
      {
        $lookup: {
          from: 'studyspaces',
          localField: 'spaceId',
          foreignField: '_id',
          as: 'space',
        },
      },
      { $unwind: { path: '$space', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$space.floor',
          totalBookings: { $sum: 1 },
          checkedInOrCompleted: {
            $sum: {
              $cond: [{ $in: ['$status', ['CHECKED_IN', 'COMPLETED']] }, 1, 0],
            },
          },
          noShowCount: {
            $sum: { $cond: [{ $eq: ['$status', 'NO_SHOW'] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const validFloors = floorAgg.filter((f) => f._id !== null && f._id !== undefined);
    let totalBookings = 0;
    let totalCheckedIn = 0;
    let totalNoShows = 0;

    columns = [
      { key: 'floor', label: 'Khu vực / Tầng' },
      { key: 'totalBookings', label: 'Tổng lượt đặt' },
      { key: 'checkedInOrCompleted', label: 'Đã check-in' },
      { key: 'noShowCount', label: 'No-Show' },
      { key: 'utilizationRate', label: 'Tỷ lệ sử dụng (%)' },
      { key: 'noShowRate', label: 'Tỷ lệ No-Show (%)' },
    ];

    rows = validFloors.map((f) => {
      totalBookings += f.totalBookings;
      totalCheckedIn += f.checkedInOrCompleted;
      totalNoShows += f.noShowCount;
      return {
        _id: `floor-${f._id}`,
        floor: `Tầng ${f._id}`,
        totalBookings: f.totalBookings,
        checkedInOrCompleted: f.checkedInOrCompleted,
        noShowCount: f.noShowCount,
        utilizationRate:
          f.totalBookings > 0 ? Number(((f.checkedInOrCompleted / f.totalBookings) * 100).toFixed(1)) : 0,
        noShowRate:
          f.totalBookings > 0 ? Number(((f.noShowCount / f.totalBookings) * 100).toFixed(1)) : 0,
      };
    });

    totalMatched = rows.length;
    const overallUtil = totalBookings > 0 ? Number(((totalCheckedIn / totalBookings) * 100).toFixed(1)) : 0;
    const overallNoShow = totalBookings > 0 ? Number(((totalNoShows / totalBookings) * 100).toFixed(1)) : 0;

    answerMarkdown =
      totalBookings === 0
        ? 'Hiện chưa có lượt đặt chỗ không gian học tập nào trong hệ thống.'
        : [
            `Hệ thống ghi nhận **${totalBookings} lượt đặt chỗ** trên **${rows.length} tầng**:`,
            `- Tỷ lệ check-in / hoàn thành thực tế: **${overallUtil}%** (${totalCheckedIn} lượt).`,
            `- Tỷ lệ vắng mặt (No-Show): **${overallNoShow}%** (${totalNoShows} lượt).`,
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

async function exportAnalyticsCsv({ type = 'restock' } = {}) {
  const normalizedType = String(type || 'restock').trim().toLowerCase();
  if (!['restock', 'fines', 'overdue', 'audit'].includes(normalizedType)) {
    throw new AppError(
      'Loại báo cáo CSV không hợp lệ (chấp nhận: restock, fines, overdue, audit)',
      400,
      'INVALID_EXPORT_TYPE'
    );
  }

  let csv = '';

  if (normalizedType === 'restock') {
    const recommendations = await computePurchaseRecommendations({ limit: 100 });
    const headers = [
      'Đầu sách',
      'ISBN',
      'Danh mục',
      'Tổng bản',
      'Còn lại',
      'Lượt mượn',
      'Thiếu đề cương',
      'Đang chờ',
      'Đề xuất mua thêm',
      'Mức ưu tiên',
      'Công thức',
    ];
    const dataRows = recommendations.map((item) => [
      item.title,
      item.isbn || '',
      item.category || '',
      item.totalCopies,
      item.availableCopies,
      item.borrowCount,
      item.demandMissCount,
      item.activeWaitlistCount,
      item.recommendedExtraCopies,
      item.priority,
      item.formulaBreakdown,
    ]);
    csv = buildCsv(headers, dataRows);
  } else if (normalizedType === 'fines') {
    const fines = await FineLedger.find({})
      .populate('userId', 'fullName studentCode email')
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    const headers = [
      'Mã SV',
      'Họ tên',
      'Email',
      'Lý do',
      'Số tiền (VNĐ)',
      'Trạng thái',
      'Phương thức',
      'Ngày tạo',
    ];
    const dataRows = fines.map((f) => [
      f.userId?.studentCode || '',
      f.userId?.fullName || '',
      f.userId?.email || '',
      f.reason || '',
      Number(f.amount || 0),
      f.status || '',
      f.paymentMethod || '',
      formatDateTime(f.createdAt),
    ]);
    csv = buildCsv(headers, dataRows);
  } else if (normalizedType === 'overdue') {
    const overdueItems = await LoanItem.find({ status: 'OVERDUE' })
      .populate('borrowerId', 'fullName studentCode email')
      .populate('bookTitleId', 'title isbn')
      .populate('bookCopyId', 'copyCode')
      .sort({ dueDate: 1 })
      .limit(500)
      .lean();
    const headers = ['Mã SV', 'Họ tên', 'Đầu sách', 'Mã bản sao', 'Hạn trả', 'Trạng thái'];
    const dataRows = overdueItems.map((item) => [
      item.borrowerId?.studentCode || '',
      item.borrowerId?.fullName || '',
      item.bookTitleId?.title || '',
      item.bookCopyId?.copyCode || '',
      item.dueDate ? formatLocalDate(item.dueDate) : '',
      item.status || 'OVERDUE',
    ]);
    csv = buildCsv(headers, dataRows);
  } else if (normalizedType === 'audit') {
    const logs = await listAuditLogs({ limit: 200 });
    const headers = ['Thời gian', 'Hành động', 'Người thực hiện', 'Vai trò', 'Đối tượng', 'Mã đối tượng', 'IP'];
    const dataRows = logs.map((log) => [
      formatDateTime(log.createdAt),
      log.action || '',
      log.actorId?.fullName || log.actorId?.email || 'Hệ thống',
      log.actorId?.role || '',
      log.targetType || '',
      log.targetId ? String(log.targetId) : '',
      log.ipAddress || '',
    ]);
    csv = buildCsv(headers, dataRows);
  }

  return {
    csv,
    fileName: `smartlib-${normalizedType}-${formatLocalDate(new Date())}.csv`,
  };
}

// Keep AuditLog referenced for model schema registration / direct diagnostics if needed
void AuditLog;

module.exports = {
  getAdminPolicies,
  updateAdminPolicies,
  listAdminUsers,
  updateAdminUserStatus,
  updateAdminUserReputation,
  getAnalyticsDashboard,
  runNaturalLanguageAnalyticsQuery,
  exportAnalyticsCsv,
};
