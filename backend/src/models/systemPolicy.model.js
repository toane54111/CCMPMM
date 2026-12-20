const mongoose = require('mongoose');

const holidaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true }, // YYYY-MM-DD
    name: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const systemPolicySchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'DEFAULT_POLICY',
      unique: true,
      immutable: true,
    },
    // Loan rules
    maxBorrowBooksStudent: { type: Number, default: 5, min: 1 },
    loanDurationDaysStudent: { type: Number, default: 14, min: 1 },
    maxRenewals: { type: Number, default: 2, min: 0 },
    finePerDay: { type: Number, default: 5000, min: 0 },
    fineCapPercent: { type: Number, default: 100, min: 10, max: 300 },
    maxUnpaidFineAllowed: { type: Number, default: 50000, min: 0 },
    damagedFinePercent: { type: Number, default: 50, min: 10, max: 100 },
    lostFinePercent: { type: Number, default: 100, min: 50, max: 200 },

    // Library schedule
    openingTime: { type: String, default: '07:30' },
    closingTime: { type: String, default: '20:30' },
    closedWeekdays: { type: [Number], default: [0] }, // 0 = Sunday
    holidays: { type: [holidaySchema], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SystemPolicy', systemPolicySchema);
