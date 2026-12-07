'use strict';

const mongoose = require('mongoose');
const { EVENT_KEYS } = require('./portCall.logic');

// New tracking (docs/tracking/tracking.md, 2026-12-07): one document per port call of a voyage (voyageId + legKey, the
// stable key of the entry in Voyage.portCalls; a record whose leg was removed from the voyage is simply not shown). It holds the 14 timestamps, cargo moves, bunker ROB and the off-hire / delay events.
// Costs are never stored: they are computed from these facts and the vessel profile (portCall.logic.js).
const spanSchema = new mongoose.Schema({
  from:   { type: Date, required: true },
  to:     { type: Date, required: true },
  reason: { type: String, trim: true, default: null, maxlength: 300 },
  addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { _id: true, timestamps: { createdAt: true, updatedAt: false } });

const eventsShape = Object.fromEntries(EVENT_KEYS.map((k) => [k, { type: Date, default: null }]));
const robShape = { vlsfo: { type: Number, min: 0, default: null }, mgo: { type: Number, min: 0, default: null }, freshwater: { type: Number, min: 0, default: null } };

const portCallSchema = new mongoose.Schema(
  {
    voyageId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Voyage', required: true },
    roundId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Round',  required: true },
    vesselId:  { type: mongoose.Schema.Types.ObjectId, ref: 'Vessel', required: true },
    portId:    { type: mongoose.Schema.Types.ObjectId, ref: 'Port',   required: true },
    legKey:    { type: String, required: true },   // the stable key of the voyage port call (survives port list edits)
    events:    { type: new mongoose.Schema(eventsShape, { _id: false }), default: () => ({}) },
    moves:     { type: new mongoose.Schema({ discharge: { type: Number, min: 0, default: 0 }, load: { type: Number, min: 0, default: 0 }, shift: { type: Number, min: 0, default: 0 } }, { _id: false }), default: () => ({}) },
    deductibleDelayHours: { type: Number, min: 0, default: 0 },
    terminalSlaMph:       { type: Number, min: 0, default: null },
    arrivalRob:   { type: new mongoose.Schema(robShape, { _id: false }), default: () => ({}) },
    departureRob: { type: new mongoose.Schema(robShape, { _id: false }), default: () => ({}) },
    draft:        { type: new mongoose.Schema({ fore: { type: Number, min: 0, default: null }, aft: { type: Number, min: 0, default: null } }, { _id: false }), default: () => ({}) },
    anchorageState: { type: String, trim: true, default: null, maxlength: 40 },
    remarks:    { type: String, trim: true, default: null, maxlength: 1000 },
    offHire:    { type: [spanSchema], default: [] },   // vessel-side breakdowns: deducted from the hire statement
    delays:     { type: [spanSchema], default: [] },   // port stoppages (crane breakdown, waiting for trucks, weather)
    createdBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy:  { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

portCallSchema.index({ voyageId: 1, legKey: 1 }, { unique: true }); // also serves "port calls of a voyage"
portCallSchema.index({ vesselId: 1 });

module.exports = mongoose.model('PortCall', portCallSchema);
