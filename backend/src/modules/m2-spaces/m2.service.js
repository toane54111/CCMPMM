const mongoose = require('mongoose');
const env = require('../../config/env');
const { StudySpace, ShiftTemplate, SpaceBooking, User } = require('../../models');
const { AppError } = require('../../shared/utils/apiResponse');
const { getPolicy, formatLocalDate } = require('../../shared/utils/datePolicy');
const { verifyStudentQrToken } = require('../../shared/utils/qrToken');
const { emitSpaceStatusChanged } = require('../../shared/services/socket.service');
const { notifyUser } = require('../../shared/services/notification.service');

const ACTIVE_BOOKING_STATUSES = ['CONFIRMED', 'CHECKED_IN'];
const QUOTA_COUNTED_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'];

function parseYmdToLocalDate(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function addDaysToYmd(ymd, days) {
  const d = parseYmdToLocalDate(ymd);
  d.setDate(d.getDate() + days);
  return formatLocalDate(d);
}

function getWeekBoundsYmd(ymd) {
  const d = parseYmdToLocalDate(ymd);
  const dayOfWeek = d.getDay(); // 0 = Sun, 1 = Mon, ... 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(d);
  monday.setDate(d.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return {
    weekStart: formatLocalDate(monday),
    weekEnd: formatLocalDate(sunday),
  };
}

function combineYmdAndHhmm(ymd, hhmm) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const [hh, mm] = String(hhmm).split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0);
}

function resolveDefaultShift(shifts, targetDate, now = new Date()) {
  if (!Array.isArray(shifts) || shifts.length === 0) {
    return null;
  }
  const todayStr = formatLocalDate(now);
  if (targetDate !== todayStr) {
    return shifts[0];
  }
  const upcomingOrCurrent = shifts.find((shift) => {
    const shiftEnd = combineYmdAndHhmm(targetDate, shift.endTime);
    return shiftEnd > now;
  });
  return upcomingOrCurrent || shifts[shifts.length - 1];
}

function mapMongoDuplicateError(err) {
  if (!err || err.code !== 11000) return err;
  const keys = Object.keys(err.keyPattern || {});
  const msg = String(err.message || '');
  if (
    (keys.includes('spaceId') && keys.includes('bookingDate') && keys.includes('shiftId')) ||
    msg.includes('spaceId_1_bookingDate_1_shiftId_1')
  ) {
    return new AppError(
      'Không gian học này đã có người đặt trong ca học bạn chọn',
      409,
      'SPACE_ALREADY_BOOKED'
    );
  }
  if (
    (keys.includes('participantIds') && keys.includes('bookingDate') && keys.includes('shiftId')) ||
    msg.includes('participantIds_1_bookingDate_1_shiftId_1')
  ) {
    return new AppError(
      'Bạn hoặc thành viên trong nhóm đã có lịch đặt chỗ khác trùng ca học này',
      409,
      'PARTICIPANT_SHIFT_CONFLICT'
    );
  }
  return err;
}

function populateBookingQuery(query) {
  return query
    .populate('spaceId', 'code name type floor zone minCapacity maxCapacity amenities status mapCoordinates')
    .populate('shiftId', 'shiftCode name startTime endTime order')
    .populate('hostUserId', 'studentCode fullName role reputationScore')
    .populate('memberUserIds', 'studentCode fullName role reputationScore')
    .populate('checkedInParticipants.userId', 'studentCode fullName role')
    .populate('relocatedFromSpaceId', 'code name floor zone');
}

async function listActiveShifts() {
  return ShiftTemplate.find({ isActive: true }).sort({ order: 1, startTime: 1 }).lean();
}

async function createShift(payload) {
  const normalizedCode = payload.shiftCode.trim().toUpperCase();
  if (payload.endTime <= payload.startTime) {
    throw new AppError('Giờ kết thúc ca phải sau giờ bắt đầu', 400, 'INVALID_SHIFT_TIME');
  }

  const existing = await ShiftTemplate.findOne({ shiftCode: normalizedCode }).lean();
  if (existing) {
    throw new AppError(`Mã ca học ${normalizedCode} đã tồn tại`, 409, 'SHIFT_CODE_EXISTS');
  }

  const shift = await ShiftTemplate.create({
    ...payload,
    shiftCode: normalizedCode,
  });
  return shift.toObject();
}

async function createSpace(payload) {
  const normalizedCode = payload.code.trim().toUpperCase();
  const existing = await StudySpace.findOne({ code: normalizedCode }).lean();
  if (existing) {
    throw new AppError(`Mã không gian ${normalizedCode} đã tồn tại`, 409, 'SPACE_CODE_EXISTS');
  }

  const space = await StudySpace.create({
    ...payload,
    code: normalizedCode,
  });
  return space.toObject();
}

