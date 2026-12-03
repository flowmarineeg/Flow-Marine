'use strict';

const mongoose = require('mongoose');
const { BUNKER_STATUS } = require('./bunker.logic');

// Master data: a vessel bunker category, e.g. "Fuel Oil" (sprint bunkers-masterdata-2026-12-03).
const bunkerCategorySchema = new mongoose.Schema(
  {
    name:      { type: String, required: true, trim: true, maxlength: 80 },
    key:       { type: String, required: true, unique: true }, // nameKey(name): duplicates ignore case / spaces / punctuation
    sortOrder: { type: Number, default: 0 },
    status:    { type: String, enum: BUNKER_STATUS, default: 'Active' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model('BunkerCategory', bunkerCategorySchema);
