'use strict';

// Bookings page summaries. Three levels share one source of totals (totalsByVoyage), so every number adds up to the
// rows one level down and to the booking lists:
//   voyageSummary  one row per voyage that has bookings of the chosen kind (round, voyage, bookings, freight, TEU)
//   roundSummary   one row per round of a vessel (vessel-first navigation, Sprint C1)
//   vesselSummary  one row per vessel with open rounds (vessel-first navigation, Sprint C1)
// Same filters and partner scoping as the lists, so a row's totals match what opening it shows.
const mongoose = require('mongoose');
const Booking = require('./booking.model');
const ManualBooking = require('./manualBooking.model');
const Voyage = require('../voyages/voyage.model');
const Round = require('../rounds/round.model');
const Vessel = require('../vessels/vessel.model');
const ContainerType = require('../containerTypes/containerType.model');
const { escapeRegex } = require('../../utils/escapeRegex');
const { parsePaging } = require('../locations/paging.logic');
const {
  TABS, summariseEstimated, summariseOperational, summariseByStatus, sortRows,
  roundStatusesFor, parseIncludeClosed, wantsZeroRows, rollupRounds, rollupVessels, rollupVoyages,
} = require('./bookingSummary.logic');
const Port = require('../locations/port.model');
const { parseLifecycle, isCurrentRound, isCurrentVoyage, roundLifecycleQuery, bookingLifecycleQuery } = require('../../utils/lifecycle.logic');

const idOrNull = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  if (!mongoose.isValidObjectId(String(v))) throw { status: 400, message: `Invalid ${label}` };
  return String(v);
};

const assertTab = (params) => {
  const tab = String(params.tab || '');
  if (!TABS.includes(tab)) throw { status: 400, message: `tab must be one of: ${TABS.join(', ')}` };
  return tab;
};

// The booking-level filters shared by every summary (same names and rules as the lists). Partner users are confined to
// their own partner label. `layer1` = ManualBooking (no container / shipper fields to search).
const bookingMatch = (params, scope, layer1, tab) => {
  const agentId = idOrNull(params.agentId, 'agent');
  const partnerId = idOrNull(params.partnerId, 'partner');
  const status = String(params.status || '');
  const search = String(params.search || '').trim();
  const match = {};
  if (agentId) match.agentId = new mongoose.Types.ObjectId(agentId);
  if (scope) match.partnerId = new mongoose.Types.ObjectId(scope); // a partner user only ever sees their own partner
  else if (partnerId) match.partnerId = new mongoose.Types.ObjectId(partnerId);
  if (status) match.status = status.includes(',') ? { $in: status.split(',').map((s) => s.trim()) } : status;
  if (tab === 'discharged') match.dischargeStatus = 'Discharged';
  if (tab === 'remaining') match.dischargeStatus = 'Remaining';
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    match.$or = layer1 ? [{ bookingNumber: rx }] : [{ bookingNumber: rx }, { shipper: rx }, { consignee: rx }, { containerNumber: rx }];
  }
  return { match, filters: { search, agentId: agentId || '', partnerId: partnerId || '', status } };
};

// Per-voyage totals Map(voyageId -> {bookings, totalFreight, totalTEU}) for a match: Layer 1 stored totalTEU,
// Layer 2 container size through teuResolver. The single source for the voyage, round and vessel summaries.
const totalsByVoyage = async (match, layer1) => {
  if (layer1) {
    return summariseEstimated(await ManualBooking.aggregate([
      { $match: match },
      { $group: { _id: '$voyageId', bookings: { $sum: 1 }, totalFreight: { $sum: '$totalFreight' }, totalTEU: { $sum: '$totalTEU' } } },
    ]));
  }
  const groups = (await Booking.aggregate([
    { $match: match },
    { $group: { _id: { voyageId: '$voyageId', containerTypeId: '$containerTypeId' }, count: { $sum: 1 }, freight: { $sum: '$totalFreight' } } },
  ])).map((g) => ({ voyageId: g._id.voyageId, containerTypeId: g._id.containerTypeId, count: g.count, freight: g.freight }));
  const types = await ContainerType.find({ _id: { $in: [...new Set(groups.map((g) => String(g.containerTypeId)))] } }).select('size').lean();
  return summariseOperational(groups, new Map(types.map((t) => [String(t._id), t.size])));
};

const voyageSummary = async (params = {}, scope = null) => {
  const tab = assertTab(params);
  const roundId = idOrNull(params.roundId, 'round');
  const layer1 = tab === 'estimated';

  const { match } = bookingMatch(params, scope, layer1, tab);
  if (roundId) match.voyageId = { $in: await Voyage.find({ roundId }).distinct('_id') };

  const totals = await totalsByVoyage(match, layer1);

  const voyages = await Voyage.find({ _id: { $in: [...totals.keys()] } })
    .select('voyageNumber voyageName direction status roundId')
    .populate('roundId', 'roundNumber roundName startDate')
    .lean();
  const rows = sortRows(voyages.map((v) => ({
    voyageId: v._id,
    voyageNumber: v.voyageNumber,
    voyageName: v.voyageName || null,
    direction: v.direction || null,
    voyageStatus: v.status,
    roundId: v.roundId?._id || null,
    roundNumber: v.roundId?.roundNumber || null,
    roundName: v.roundId?.roundName || null,
    roundStart: v.roundId?.startDate || null,
    ...totals.get(String(v._id)),
  })));

  const { page, limit, skip } = parsePaging(params);
  return { data: rows.slice(skip, skip + limit), total: rows.length, page, limit };
};

