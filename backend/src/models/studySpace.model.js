const mongoose = require('mongoose');

const studySpaceSchema = new mongoose.Schema(
  {
    code: {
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
    type: {
      type: String,
      enum: ['INDIVIDUAL_SEAT', 'GROUP_ROOM'],
      required: true,
      index: true,
    },
    floor: {
      type: Number,
      required: true,
      index: true,
    },
    zone: {
      type: String,
      required: true,
      trim: true,
    },
    mapCoordinates: {
      x: { type: Number, required: true, default: 0 },
      y: { type: Number, required: true, default: 0 },
      width: { type: Number, required: true, default: 60 },
      height: { type: Number, required: true, default: 60 },
    },
    minCapacity: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    maxCapacity: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    amenities: {
      type: [String],
      default: [],
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'MAINTENANCE'],
      default: 'ACTIVE',
      index: true,
    },
    maintenanceReason: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('StudySpace', studySpaceSchema);
