'use strict';

// New tracking (docs/tracking/tracking.md, 2026-12-07). Port calls of a vessel's voyages: the 14 timestamps, moves, ROB,
// off-hire and delay events, and the figures computed from them (portCall.logic.js). Read side = the vessel's hub tab
// (current or history); write side = one port call at a time. Every write checks the round lock (409 ROUND_CLOSED).
const mongoose = require('mongoose');
const PortCall = require('./portCall.model');
const Voyage = require('../voyages/voyage.model');
const Round = require('../rounds/round.model');
const Vessel = require('../vessels/vessel.model');
const lock = require('../rounds/roundLock');
const AppError = require('../../utils/AppError');
const L = require('./portCall.logic');
const { parseLifecycle, isCurrentRound, voyageLifecycleQuery } = require('../../utils/lifecycle.logic');

const oid = (id, label) => {
  if (!mongoose.isValidObjectId(String(id))) throw new AppError(400, `Invalid ${label}`, 'INVALID_ID');
  return String(id);
};
const bad = (e) => (e instanceof TypeError ? new AppError(400, e.message, 'VALIDATION') : e);

const VESSEL_FIELDS = 'vesselCode vesselName capacity defaultDailyHireRateMinor consumptionSeaMtDay consumptionPortIdleMtDay consumptionPortWorkingMtDay bunkerPriceMinorPerMt';

const profileView = (vessel) => {
  const p = L.profileOf(vessel);
  return { ...p, priceUsdPerMt: p.priceMinorPerMt == null ? null : p.priceMinorPerMt / 100 };
};

// The stored fields of one call plus the computed figures. `voyageCall` = the voyage's own port entry (name, plan).
const callView = (voyageCall, index, stored, profile, now) => {
  const s = stored ? (stored.toObject ? stored.toObject() : stored) : null;
  const base = s || { events: {}, moves: {}, offHire: [], delays: [] };
  return {
    callIndex: index,
    portId: voyageCall.portId?._id || voyageCall.portId,
    portName: voyageCall.portName || voyageCall.portId?.name || null,
    portCode: voyageCall.portCode || voyageCall.portId?.code || null,
    legKey: voyageCall.legKey || null,
    planEta: voyageCall.eta || null,
    planEtd: voyageCall.etd || null,
    recorded: !!s,
    events: base.events || {},
    moves: L.movesOf(base.moves),
    deductibleDelayHours: base.deductibleDelayHours || 0,
    terminalSlaMph: base.terminalSlaMph ?? null,
    arrivalRob: base.arrivalRob || {},
    departureRob: base.departureRob || {},
    draft: base.draft || {},
    anchorageState: base.anchorageState || null,
    remarks: base.remarks || null,
    offHire: base.offHire || [],
    delays: base.delays || [],
    ...L.computeCall(base, profile, now),
  };
};

/**
 * GET /tracking/vessel/:vesselId?lifecycle=current|history — the vessel's voyages (open ones, or finished ones) with every
 * port call and its figures, the cost profile and the open alerts.
 */
const vesselTracking = async (vesselId, params = {}, now = new Date()) => {
  const id = oid(vesselId, 'vessel');
  const side = parseLifecycle(params.lifecycle) || 'current';
  const vessel = await Vessel.findById(id).select(VESSEL_FIELDS).lean();
  if (!vessel) throw new AppError(404, 'Vessel not found', 'NOT_FOUND');
  const profile = L.profileOf(vessel);

  const rounds = await Round.find({ vesselId: id }).select('roundNumber roundName status closeStatus').lean();
  const currentIds = rounds.filter(isCurrentRound).map((r) => r._id);
  const roundById = new Map(rounds.map((r) => [String(r._id), r]));
  const voyages = await Voyage.find({ $and: [{ roundId: { $in: rounds.map((r) => r._id) } }, voyageLifecycleQuery(side, currentIds)] })
    .select('voyageNumber voyageName direction status roundId sequence portCalls')
    .populate('portCalls.portId', 'name code')
    .sort({ roundId: 1, sequence: 1 }).lean();
  const stored = await PortCall.find({ voyageId: { $in: voyages.map((v) => v._id) } }).lean();
  const storedBy = new Map(stored.map((s) => [`${s.voyageId}:${s.legKey}`, s]));

  const alerts = [];
  const out = voyages.map((v) => {
    const r = roundById.get(String(v.roundId)) || {};
    const calls = (v.portCalls || []).map((c, i) => {
      const view = callView(c, i, storedBy.get(`${v._id}:${c.legKey}`), profile, now);
      if (view.alert) alerts.push({ voyageId: v._id, voyageNumber: v.voyageNumber, callIndex: i, portName: view.portName, ...view.alert, waiting: view.waiting });
      return view;
    });
    return {
      voyageId: v._id, voyageNumber: v.voyageNumber, voyageName: v.voyageName || null, direction: v.direction || null,
      status: v.status, roundId: v.roundId, roundNumber: r.roundNumber || null, roundName: r.roundName || null, roundStatus: r.status || null,
      calls,
    };
  });
  return {
    vessel: { _id: vessel._id, vesselCode: vessel.vesselCode, vesselName: vessel.vesselName, profile: profileView(vessel) },
    voyages: out,
    alerts,
  };
};