async function getSpaceMap({ date, shiftId, floor } = {}) {
  const now = new Date();
  const selectedDate = date || formatLocalDate(now);
  const [policy, shifts, allFloors] = await Promise.all([
    getPolicy(),
    listActiveShifts(),
    StudySpace.distinct('floor'),
  ]);

  let selectedShift = null;
  if (shiftId) {
    selectedShift = shifts.find((s) => String(s._id) === String(shiftId)) || null;
    if (!selectedShift) {
      selectedShift = await ShiftTemplate.findById(shiftId).lean();
    }
    if (!selectedShift) {
      throw new AppError('Không tìm thấy ca học đã chọn', 404, 'SHIFT_NOT_FOUND');
    }
  } else {
    selectedShift = resolveDefaultShift(shifts, selectedDate, now);
  }

  const spaceFilter = {};
  if (floor !== undefined && floor !== null) {
    spaceFilter.floor = Number(floor);
  }

  const spaces = await StudySpace.find(spaceFilter)
    .sort({ floor: 1, type: 1, code: 1 })
    .lean();

  let activeBookings = [];
  if (selectedShift) {
    activeBookings = await populateBookingQuery(
      SpaceBooking.find({
        bookingDate: selectedDate,
        shiftId: selectedShift._id,
        status: { $in: ACTIVE_BOOKING_STATUSES },
      })
    ).lean();
  }

  const bookingBySpaceId = new Map();
  for (const booking of activeBookings) {
    const sId = String(booking.spaceId?._id || booking.spaceId);
    bookingBySpaceId.set(sId, booking);
  }

  const groupMinCheckin = policy.groupRoomMinCheckinCount || 2;

  const annotatedSpaces = spaces.map((space) => {
    const activeBooking = bookingBySpaceId.get(String(space._id)) || null;
    let liveStatus = 'AVAILABLE';
    if (space.status === 'MAINTENANCE') {
      liveStatus = 'MAINTENANCE';
    } else if (activeBooking) {
      liveStatus = activeBooking.status === 'CHECKED_IN' ? 'OCCUPIED' : 'BOOKED';
    }

    const requiredCheckinCount = space.type === 'GROUP_ROOM' ? groupMinCheckin : 1;
    const checkedInCount = activeBooking?.checkedInParticipants?.length || 0;

    return {
      ...space,
      liveStatus,
      activeBooking: activeBooking
        ? {
            _id: activeBooking._id,
            status: activeBooking.status,
            purpose: activeBooking.purpose,
            bookingDate: activeBooking.bookingDate,
            shiftId: activeBooking.shiftId?._id || activeBooking.shiftId,
            hostUserId: activeBooking.hostUserId,
            memberUserIds: activeBooking.memberUserIds,
            participantIds: activeBooking.participantIds,
            checkedInParticipants: activeBooking.checkedInParticipants,
            checkedInCount,
            requiredCheckinCount,
            relocatedFromSpaceId: activeBooking.relocatedFromSpaceId,
            createdAt: activeBooking.createdAt,
          }
        : null,
    };
  });

  const sortedFloors = [...allFloors].sort((a, b) => a - b);

  return {
    selectedDate,
    selectedShift,
    shifts,
    floors: sortedFloors,
    spaces: annotatedSpaces,
    policySummary: {
      maxAdvanceBookingDays: policy.maxAdvanceBookingDays ?? 7,
      maxSeatBookingsPerDay: policy.maxSeatBookingsPerDay ?? 2,
      maxGroupBookingsPerDay: policy.maxGroupBookingsPerDay ?? 1,
      maxGroupBookingsPerWeek: policy.maxGroupBookingsPerWeek ?? 3,
      checkinGraceMinutes: policy.checkinGraceMinutes ?? 15,
      groupRoomMinCheckinCount: groupMinCheckin,
      minReputationToBook: policy.minReputationToBook ?? 70,
      noShowPenaltyPoints: policy.noShowPenaltyPoints ?? 15,
      earlyCheckoutBonusPoints: policy.earlyCheckoutBonusPoints ?? 2,
    },
  };
}

async function toggleSpaceMaintenance(spaceId, { status, maintenanceReason = '' } = {}) {
  const space = await StudySpace.findById(spaceId);
  if (!space) {
    throw new AppError('Không tìm thấy không gian học', 404, 'SPACE_NOT_FOUND');
  }

  const nextStatus = status || (space.status === 'MAINTENANCE' ? 'ACTIVE' : 'MAINTENANCE');
  space.status = nextStatus;
  space.maintenanceReason = nextStatus === 'MAINTENANCE' ? maintenanceReason || 'Bảo trì thiết bị / cơ sở vật chất' : '';
  await space.save();

  if (nextStatus === 'ACTIVE') {
    emitSpaceStatusChanged({
      spaceId: String(space._id),
      status: 'AVAILABLE',
    });
    return {
      space: space.toObject(),
      relocatedCount: 0,
      cancelledCount: 0,
      details: [],
    };
  }

  const now = new Date();
  const todayStr = formatLocalDate(now);
  const shifts = await ShiftTemplate.find({}).lean();
  const shiftMap = new Map(shifts.map((s) => [String(s._id), s]));

  const futureBookings = await SpaceBooking.find({
    spaceId: space._id,
    status: 'CONFIRMED',
    bookingDate: { $gte: todayStr },
  }).sort({ bookingDate: 1, createdAt: 1 });

  const activeCandidates = await StudySpace.find({
    _id: { $ne: space._id },
    type: space.type,
    status: 'ACTIVE',
  }).lean();

  // Prefer same floor and closest capacity
  activeCandidates.sort((a, b) => {
    const aSameFloor = a.floor === space.floor ? 0 : 1;
    const bSameFloor = b.floor === space.floor ? 0 : 1;
    if (aSameFloor !== bSameFloor) return aSameFloor - bSameFloor;
    return a.maxCapacity - b.maxCapacity;
  });

  let relocatedCount = 0;
  let cancelledCount = 0;
  const details = [];

  for (const booking of futureBookings) {
    const shift = shiftMap.get(String(booking.shiftId));
    if (booking.bookingDate === todayStr && shift) {
      const shiftEnd = combineYmdAndHhmm(booking.bookingDate, shift.endTime);
      if (shiftEnd <= now) {
        continue;
      }
    }

    const participantCount = Array.isArray(booking.participantIds) && booking.participantIds.length > 0
      ? booking.participantIds.length
      : 1;

    const slotBookings = await SpaceBooking.find({
      bookingDate: booking.bookingDate,
      shiftId: booking.shiftId,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    })
      .select('spaceId')
      .lean();

    const occupiedSpaceIds = new Set(slotBookings.map((b) => String(b.spaceId)));

    const matchingCandidates = activeCandidates.filter(
      (cand) =>
        !occupiedSpaceIds.has(String(cand._id)) &&
        cand.maxCapacity >= participantCount &&
        cand.minCapacity <= participantCount
    );

    let relocatedTarget = null;
    for (const candidate of matchingCandidates) {
      try {
        const updated = await SpaceBooking.findOneAndUpdate(
          { _id: booking._id, spaceId: space._id, status: 'CONFIRMED' },
          {
            $set: {
              spaceId: candidate._id,
              relocatedFromSpaceId: space._id,
            },
          },
          { new: true }
        );
        if (updated) {
          relocatedTarget = candidate;
          break;
        }
      } catch (err) {
        if (err && err.code === 11000) {
          continue;
        }
        throw err;
      }
    }

    const shiftLabel = shift ? `${shift.name} (${shift.startTime}-${shift.endTime})` : 'ca đã đặt';

    if (relocatedTarget) {
      relocatedCount += 1;
      details.push({
        bookingId: booking._id,
        bookingDate: booking.bookingDate,
        shiftId: booking.shiftId,
        outcome: 'RELOCATED',
        newSpace: {
          _id: relocatedTarget._id,
          code: relocatedTarget.code,
          name: relocatedTarget.name,
          floor: relocatedTarget.floor,
        },
      });

      emitSpaceStatusChanged({
        spaceId: String(space._id),
        bookingDate: booking.bookingDate,
        shiftId: String(booking.shiftId),
        status: 'MAINTENANCE',
        bookingId: String(booking._id),
      });
      emitSpaceStatusChanged({
        spaceId: String(relocatedTarget._id),
        bookingDate: booking.bookingDate,
        shiftId: String(booking.shiftId),
        status: 'BOOKED',
        bookingId: String(booking._id),
      });

      await Promise.all(
        (booking.participantIds || []).map((uid) =>
          notifyUser(uid, {
            type: 'SPACE_RELOCATED',
            title: `Tự động dời sang ${relocatedTarget.code}`,
            message: `Chỗ ${space.code} bảo trì đột xuất (${space.maintenanceReason}). Lịch ngày ${booking.bookingDate} (${shiftLabel}) đã được tự động chuyển sang ${relocatedTarget.code} - ${relocatedTarget.name} (Tầng ${relocatedTarget.floor}).`,
            link: '/my-bookings',
          })
        )
      );
    } else {
      await SpaceBooking.findOneAndUpdate(
        { _id: booking._id, status: 'CONFIRMED' },
        {
          $set: {
            status: 'CANCELLED_BY_SYSTEM',
            cancelReason: `Không gian ${space.code} bảo trì đột xuất và không còn chỗ tương đương trống`,
          },
        }
      );
      cancelledCount += 1;
      details.push({
        bookingId: booking._id,
        bookingDate: booking.bookingDate,
        shiftId: booking.shiftId,
        outcome: 'CANCELLED_BY_SYSTEM',
        newSpace: null,
      });

      emitSpaceStatusChanged({
        spaceId: String(space._id),
        bookingDate: booking.bookingDate,
        shiftId: String(booking.shiftId),
        status: 'MAINTENANCE',
        bookingId: String(booking._id),
      });

      await Promise.all(
        (booking.participantIds || []).map((uid) =>
          notifyUser(uid, {
            type: 'SPACE_CANCELLED',
            title: `Hủy lịch ${space.code} do bảo trì`,
            message: `Rất tiếc không gian ${space.code} phải bảo trì đột xuất và hết chỗ tương đương cho ngày ${booking.bookingDate} (${shiftLabel}). Lịch đặt đã được hủy miễn phạt (0 điểm trừ uy tín).`,
            link: '/my-bookings',
          })
        )
      );
    }
  }

  // Emit general maintenance change for current viewers
  emitSpaceStatusChanged({
    spaceId: String(space._id),
    status: 'MAINTENANCE',
  });

  return {
    space: space.toObject(),
    relocatedCount,
    cancelledCount,
    details,
  };
}