// Round rows of a tab: the shared core of the vessel and round summaries. Rounds are the open ones (Planned / Active),
// plus Completed when includeClosed (default per tab, see parseIncludeClosed); Cancelled rounds never. With
// `lifecycle` (which replaces includeClosed): current = current rounds and their current voyages; history = every round
// (Cancelled too; a current round can hold history bookings). The booking condition is the same one the lists use, so
// the three levels add up. vesselId / roundId narrow the rounds. Totals come from totalsByVoyage over the voyages of exactly those rounds.
const roundRowsOf = async (params, scope, { vesselId = null, roundId = null } = {}) => {
  const tab = assertTab(params);
  const layer1 = tab === 'estimated';
  const side = parseLifecycle(params.lifecycle);
  const includeClosed = side ? undefined : parseIncludeClosed(params.includeClosed, tab);

  const { match, filters } = bookingMatch(params, scope, layer1, tab);
  let roundQuery = { status: { $in: roundStatusesFor(includeClosed) } };
  if (side) roundQuery = side === 'current' ? roundLifecycleQuery('current') : {};
  if (vesselId) roundQuery.vesselId = vesselId;
  if (roundId) roundQuery._id = roundId;
  const rounds = await Round.find(roundQuery).select('vesselId roundNumber roundName status closeStatus startDate').lean();
  let voyages = await Voyage.find({ roundId: { $in: rounds.map((r) => r._id) } })
    .select('roundId status voyageNumber voyageName direction etd eta polId podId').lean();
  let currentVoyages = [];
  if (side) {
    const currentRounds = new Map(rounds.filter(isCurrentRound).map((r) => [String(r._id), r]));
    currentVoyages = voyages.filter((v) => isCurrentVoyage(v, currentRounds.get(String(v.roundId))));
    if (side === 'current') voyages = currentVoyages;
  }
  match.voyageId = { $in: voyages.map((v) => v._id) };
  if (side) match.$and = [bookingLifecycleQuery(side, currentVoyages.map((v) => v._id))];

  const totals = await totalsByVoyage(match, layer1);
  const zeroRows = side !== 'history' && wantsZeroRows(tab, { scoped: !!scope, ...filters });
  const roundRows = rollupRounds({ rounds, voyages, totals, zeroRows, countOnlyWithRows: side === 'history' });

  const vessels = await Vessel.find({ _id: { $in: [...new Set(roundRows.map((r) => String(r.vesselId)))] } }).select('vesselCode vesselName').lean();
  // rounds / voyages / totals / zeroRows also go back so the voyage rows use exactly the same set (vesselVoyages)
  return { roundRows, vessels: new Map(vessels.map((v) => [String(v._id), v])), includeClosed, rounds, voyages, totals, zeroRows };
};

/** Bookings page, level 1: one row per vessel (rounds, voyages, bookings, total TEU, total freight). */
const vesselSummary = async (params = {}, scope = null) => {
  const { roundRows, vessels, includeClosed } = await roundRowsOf(params, scope);
  const rows = rollupVessels(roundRows, vessels);
  const { page, limit, skip } = parsePaging(params);
  return { data: rows.slice(skip, skip + limit), total: rows.length, page, limit, includeClosed };
};

/** Bookings page, level 2: one row per round of a vessel (or of one round, for a deep link). */
const roundSummary = async (params = {}, scope = null) => {
  const vesselId = idOrNull(params.vesselId, 'vessel');
  const roundId = idOrNull(params.roundId, 'round');
  if (!vesselId && !roundId) throw { status: 400, message: 'vesselId or roundId is required' };
  const { roundRows, vessels, includeClosed } = await roundRowsOf(params, scope, { vesselId, roundId });
  const rows = roundRows.map((r) => {
    const v = vessels.get(String(r.vesselId));
    return { ...r, vesselCode: v?.vesselCode || null, vesselName: v?.vesselName || null };
  });
  const { page, limit, skip } = parsePaging(params);
  return { data: rows.slice(skip, skip + limit), total: rows.length, page, limit, includeClosed };
};

/**
 * Bookings page, level 2 (2026-12-03, owner: vessel -> its active voyages -> booking rows): one row per voyage of a
 * vessel, from the same voyage set and totals as vesselSummary (so the vessel row = the sum of these rows). With
 * lifecycle=current: Scheduled / Departed / In Transit / Arrived voyages of the vessel's current rounds (Estimated /
 * Operational also with 0 bookings); history: the voyages that hold history rows.
 */
