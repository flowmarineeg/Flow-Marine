'use strict';

const mongoose = require('mongoose');
const { BUNKER_STATUS, BUNKER_UNITS } = require('./bunker.logic');

// Master data: one bunker item of a category, e.g. "VLSFO" under "Fuel Oil" (sprint bunkers-masterdata-2026-12-03).
const bunkerTypeSchema = new mongoose.Schema(
  {
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'BunkerCategory', required: true },
    name:       { type: String, required: true, trim: true, maxlength: 80 },
    key:        { type: String, required: true }, // nameKey(name), unique within the category (index below)
    unit:       { type: String, enum: BUNKER_UNITS, required: true },
    sortOrder:  { type: Number, default: 0 },
    status:     { type: String, enum: BUNKER_STATUS, default: 'Active' },
    createdBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

// one compound index (no single-field duplicate): unique name per category, also serves "items of a category"
bunkerTypeSchema.index({ categoryId: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('BunkerType', bunkerTypeSchema);