function validateUserEligibleForBooking(user, policy, now) {
  if (!user) {
    throw new AppError('Không tìm thấy tài khoản người dùng', 404, 'USER_NOT_FOUND');
  }
  if (user.status !== 'ACTIVE') {
    throw new AppError(
      `Tài khoản ${user.studentCode} (${user.fullName}) đang bị khóa`,
      403,
      'USER_SUSPENDED'
    );
  }
  if (user.bookingBanUntil && new Date(user.bookingBanUntil) > now) {
    throw new AppError(
      `Tài khoản ${user.studentCode} đang bị tạm khóa đặt chỗ đến ${new Date(user.bookingBanUntil).toLocaleString('vi-VN')}`,
      403,
      'BOOKING_BANNED'
    );
  }
  const minRep = policy.minReputationToBook ?? 70;
  const rep = user.reputationScore ?? 100;
  if (rep < minRep) {
    throw new AppError(
      `Điểm uy tín của ${user.studentCode} (${rep}/100) thấp hơn ngưỡng tối thiểu (${minRep})`,
      403,
      'LOW_REPUTATION'
    );
  }
}

async function enforceUserQuotas(user, spaceType, bookingDate, policy) {
  const sameTypeSpaces = await StudySpace.find({ type: spaceType }).select('_id').lean();
  const sameTypeSpaceIds = sameTypeSpaces.map((s) => s._id);

  if (spaceType === 'INDIVIDUAL_SEAT') {
    const dailyCount = await SpaceBooking.countDocuments({
      participantIds: user._id,
      bookingDate,
      spaceId: { $in: sameTypeSpaceIds },
      status: { $in: QUOTA_COUNTED_STATUSES },
    });
    const maxDaily = policy.maxSeatBookingsPerDay ?? 2;
    if (dailyCount >= maxDaily) {
      throw new AppError(
        `${user.studentCode} đã đạt giới hạn tối đa ${maxDaily} ca ghế đơn trong ngày ${bookingDate}`,
        400,
        'SEAT_DAILY_QUOTA_EXCEEDED'
      );
    }
    return;
  }

  // GROUP_ROOM
  const dailyGroupCount = await SpaceBooking.countDocuments({
    participantIds: user._id,
    bookingDate,
    spaceId: { $in: sameTypeSpaceIds },
    status: { $in: QUOTA_COUNTED_STATUSES },
  });
  const maxGroupDaily = policy.maxGroupBookingsPerDay ?? 1;
  if (dailyGroupCount >= maxGroupDaily) {
    throw new AppError(
      `${user.studentCode} đã đạt giới hạn tối đa ${maxGroupDaily} ca phòng nhóm trong ngày ${bookingDate}`,
      400,
      'GROUP_DAILY_QUOTA_EXCEEDED'
    );
  }

  const { weekStart, weekEnd } = getWeekBoundsYmd(bookingDate);
  const weeklyGroupCount = await SpaceBooking.countDocuments({
    participantIds: user._id,
    bookingDate: { $gte: weekStart, $lte: weekEnd },
    spaceId: { $in: sameTypeSpaceIds },
    status: { $in: QUOTA_COUNTED_STATUSES },
  });
  const maxGroupWeekly = policy.maxGroupBookingsPerWeek ?? 3;
  if (weeklyGroupCount >= maxGroupWeekly) {
    throw new AppError(
      `${user.studentCode} đã đạt giới hạn tối đa ${maxGroupWeekly} ca phòng nhóm trong tuần (${weekStart} - ${weekEnd})`,
      400,
      'GROUP_WEEKLY_QUOTA_EXCEEDED'
    );
  }
}

