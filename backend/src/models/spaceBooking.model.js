const mongoose = require('mongoose');

const checkinEntrySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    checkedInAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const spaceBookingSchema = new mongoose.Schema(
  {
    spaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StudySpace',
      required: true,
      index: true,
    },
    bookingDate: {
      type: String, // YYYY-MM-DD
      required: true,
      index: true,
    },
    shiftId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ShiftTemplate',
      required: true,
      index: true,
    },
    hostUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    memberUserIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    // Deduplicated [hostUserId, ...memberUserIds] used by multikey partial unique index
    participantIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    memberResponses: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        status: { type: String, enum: ['ACCEPTED', 'DECLINED'], default: 'ACCEPTED' },
        respondedAt: { type: Date, default: null },
      },
    ],
    purpose: {
      type: String,
      trim: true,
      default: 'Tự học / Thảo luận môn học',
    },
    status: {
      type: String,
      enum: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'CANCELLED_BY_SYSTEM', 'NO_SHOW'],
      default: 'CONFIRMED',
      index: true,
    },
    checkedInParticipants: {
      type: [checkinEntrySchema],
      default: [],
    },
    checkedInAt: {
      type: Date,
      default: null,
    },
    checkedOutAt: {
      type: Date,
      default: null,
    },
    relocatedFromSpaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'StudySpace',
      default: null,
    },
    cancelReason: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

// Automatically build deduplicated participantIds = [hostUserId, ...memberUserIds] before validation
spaceBookingSchema.pre('validate', function syncParticipants(next) {
  const uniqueMap = new Map();
  if (this.hostUserId) {
    uniqueMap.set(String(this.hostUserId), this.hostUserId);
  }
  if (Array.isArray(this.memberUserIds)) {
    for (const memberId of this.memberUserIds) {
      if (memberId) {
        uniqueMap.set(String(memberId), memberId);
      }
    }
  }
  this.participantIds = Array.from(uniqueMap.values());
  next();
});

// Storage-engine guard 1: One space cannot have two active bookings in the same date + shift
spaceBookingSchema.index(
  { spaceId: 1, bookingDate: 1, shiftId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['CONFIRMED', 'CHECKED_IN'] } },
  }
);

// Storage-engine guard 2: No user (host OR invited member) can appear in two active bookings in the same date + shift
spaceBookingSchema.index(
  { participantIds: 1, bookingDate: 1, shiftId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['CONFIRMED', 'CHECKED_IN'] } },
  }
);

module.exports = mongoose.model('SpaceBooking', spaceBookingSchema);
