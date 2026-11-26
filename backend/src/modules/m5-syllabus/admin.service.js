const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  StudySpace,
  ShiftTemplate,
  SpaceBooking,
  DigitalDocument,
  SyllabusAnalysis,
} = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getPolicy, formatLocalDate } = require('../../shared/utils/datePolicy');
const { notifyUser } = require('../../shared/services/notification.service');

async function getAdminPolicies() {
  return getPolicy();
}

async function updateAdminPolicies(payload) {
  const updateFields = { ...payload };
  delete updateFields.key;
  delete updateFields._id;

  const updated = await SystemPolicy.findOneAndUpdate(
    { key: 'DEFAULT_POLICY' },
    { $set: updateFields },
    { new: true, upsert: true, runValidators: true }
  ).lean();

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

async function updateAdminUserStatus(userId, { status, reason = '' }, actor) {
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

  return user.toObject();
}

async function updateAdminUserReputation(userId, { delta, reputationScore, reason, clearBan }, actor) {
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
  };
}

module.exports = {
  getAdminPolicies,
  updateAdminPolicies,
  listAdminUsers,
  updateAdminUserStatus,
  updateAdminUserReputation,
  getAnalyticsDashboard,
};