async function createBooking(hostAuthUser, payload) {
  const now = new Date();
  const todayStr = formatLocalDate(now);
  const policy = await getPolicy();

  const maxAdvanceDays = policy.maxAdvanceBookingDays ?? 7;
  const maxDateStr = addDaysToYmd(todayStr, maxAdvanceDays);

  if (payload.bookingDate < todayStr || payload.bookingDate > maxDateStr) {
    throw new AppError(
      `Chỉ được đặt chỗ từ hôm nay (${todayStr}) đến tối đa ${maxAdvanceDays} ngày tới (${maxDateStr})`,
      400,
      'INVALID_BOOKING_DATE'
    );
  }

  const [space, shift, hostUser] = await Promise.all([
    StudySpace.findById(payload.spaceId).lean(),
    ShiftTemplate.findById(payload.shiftId).lean(),
    User.findById(hostAuthUser._id).lean(),
  ]);

  if (!space) {
    throw new AppError('Không tìm thấy không gian học', 404, 'SPACE_NOT_FOUND');
  }
  if (space.status !== 'ACTIVE') {
    throw new AppError(
      `Không gian ${space.code} hiện đang bảo trì, không thể đặt chỗ`,
      400,
      'SPACE_MAINTENANCE'
    );
  }
  if (!shift || !shift.isActive) {
    throw new AppError('Ca học không tồn tại hoặc đã ngừng áp dụng', 404, 'SHIFT_NOT_FOUND');
  }

  if (payload.bookingDate === todayStr) {
    const shiftEnd = combineYmdAndHhmm(payload.bookingDate, shift.endTime);
    if (now >= shiftEnd) {
      throw new AppError('Ca học này hôm nay đã kết thúc', 400, 'SHIFT_ALREADY_ENDED');
    }
  }

  // Resolve member users by codes and IDs
  const requestedCodes = Array.from(
    new Set(
      (payload.memberStudentCodes || [])
        .map((c) => String(c).trim().toUpperCase())
        .filter(Boolean)
    )
  );
  const requestedIds = Array.from(
    new Set((payload.memberUserIds || []).map((id) => String(id)).filter(Boolean))
  );

  const memberMap = new Map();

  if (requestedCodes.length > 0) {
    const foundByCodes = await User.find({ studentCode: { $in: requestedCodes } }).lean();
    const foundCodeSet = new Set(foundByCodes.map((u) => u.studentCode.toUpperCase()));
    const missingCodes = requestedCodes.filter((code) => !foundCodeSet.has(code));
    if (missingCodes.length > 0) {
      throw new AppError(
        `Không tìm thấy sinh viên với mã: ${missingCodes.join(', ')}`,
        404,
        'MEMBER_NOT_FOUND',
        { missingCodes }
      );
    }
    for (const u of foundByCodes) {
      if (String(u._id) !== String(hostUser._id)) {
        memberMap.set(String(u._id), u);
      }
    }
  }

  if (requestedIds.length > 0) {
    const foundByIds = await User.find({ _id: { $in: requestedIds } }).lean();
    if (foundByIds.length !== requestedIds.length) {
      throw new AppError('Một hoặc nhiều thành viên được chọn không tồn tại', 404, 'MEMBER_NOT_FOUND');
    }
    for (const u of foundByIds) {
      if (String(u._id) !== String(hostUser._id)) {
        memberMap.set(String(u._id), u);
      }
    }
  }

  const memberUsers = Array.from(memberMap.values());
  const allParticipants = [hostUser, ...memberUsers];

  // Validate eligibility & quotas for host and all members
  for (const participant of allParticipants) {
    validateUserEligibleForBooking(participant, policy, now);
  }

  const totalCount = allParticipants.length;
  if (totalCount < space.minCapacity || totalCount > space.maxCapacity) {
    throw new AppError(
      `Không gian ${space.code} yêu cầu từ ${space.minCapacity} đến ${space.maxCapacity} người (hiện có ${totalCount} người)`,
      400,
      'CAPACITY_VIOLATION',
      { minCapacity: space.minCapacity, maxCapacity: space.maxCapacity, currentCount: totalCount }
    );
  }

  for (const participant of allParticipants) {
    await enforceUserQuotas(participant, space.type, payload.bookingDate, policy);
  }

  const memberUserIds = memberUsers.map((u) => u._id);
  const memberResponses = memberUsers.map((u) => ({
    userId: u._id,
    status: 'ACCEPTED',
    respondedAt: null,
  }));

  let booking;
  try {
    booking = await SpaceBooking.create({
      spaceId: space._id,
      bookingDate: payload.bookingDate,
      shiftId: shift._id,
      hostUserId: hostUser._id,
      memberUserIds,
      memberResponses,
      purpose: payload.purpose || (space.type === 'GROUP_ROOM' ? 'Thảo luận nhóm học tập' : 'Tự học cá nhân'),
      status: 'CONFIRMED',
    });
  } catch (err) {
    throw mapMongoDuplicateError(err);
  }

  emitSpaceStatusChanged({
    spaceId: String(space._id),
    bookingDate: payload.bookingDate,
    shiftId: String(shift._id),
    status: 'BOOKED',
    bookingId: String(booking._id),
  });

  await Promise.all(
    memberUserIds.map((memberId) =>
      notifyUser(memberId, {
        type: 'SPACE_INVITE',
        title: `Lời mời tham gia ${space.code}`,
        message: `${hostUser.fullName} (${hostUser.studentCode}) đã mời bạn vào ${space.code} - ${space.name} ngày ${payload.bookingDate} (${shift.name}: ${shift.startTime}-${shift.endTime}).`,
        link: '/my-bookings',
      })
    )
  );

  const populated = await populateBookingQuery(SpaceBooking.findById(booking._id)).lean();
  return populated;
}

async function getMyBookings(userId) {
  const [bookings, freshUser, policy] = await Promise.all([
    populateBookingQuery(
      SpaceBooking.find({
        $or: [{ participantIds: userId }, { 'memberResponses.userId': userId }],
      }).sort({ bookingDate: -1, createdAt: -1 })
    ).lean(),
    User.findById(userId).select('reputationScore bookingBanUntil studentCode fullName').lean(),
    getPolicy(),
  ]);

  return {
    bookings,
    userStatus: freshUser,
    policySummary: {
      minReputationToBook: policy.minReputationToBook ?? 70,
      groupRoomMinCheckinCount: policy.groupRoomMinCheckinCount ?? 2,
      checkinGraceMinutes: policy.checkinGraceMinutes ?? 15,
      earlyCheckoutBonusPoints: policy.earlyCheckoutBonusPoints ?? 2,
      noShowPenaltyPoints: policy.noShowPenaltyPoints ?? 15,
    },
  };
}