const loadCall = async (voyageId, callIndex) => {
  const vid = oid(voyageId, 'voyage');
  const idx = Number(callIndex);
  const voyage = await Voyage.findById(vid).select('roundId status portCalls').lean();
  if (!voyage) throw new AppError(404, 'Voyage not found', 'NOT_FOUND');
  if (!Number.isInteger(idx) || idx < 0 || idx >= (voyage.portCalls || []).length) throw new AppError(400, 'This voyage has no such port call', 'INVALID_CALL');
  if (voyage.status === 'Cancelled') throw new AppError(409, 'A cancelled voyage cannot be tracked', 'VOYAGE_CANCELLED');
  await lock.assertVoyageRoundOpen(vid);
  const round = await Round.findById(voyage.roundId).select('vesselId').lean();
  return { voyage, idx, round, port: voyage.portCalls[idx], legKey: voyage.portCalls[idx].legKey };
};

const orBlank = async (voyageId, legKey, voyage, round, port, userId) => (
  (await PortCall.findOne({ voyageId, legKey })) ||
  new PortCall({ voyageId, roundId: voyage.roundId, vesselId: round.vesselId, portId: port.portId, legKey, createdBy: userId })
);

/** PUT /tracking/voyage/:voyageId/calls/:callIndex — set timestamps / moves / ROB / remarks (only the sent fields change). */
const saveCall = async (voyageId, callIndex, body, userId) => {
  const { voyage, round, port, legKey } = await loadCall(voyageId, callIndex);
  let patch;
  try { patch = L.cleanPatch(body); } catch (e) { throw bad(e); }
  const doc = await orBlank(voyageId, legKey, voyage, round, port, userId);
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'events') { for (const [ek, ev] of Object.entries(v)) doc.events[ek] = ev; continue; }
    if (['moves', 'arrivalRob', 'departureRob', 'draft'].includes(k)) { for (const [sk, sv] of Object.entries(v)) doc[k][sk] = sv; continue; }
    doc[k] = v;
  }
  const errors = L.orderErrors(doc.events.toObject ? doc.events.toObject() : doc.events);
  if (errors.length) throw new AppError(400, errors.join('; '), 'EVENT_ORDER');
  doc.updatedBy = userId;
  try { await doc.save(); } catch (e) {
    // A double submit of the first entry: the other request created the record, so say so instead of a 500.
    if (e && e.code === 11000) throw new AppError(409, 'This port call was just saved by another request; reload and try again', 'PORT_CALL_CONFLICT');
    throw e;
  }
  return doc;
};

/** POST /tracking/voyage/:voyageId/calls/:callIndex/(off-hire|delays) — add one event (from, to, reason). */
const addSpan = async (kind, voyageId, callIndex, body, userId) => {
  const { voyage, round, port, legKey } = await loadCall(voyageId, callIndex);
  let span;
  try { span = L.cleanSpan(body, kind === 'offHire' ? 'Off-hire event' : 'Delay'); } catch (e) { throw bad(e); }
  const doc = await orBlank(voyageId, legKey, voyage, round, port, userId);
  doc[kind].push({ ...span, addedBy: userId });
  doc.updatedBy = userId;
  await doc.save();
  return doc;
};

/** DELETE /tracking/voyage/:voyageId/calls/:callIndex/(off-hire|delays)/:spanId */
const removeSpan = async (kind, voyageId, callIndex, spanId, userId) => {
  const { legKey } = await loadCall(voyageId, callIndex);
  const doc = await PortCall.findOne({ voyageId, legKey });
  const item = doc && doc[kind].id(oid(spanId, 'event'));
  if (!item) throw new AppError(404, 'Event not found', 'NOT_FOUND');
  item.deleteOne();
  doc.updatedBy = userId;
  await doc.save();
  return doc;
};

/** PUT /tracking/vessel/:vesselId/bunker-price { priceUsdPerMt } — USD per MT, stored as integer cents. */
const setBunkerPrice = async (vesselId, body, userId) => {
  const id = oid(vesselId, 'vessel');
  let minor;
  try { minor = L.priceToMinor(body.priceUsdPerMt); } catch (e) { throw bad(e); }
  const v = await Vessel.findByIdAndUpdate(id, { $set: { bunkerPriceMinorPerMt: minor, updatedBy: userId } }, { new: true }).select(VESSEL_FIELDS).lean();
  if (!v) throw new AppError(404, 'Vessel not found', 'NOT_FOUND');
  return profileView(v);
};

module.exports = { vesselTracking, saveCall, addSpan, removeSpan, setBunkerPrice, callView };
