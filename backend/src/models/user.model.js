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
      enum: ['READER', 'LIBRARIAN', 'ADMIN'],
      default: 'READER',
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
    cardExpiryDate: {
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
  },
  { timestamps: true }
);

module.exports = mongoose.model('User', userSchema);