async function getAllBookings({ date, shiftId, status, spaceId } = {}) {
  const filter = {};
  if (date) filter.bookingDate = date;
  if (shiftId) filter.shiftId = shiftId;
  if (status) filter.status = status;
  if (spaceId) filter.spaceId = spaceId;

  return populateBookingQuery(
    SpaceBooking.find(filter).sort({ bookingDate: -1, createdAt: -1 }).limit(200)
  ).lean();
}

async function getKioskTodayBookings() {
  const todayStr = formatLocalDate(new Date());
  const bookings = await populateBookingQuery(
    SpaceBooking.find({
      bookingDate: todayStr,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    }).sort({ createdAt: -1 })
  ).lean();

  const policy = await getPolicy();
  return {
    date: todayStr,
    groupRoomMinCheckinCount: policy.groupRoomMinCheckinCount ?? 2,
    checkinGraceMinutes: policy.checkinGraceMinutes ?? 15,
    demoFastTimers: env.demoFastTimers,
    bookings,
  };
}

async function respondInvite(bookingId, user, payload) {
  const response = payload.response || payload.status || payload.action;
  const booking = await SpaceBooking.findById(bookingId);
  if (!booking) {
    throw new AppError('Không tìm thấy lịch đặt chỗ', 404, 'BOOKING_NOT_FOUND');
  }
  if (booking.status !== 'CONFIRMED') {
    throw new AppError('Chỉ có thể phản hồi lời mời cho lịch đang ở trạng thái CONFIRMED', 400, 'INVALID_BOOKING_STATUS');
  }
  if (String(booking.hostUserId) === String(user._id)) {
    throw new AppError('Trưởng nhóm không thể tự từ chối lời mời của chính mình', 400, 'HOST_CANNOT_RESPOND_INVITE');
  }

  const respIndex = (booking.memberResponses || []).findIndex(
    (r) => String(r.userId) === String(user._id)
  );
  const isMember = (booking.memberUserIds || []).some((id) => String(id) === String(user._id));

  if (respIndex === -1 && !isMember) {
    throw new AppError('Bạn không có trong danh sách lời mời của lịch này', 403, 'NOT_INVITED_MEMBER');
  }

  const now = new Date();
  if (respIndex >= 0) {
    booking.memberResponses[respIndex].status = response;
    booking.memberResponses[respIndex].respondedAt = now;
  } else {
    booking.memberResponses.push({
      userId: user._id,
      status: response,
      respondedAt: now,
    });
  }

  const [space, shift] = await Promise.all([
    StudySpace.findById(booking.spaceId).lean(),
    ShiftTemplate.findById(booking.shiftId).lean(),
  ]);

  let autoCancelled = false;
  let belowMinCapacityWarning = false;

  if (response === 'DECLINED') {
    booking.memberUserIds = (booking.memberUserIds || []).filter(
      (id) => String(id) !== String(user._id)
    );
    const remainingCount = 1 + booking.memberUserIds.length;

    if (space && remainingCount < space.minCapacity) {
      const shiftStart = shift
        ? combineYmdAndHhmm(booking.bookingDate, shift.startTime)
        : new Date(Date.now() + 3600000);

      if (now >= shiftStart) {
        booking.status = 'CANCELLED_BY_SYSTEM';
        booking.cancelReason = `Số thành viên còn lại (${remainingCount}) thấp hơn sức chứa tối thiểu (${space.minCapacity}) khi đến giờ vào ca`;
        autoCancelled = true;
      } else {
        belowMinCapacityWarning = true;
      }
    }
  } else if (response === 'ACCEPTED' && !isMember) {
    booking.memberUserIds.push(user._id);
  }

  try {
    await booking.save();
  } catch (err) {
    throw mapMongoDuplicateError(err);
  }

  if (autoCancelled) {
    emitSpaceStatusChanged({
      spaceId: String(booking.spaceId),
      bookingDate: booking.bookingDate,
      shiftId: String(booking.shiftId),
      status: 'AVAILABLE',
      bookingId: String(booking._id),
    });
    await notifyUser(booking.hostUserId, {
      type: 'SPACE_CANCELLED',
      title: `Lịch ${space?.code || ''} đã tự hủy do thiếu người`,
      message: `${user.fullName} (${user.studentCode}) đã từ chối tham gia. Số thành viên còn lại không đủ tối thiểu (${space?.minCapacity}) nên lịch ngày ${booking.bookingDate} đã được tự động hủy (0 điểm phạt).`,
      link: '/my-bookings',
    });
  } else if (belowMinCapacityWarning) {
    await notifyUser(booking.hostUserId, {
      type: 'REPUTATION_ALERT',
      title: `Cảnh báo thiếu thành viên tại ${space?.code || ''}`,
      message: `${user.fullName} (${user.studentCode}) đã từ chối lời mời. Nhóm hiện còn ${1 + booking.memberUserIds.length}/${space.minCapacity} người tối thiểu — vui lòng bổ sung thêm thành viên hoặc hủy lịch trước giờ vào ca!`,
      link: '/my-bookings',
    });
  }

  const populated = await populateBookingQuery(SpaceBooking.findById(booking._id)).lean();
  return {
    booking: populated,
    autoCancelled,
    belowMinCapacityWarning,
  };
}

