const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    studentCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['STUDENT', 'LECTURER', 'LIBRARIAN', 'ADMIN'],
      default: 'STUDENT',
      index: true,
    },
    department: {
      type: String,
      trim: true,
      default: 'Khoa Công nghệ Thông tin',
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUSPENDED'],
      default: 'ACTIVE',
      index: true,
    },
    reputationScore: {
      type: Number,
      default: 100,
      min: 0,
      max: 100,
    },
    bookingBanUntil: {
      type: Date,
      default: null,
    },
    unpaidFineTotal: {
      type: Number,
      default: 0,
      min: 0,
    },
    qrSecretSeed: {
      type: String,
      required: true,
    },
    reputationHistory: [
      {
        delta: { type: Number, required: true },
        reason: { type: String, required: true },
        createdAt: { type: Date, default: Date.now },
        actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      },
    ],
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