const vesselVoyages = async (params = {}, scope = null) => {
  const vesselId = idOrNull(params.vesselId, 'vessel');
  if (!vesselId) throw { status: 400, message: 'vesselId is required' };
  const { rounds, voyages, totals, zeroRows, includeClosed } = await roundRowsOf(params, scope, { vesselId });
  const rows = rollupVoyages({ voyages, rounds, totals, zeroRows });
  const portIds = [...new Set(rows.flatMap((r) => [r.polId, r.podId]).filter(Boolean).map(String))];
  const ports = new Map((await Port.find({ _id: { $in: portIds } }).select('name code').lean()).map((p) => [String(p._id), p]));
  const named = rows.map((r) => {
    const pol = ports.get(String(r.polId)); const pod = ports.get(String(r.podId));
    return { ...r, polCode: pol?.code || null, polName: pol?.name || null, podCode: pod?.code || null, podName: pod?.name || null };
  });
  const v = await Vessel.findById(vesselId).select('vesselCode vesselName').lean();
  const { page, limit, skip } = parsePaging(params);
  return {
    data: named.slice(skip, skip + limit), total: named.length, page, limit, includeClosed,
    vessel: v ? { vesselId: v._id, vesselCode: v.vesselCode, vesselName: v.vesselName } : null,
  };
};

/**
 * One voyage, both layers, per status: { estimated: {Pending:{bookings,freight,teu},...}, operational: {...}, allocation: {...} }.
 * `allocation` = the Layer 1 rows of kind Allocation (a part of `estimated`, never added to it): the "of which allocation" line.
 * Same collections and TEU rule as voyageSummary (Layer 1 stored totalTEU; Layer 2 container size through teuResolver).
 */
const voyageStatusTotals = async (voyageId) => {
  const vid = new mongoose.Types.ObjectId(String(voyageId));
  const l1 = await ManualBooking.aggregate([
    { $match: { voyageId: vid } },
    { $group: { _id: '$status', bookings: { $sum: 1 }, totalFreight: { $sum: '$totalFreight' }, totalTEU: { $sum: '$totalTEU' } } },
  ]);
  const alloc = await ManualBooking.aggregate([
    { $match: { voyageId: vid, kind: 'Allocation' } },
    { $group: { _id: '$status', bookings: { $sum: 1 }, totalFreight: { $sum: '$totalFreight' }, totalTEU: { $sum: '$totalTEU' } } },
  ]);
  const l2 = (await Booking.aggregate([
    { $match: { voyageId: vid } },
    { $group: { _id: { status: '$status', containerTypeId: '$containerTypeId' }, count: { $sum: 1 }, freight: { $sum: '$totalFreight' } } },
  ])).map((g) => ({ status: g._id.status, containerTypeId: g._id.containerTypeId, count: g.count, freight: g.freight }));
  const types = await ContainerType.find({ _id: { $in: [...new Set(l2.map((g) => String(g.containerTypeId)))] } }).select('size').lean();
  return {
    estimated: summariseByStatus(l1, 1),
    allocation: summariseByStatus(alloc, 1),
    operational: summariseByStatus(l2, 2, new Map(types.map((t) => [String(t._id), t.size]))),
  };
};

/**
 * Operations / History overview (2026-12-07): per vessel, how many Estimated bookings (Layer 1) and Final bookings
 * (Layer 2, status Final Loading only, the revenue rule) sit on its current or history side. Same lifecycle condition as
 * the lists and the summaries, so the numbers match the Bookings tab. Returns Map(vesselId -> { estimated, final }).
 */
const vesselBookingCounts = async (vesselIds, side) => {
  const out = new Map((vesselIds || []).map((id) => [String(id), { estimated: 0, final: 0 }]));
  if (!out.size) return out;
  const rounds = await Round.find({ vesselId: { $in: [...out.keys()] } }).select('vesselId status closeStatus').lean();
  const roundById = new Map(rounds.map((r) => [String(r._id), r]));
  const voyages = await Voyage.find({ roundId: { $in: rounds.map((r) => r._id) } }).select('roundId status').lean();
  const currentIds = voyages.filter((v) => isCurrentVoyage(v, roundById.get(String(v.roundId)))).map((v) => v._id);
  const vesselOf = new Map(voyages.map((v) => [String(v._id), String(roundById.get(String(v.roundId)).vesselId)]));
  const base = { voyageId: { $in: voyages.map((v) => v._id) }, $and: [bookingLifecycleQuery(side, currentIds)] };
  const group = [{ $group: { _id: '$voyageId', n: { $sum: 1 } } }];
  const [l1, l2] = await Promise.all([
    ManualBooking.aggregate([{ $match: base }, ...group]),
    Booking.aggregate([{ $match: { ...base, status: 'Final Loading' } }, ...group]),
  ]);
  for (const g of l1) out.get(vesselOf.get(String(g._id))).estimated += g.n;
  for (const g of l2) out.get(vesselOf.get(String(g._id))).final += g.n;
  return out;
};

module.exports = { voyageSummary, vesselSummary, roundSummary, vesselVoyages, voyageStatusTotals, vesselBookingCounts };