async function addBookingMember(bookingId, actorUser, payload) {
  const booking = await SpaceBooking.findById(bookingId);
  if (!booking) {
    throw new AppError('Không tìm thấy lịch đặt chỗ', 404, 'BOOKING_NOT_FOUND');
  }
  if (booking.status !== 'CONFIRMED') {
    throw new AppError('Chỉ có thể thêm thành viên khi lịch đang CONFIRMED', 400, 'INVALID_BOOKING_STATUS');
  }
  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(actorUser.role);
  if (!isStaff && String(booking.hostUserId) !== String(actorUser._id)) {
    throw new AppError('Chỉ trưởng nhóm mới có thể bổ sung thành viên', 403, 'FORBIDDEN');
  }

  const member = payload.userId
    ? await User.findById(payload.userId).lean()
    : await User.findOne({ studentCode: String(payload.studentCode).trim().toUpperCase() }).lean();

  if (!member) {
    throw new AppError('Không tìm thấy sinh viên cần thêm', 404, 'MEMBER_NOT_FOUND');
  }
  if (booking.participantIds.some((id) => String(id) === String(member._id))) {
    throw new AppError('Thành viên này đã có trong nhóm', 400, 'ALREADY_IN_BOOKING');
  }

  const [policy, space, shift] = await Promise.all([
    getPolicy(),
    StudySpace.findById(booking.spaceId).lean(),
    ShiftTemplate.findById(booking.shiftId).lean(),
  ]);

  validateUserEligibleForBooking(member, policy, new Date());

  if (space && booking.participantIds.length + 1 > space.maxCapacity) {
    throw new AppError(`Phòng ${space.code} chỉ chứa tối đa ${space.maxCapacity} người`, 400, 'CAPACITY_VIOLATION');
  }

  if (space) {
    await enforceUserQuotas(member, space.type, booking.bookingDate, policy);
  }

  booking.memberUserIds.push(member._id);
  const existingResp = booking.memberResponses.find((r) => String(r.userId) === String(member._id));
  if (existingResp) {
    existingResp.status = 'ACCEPTED';
    existingResp.respondedAt = null;
  } else {
    booking.memberResponses.push({ userId: member._id, status: 'ACCEPTED', respondedAt: null });
  }

  try {
    await booking.save();
  } catch (err) {
    throw mapMongoDuplicateError(err);
  }

  await notifyUser(member._id, {
    type: 'SPACE_INVITE',
    title: `Bạn được thêm vào ${space?.code || 'phòng học'}`,
    message: `${actorUser.fullName} đã mời bổ sung bạn vào ${space?.code || ''} ngày ${booking.bookingDate} (${shift?.name || ''}).`,
    link: '/my-bookings',
  });

  return populateBookingQuery(SpaceBooking.findById(booking._id)).lean();
}

async function checkinBookingQr(bookingId, reqUser, payload = {}) {
  const booking = await SpaceBooking.findById(bookingId);
  if (!booking) {
    throw new AppError('Không tìm thấy lịch đặt chỗ', 404, 'BOOKING_NOT_FOUND');
  }

  if (!['CONFIRMED', 'CHECKED_IN'].includes(booking.status)) {
    throw new AppError(
      `Không thể check-in vì lịch đang ở trạng thái ${booking.status}`,
      400,
      'INVALID_BOOKING_STATUS'
    );
  }

  const [policy, space, shift] = await Promise.all([
    getPolicy(),
    StudySpace.findById(booking.spaceId).lean(),
    ShiftTemplate.findById(booking.shiftId).lean(),
  ]);

  if (!space || !shift) {
    throw new AppError('Thông tin không gian hoặc ca học không hợp lệ', 404, 'SPACE_OR_SHIFT_NOT_FOUND');
  }

  let scannerUserId;
  if (payload.studentQrToken) {
    const decoded = verifyStudentQrToken(payload.studentQrToken);
    scannerUserId = String(decoded.uid);
  } else if (payload.bookingCode) {
    const codeInput = String(payload.bookingCode).trim().toUpperCase();
    const matchesBookingId = codeInput === String(booking._id).toUpperCase();
    const matchesSpaceCode = codeInput === String(space.code).toUpperCase();
    if (!matchesBookingId && !matchesSpaceCode) {
      throw new AppError('Mã đặt chỗ (bookingCode) không khớp với lịch này', 400, 'BOOKING_CODE_MISMATCH');
    }
    scannerUserId = payload.userId && ['LIBRARIAN', 'ADMIN'].includes(reqUser.role)
      ? String(payload.userId)
      : String(reqUser._id);
  } else if (payload.userId && ['LIBRARIAN', 'ADMIN'].includes(reqUser.role)) {
    scannerUserId = String(payload.userId);
  } else {
    scannerUserId = String(reqUser._id);
  }

  const isParticipant = (booking.participantIds || []).some((id) => String(id) === scannerUserId);
  if (!isParticipant) {
    throw new AppError(
      'Sinh viên vừa quét không thuộc danh sách thành viên của lịch đặt chỗ này',
      403,
      'NOT_BOOKING_PARTICIPANT'
    );
  }

  const alreadyCheckedIn = (booking.checkedInParticipants || []).some(
    (entry) => String(entry.userId) === scannerUserId
  );
  if (alreadyCheckedIn) {
    throw new AppError(
      'Thành viên này đã check-in rồi. Nếu là phòng nhóm, vui lòng mời thành viên khác trong nhóm quét QR.',
      400,
      'DUPLICATE_CHECKIN_PARTICIPANT'
    );
  }

  // Enforce check-in window unless DEMO_FAST_TIMERS=true or staff explicit bypass
  const isStaffBypass = Boolean(payload.bypassWindow) && ['LIBRARIAN', 'ADMIN'].includes(reqUser.role);
  if (!env.demoFastTimers && !isStaffBypass) {
    const now = new Date();
    const graceMs = (policy.checkinGraceMinutes ?? 15) * 60 * 1000;
    const shiftStart = combineYmdAndHhmm(booking.bookingDate, shift.startTime);
    const shiftEnd = combineYmdAndHhmm(booking.bookingDate, shift.endTime);

    // Support walk-in bookings created after shiftStart + graceMinutes (within the same shift)
    const isWalkIn = booking.createdAt && new Date(booking.createdAt) > new Date(shiftStart.getTime() + graceMs);
    const windowStart = isWalkIn ? new Date(booking.createdAt) : new Date(shiftStart.getTime() - graceMs);
    const windowEnd = isWalkIn
      ? new Date(Math.min(shiftEnd.getTime(), new Date(booking.createdAt).getTime() + graceMs))
      : new Date(shiftStart.getTime() + graceMs);

    if (now < windowStart) {
      throw new AppError(
        `Chưa đến khung giờ check-in (mở từ ${windowStart.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })})`,
        400,
        'CHECKIN_TOO_EARLY'
      );
    }
    if (now > windowEnd) {
      throw new AppError(
        `Đã quá hạn check-in cho phép (${policy.checkinGraceMinutes ?? 15} phút sau giờ bắt đầu)`,
        400,
        'CHECKIN_WINDOW_EXPIRED'
      );
    }
  }

  const requiredCheckinCount = space.type === 'GROUP_ROOM' ? (policy.groupRoomMinCheckinCount || 2) : 1;

  booking.checkedInParticipants.push({
    userId: scannerUserId,
    checkedInAt: new Date(),
  });

  if (booking.checkedInParticipants.length >= requiredCheckinCount && booking.status === 'CONFIRMED') {
    booking.status = 'CHECKED_IN';
    booking.checkedInAt = new Date();
  }

  await booking.save();

  emitSpaceStatusChanged({
    spaceId: String(booking.spaceId),
    bookingDate: booking.bookingDate,
    shiftId: String(booking.shiftId),
    status: booking.status === 'CHECKED_IN' ? 'OCCUPIED' : 'PARTIAL_CHECKIN',
    bookingId: String(booking._id),
    checkedInCount: booking.checkedInParticipants.length,
    requiredCheckinCount,
  });

  const [populated, scannerUser] = await Promise.all([
    populateBookingQuery(SpaceBooking.findById(booking._id)).lean(),
    User.findById(scannerUserId).select('studentCode fullName role').lean(),
  ]);

  return {
    booking: populated,
    scannerUser,
    checkedInCount: booking.checkedInParticipants.length,
    requiredCheckinCount,
    isFullyCheckedIn: booking.status === 'CHECKED_IN',
  };
}

