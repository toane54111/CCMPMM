const mongoose = require('mongoose');

const shiftTemplateSchema = new mongoose.Schema(
  {
    shiftCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    startTime: {
      type: String,
      required: true, // "HH:mm" e.g. "07:30"
    },
    endTime: {
      type: String,
      required: true, // "HH:mm" e.g. "09:30"
    },
    order: {
      type: Number,
      required: true,
      default: 1,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('ShiftTemplate', shiftTemplateSchema);