async function checkinByStudentQrAuto(reqUser, payload = {}) {
  if (!payload.studentQrToken) {
    throw new AppError('Vui lòng cung cấp mã QR sinh viên để quét', 400, 'QR_REQUIRED');
  }
  const decoded = verifyStudentQrToken(payload.studentQrToken);
  const scannerUserId = String(decoded.uid);
  const todayStr = formatLocalDate(new Date());

  const candidates = await SpaceBooking.find({
    bookingDate: todayStr,
    participantIds: scannerUserId,
    status: { $in: ACTIVE_BOOKING_STATUSES },
  })
    .populate('shiftId')
    .sort({ createdAt: 1 });

  if (!candidates || candidates.length === 0) {
    throw new AppError(
      `Sinh viên ${decoded.studentCode || ''} không có lịch đặt chỗ nào trong hôm nay (${todayStr})`,
      404,
      'NO_BOOKING_TODAY'
    );
  }

  const now = new Date();
  const policy = await getPolicy();
  const graceMs = (policy.checkinGraceMinutes ?? 15) * 60 * 1000;

  // Pick a booking not yet checked in by this user, preferring one inside the active window
  const eligible = candidates.filter(
    (b) => !(b.checkedInParticipants || []).some((p) => String(p.userId) === scannerUserId)
  );

  if (eligible.length === 0) {
    throw new AppError(
      'Sinh viên này đã check-in cho tất cả lịch đặt hôm nay rồi',
      400,
      'DUPLICATE_CHECKIN_PARTICIPANT'
    );
  }

  let chosen = eligible.find((b) => {
    if (!b.shiftId) return false;
    const shiftStart = combineYmdAndHhmm(b.bookingDate, b.shiftId.startTime);
    const shiftEnd = combineYmdAndHhmm(b.bookingDate, b.shiftId.endTime);
    return now >= new Date(shiftStart.getTime() - graceMs) && now <= shiftEnd;
  });

  if (!chosen) {
    chosen = eligible[0];
  }

  return checkinBookingQr(chosen._id, reqUser, payload);
}

async function checkoutEarly(bookingId, reqUser) {
  const booking = await SpaceBooking.findById(bookingId);
  if (!booking) {
    throw new AppError('Không tìm thấy lịch đặt chỗ', 404, 'BOOKING_NOT_FOUND');
  }
  if (booking.status !== 'CHECKED_IN') {
    throw new AppError('Chỉ có thể trả chỗ sớm khi đã check-in (CHECKED_IN)', 400, 'INVALID_BOOKING_STATUS');
  }

  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(reqUser.role);
  const isParticipant = (booking.participantIds || []).some((id) => String(id) === String(reqUser._id));
  if (!isStaff && !isParticipant) {
    throw new AppError('Bạn không có quyền trả chỗ cho lịch này', 403, 'FORBIDDEN');
  }

  const policy = await getPolicy();
  const bonus = policy.earlyCheckoutBonusPoints ?? 2;

  booking.status = 'COMPLETED';
  booking.checkedOutAt = new Date();
  await booking.save();

  let actualDelta = 0;
  let newReputationScore = null;

  const host = await User.findById(booking.hostUserId);
  if (host) {
    const currentScore = host.reputationScore ?? 100;
    const nextScore = Math.min(100, currentScore + bonus);
    actualDelta = nextScore - currentScore;
    host.reputationScore = nextScore;
    if (actualDelta > 0) {
      host.reputationHistory.push({
        delta: actualDelta,
        reason: 'Trả chỗ tự học sớm đúng quy định',
        actorId: reqUser._id,
      });
    }
    await host.save();
    newReputationScore = host.reputationScore;
  }

  emitSpaceStatusChanged({
    spaceId: String(booking.spaceId),
    bookingDate: booking.bookingDate,
    shiftId: String(booking.shiftId),
    status: 'AVAILABLE',
    bookingId: String(booking._id),
  });

  const populated = await populateBookingQuery(SpaceBooking.findById(booking._id)).lean();
  return {
    booking: populated,
    bonusAwarded: actualDelta,
    newReputationScore,
  };
}

async function cancelBooking(bookingId, reqUser, reason = '') {
  const booking = await SpaceBooking.findById(bookingId);
  if (!booking) {
    throw new AppError('Không tìm thấy lịch đặt chỗ', 404, 'BOOKING_NOT_FOUND');
  }
  if (booking.status !== 'CONFIRMED') {
    throw new AppError('Chỉ có thể hủy lịch đang ở trạng thái CONFIRMED', 400, 'INVALID_BOOKING_STATUS');
  }

  const isStaff = ['LIBRARIAN', 'ADMIN'].includes(reqUser.role);
  if (!isStaff && String(booking.hostUserId) !== String(reqUser._id)) {
    throw new AppError('Chỉ trưởng nhóm mới có quyền hủy lịch đặt chỗ', 403, 'FORBIDDEN');
  }

  const shift = await ShiftTemplate.findById(booking.shiftId).lean();
  const now = new Date();
  if (!isStaff && shift) {
    const shiftStart = combineYmdAndHhmm(booking.bookingDate, shift.startTime);
    if (now >= shiftStart) {
      throw new AppError('Không thể tự hủy lịch sau khi ca học đã bắt đầu', 400, 'CANNOT_CANCEL_AFTER_START');
    }
  }

  booking.status = 'CANCELLED';
  booking.cancelReason = reason || 'Người đặt chủ động hủy lịch';
  await booking.save();

  emitSpaceStatusChanged({
    spaceId: String(booking.spaceId),
    bookingDate: booking.bookingDate,
    shiftId: String(booking.shiftId),
    status: 'AVAILABLE',
    bookingId: String(booking._id),
  });

  const space = await StudySpace.findById(booking.spaceId).lean();
  await Promise.all(
    (booking.memberUserIds || []).map((memberId) =>
      notifyUser(memberId, {
        type: 'SPACE_CANCELLED',
        title: `Lịch đặt ${space?.code || ''} đã bị hủy`,
        message: `Trưởng nhóm đã hủy lịch đặt ${space?.code || ''} ngày ${booking.bookingDate}.`,
        link: '/my-bookings',
      })
    )
  );

  return populateBookingQuery(SpaceBooking.findById(booking._id)).lean();
}

async function runNoShowSweep({ bookingId, includeCurrentShift = false } = {}) {
  const now = new Date();
  const todayStr = formatLocalDate(now);
  const [policy, shifts] = await Promise.all([getPolicy(), ShiftTemplate.find({}).lean()]);
  const shiftMap = new Map(shifts.map((s) => [String(s._id), s]));

  const query = {
    status: 'CONFIRMED',
    bookingDate: { $lte: todayStr },
  };
  if (bookingId) {
    query._id = bookingId;
    delete query.bookingDate;
  }

  const candidates = await SpaceBooking.find(query);
  const graceMinutes = env.demoFastTimers ? 1 : (policy.checkinGraceMinutes ?? 15);
  const graceMs = graceMinutes * 60 * 1000;
  const penalty = policy.noShowPenaltyPoints ?? 15;
  const minRep = policy.minReputationToBook ?? 70;
  const banDays = policy.bookingBanDays ?? 7;

  let noShowCount = 0;
  let autoCancelledCount = 0;
  const processed = [];

  for (const booking of candidates) {
    const shift = shiftMap.get(String(booking.shiftId));
    const space = await StudySpace.findById(booking.spaceId).lean();
    if (!shift) continue;

    const shiftStart = combineYmdAndHhmm(booking.bookingDate, shift.startTime);

    // 1. Auto-cancel if group room dropped below minCapacity before shift start and now >= shiftStart
    if (
      space &&
      now >= shiftStart &&
      (booking.participantIds || []).length < space.minCapacity
    ) {
      const cancelled = await SpaceBooking.findOneAndUpdate(
        { _id: booking._id, status: 'CONFIRMED' },
        {
          $set: {
            status: 'CANCELLED_BY_SYSTEM',
            cancelReason: `Không đủ số thành viên tối thiểu (${space.minCapacity}) khi đến giờ vào ca`,
          },
        },
        { new: true }
      );
      if (cancelled) {
        autoCancelledCount += 1;
        processed.push({ bookingId: booking._id, outcome: 'CANCELLED_BY_SYSTEM' });
        emitSpaceStatusChanged({
          spaceId: String(booking.spaceId),
          bookingDate: booking.bookingDate,
          shiftId: String(booking.shiftId),
          status: 'AVAILABLE',
          bookingId: String(booking._id),
        });
        await notifyUser(booking.hostUserId, {
          type: 'SPACE_CANCELLED',
          title: `Hủy tự động ${space.code} do thiếu thành viên`,
          message: `Lịch ${space.code} ngày ${booking.bookingDate} (${shift.name}) đã tự động hủy vì không đủ ${space.minCapacity} thành viên trước giờ vào ca.`,
          link: '/my-bookings',
        });
      }
      continue;
    }

    // 2. Check NO_SHOW deadline
    const shiftEnd = combineYmdAndHhmm(booking.bookingDate, shift.endTime);
    const isPastShiftEnd = now > shiftEnd;
    const isWalkIn =
      !isPastShiftEnd &&
      booking.createdAt &&
      new Date(booking.createdAt) > new Date(shiftStart.getTime() + graceMs);
    const deadline = isWalkIn
      ? new Date(new Date(booking.createdAt).getTime() + graceMs)
      : new Date(shiftStart.getTime() + graceMs);

    const forceForDemo = Boolean(bookingId || includeCurrentShift);
    if (!forceForDemo && now <= deadline) {
      continue;
    }

    const updated = await SpaceBooking.findOneAndUpdate(
      { _id: booking._id, status: 'CONFIRMED' },
      {
        $set: {
          status: 'NO_SHOW',
          cancelReason: 'Quá hạn check-in (No-Show)',
        },
      },
      { new: true }
    );

    if (!updated) continue;
    noShowCount += 1;

    const host = await User.findById(booking.hostUserId);
    let newScore = null;
    let bannedUntil = null;
    if (host) {
      const currentScore = host.reputationScore ?? 100;
      newScore = Math.max(0, currentScore - penalty);
      const actualDelta = newScore - currentScore;
      host.reputationScore = newScore;

      if (newScore < minRep) {
        bannedUntil = new Date(now.getTime() + banDays * 24 * 60 * 60 * 1000);
        host.bookingBanUntil = bannedUntil;
      }

      host.reputationHistory.push({
        delta: actualDelta,
        reason: `Không check-in đúng giờ (No-Show) tại ${space?.code || 'không gian học'} ngày ${booking.bookingDate}`,
      });
      await host.save();
    }

    processed.push({
      bookingId: booking._id,
      outcome: 'NO_SHOW',
      hostUserId: booking.hostUserId,
      newScore,
      bannedUntil,
    });

    emitSpaceStatusChanged({
      spaceId: String(booking.spaceId),
      bookingDate: booking.bookingDate,
      shiftId: String(booking.shiftId),
      status: 'AVAILABLE',
      bookingId: String(booking._id),
    });

    await notifyUser(booking.hostUserId, {
      type: 'REPUTATION_ALERT',
      title: `Cảnh báo No-Show (-${penalty} điểm uy tín)`,
      message: `Bạn không check-in đúng hạn cho ${space?.code || 'chỗ đã đặt'} ngày ${booking.bookingDate} (${shift.name}). Điểm uy tín còn ${newScore ?? '?'}/100${bannedUntil ? ` (tạm khóa đặt chỗ ${banDays} ngày)` : ''}.`,
      link: '/my-bookings',
    });
  }

  return {
    checkedAt: now.toISOString(),
    demoFastTimers: env.demoFastTimers,
    noShowCount,
    autoCancelledCount,
    processed,
  };
}

module.exports = {
  listActiveShifts,
  createShift,
  createSpace,
  getSpaceMap,
  toggleSpaceMaintenance,
  createBooking,
  getMyBookings,
  getAllBookings,
  getKioskTodayBookings,
  respondInvite,
  addBookingMember,
  checkinBookingQr,
  checkinByStudentQrAuto,
  checkoutEarly,
  cancelBooking,
  runNoShowSweep,
};
