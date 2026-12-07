'use strict';

// Voyages page, vessel level (sprint vessel-first-navigation, Sprint B). Read-only. Level 1 = the vessels that have an
// open round with an open voyage; level 2 = one vessel's open rounds and voyages. TEU and percentages come from the
// capacity engine (computeRoundCapacity), never recomputed here.
const mongoose = require('mongoose');
const Round = require('../rounds/round.model');
const Voyage = require('./voyage.model');
const Vessel = require('../vessels/vessel.model');
const { computeRoundCapacity } = require('../capacity/capacity.service');
const { escapeRegex } = require('../../utils/escapeRegex');
const { parsePaging } = require('../locations/paging.logic');
const logic = require('./vesselOverview.logic');
const { parseLifecycle, isCurrentRound, roundLifecycleQuery, voyageLifecycleQuery } = require('../../utils/lifecycle.logic');
const { vesselBookingCounts } = require('../bookings/bookingSummary.service');

const HISTORY_ROUNDS_PER_PAGE = 10;
const VOYAGE_FIELDS = 'roundId voyageNumber voyageName direction status sequence polId podId etd eta atd ata';

const openRoundsWithVoyages = async (roundFilter) => {
  const rounds = await Round.find({ ...roundFilter, ...roundLifecycleQuery('current') })
    .select('vesselId roundNumber roundName status startDate endDate').lean();
  if (!rounds.length) return { rounds: [], voyagesByRound: new Map() };
  const voyages = await Voyage.find({ roundId: { $in: rounds.map((r) => r._id) }, status: { $in: logic.OPEN_VOYAGE_STATUSES } })
    .select(VOYAGE_FIELDS)
    .populate('polId', 'name code').populate('podId', 'name code')
    .lean();
  const voyagesByRound = new Map();
  for (const v of voyages) {
    const k = String(v.roundId);
    if (!voyagesByRound.has(k)) voyagesByRound.set(k, []);
    voyagesByRound.get(k).push(v);
  }
  // 2026-12-07 (owner D2): every Planned / Active round counts, also one with no open voyage yet
  return { rounds, voyagesByRound };
};

// Capacity rows of the given rounds (cached 60 s by the engine): Map(roundId -> Map(voyageId -> row)).
const capacityRows = async (rounds) => {
  const out = new Map();
  await Promise.all(rounds.map(async (r) => {
    const cap = await computeRoundCapacity(r._id);
    out.set(String(r._id), new Map((cap.voyages || []).map((row) => [String(row.voyageId), row])));
  }));
  return out;
};

const blocksOf = (rounds, voyagesByRound, capByRound) =>
  rounds.map((r) => logic.roundBlock(r, voyagesByRound.get(String(r._id)) || [], capByRound.get(String(r._id)) || new Map()));

const findVessels = (vesselIds, search) => {
  const vq = { _id: { $in: vesselIds } };
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    vq.$or = [{ vesselName: rx }, { vesselCode: rx }];
  }
  return Vessel.find(vq).select('vesselCode vesselName capacity').sort({ vesselName: 1, _id: 1 }).lean();
};

const vesselIdsOf = (rounds) => [...new Set(rounds.map((r) => String(r.vesselId)))];

// History voyages of the rounds matching roundFilter, grouped by round; rounds without a history voyage are dropped.
// A current round is kept when it has a Completed or Cancelled voyage.
const historyRoundsWithVoyages = async (roundFilter, { populatePorts = false } = {}) => {
  const rounds = await Round.find(roundFilter).select('vesselId roundNumber roundName status closeStatus startDate endDate').lean();
  const currentIds = rounds.filter(isCurrentRound).map((r) => r._id);
  const query = Voyage.find({ $and: [{ roundId: { $in: rounds.map((r) => r._id) } }, voyageLifecycleQuery('history', currentIds)] })
    .select(VOYAGE_FIELDS);
  if (populatePorts) query.populate('polId', 'name code').populate('podId', 'name code');
  const voyagesByRound = new Map();
  for (const v of await query.lean()) {
    const k = String(v.roundId);
    if (!voyagesByRound.has(k)) voyagesByRound.set(k, []);
    voyagesByRound.get(k).push(v);
  }
  return { rounds: rounds.filter((r) => voyagesByRound.has(String(r._id))), voyagesByRound };
};

// History level 1: counts only, so the capacity engine is not run over all of history.
const historyVesselList = async (params, search) => {
  const { rounds, voyagesByRound } = await historyRoundsWithVoyages({});
  const vessels = await findVessels(vesselIdsOf(rounds), search);
  const { page, limit, skip } = parsePaging(params);
  const all = vessels.map((v) => {
    const own = rounds.filter((r) => String(r.vesselId) === String(v._id));
    return {
      vesselId: v._id, vesselCode: v.vesselCode, vesselName: v.vesselName, rounds: own.length,
      ...logic.historyCounts(own.flatMap((r) => voyagesByRound.get(String(r._id)))),
    };
  });
  const pageRows = all.slice(skip, skip + limit);
  const counts = await vesselBookingCounts(pageRows.map((r) => r.vesselId), 'history');
  const data = pageRows.map((r) => ({ ...r, estimatedBookings: counts.get(String(r.vesselId)).estimated, finalBookings: counts.get(String(r.vesselId)).final }));
  return { data, total: vessels.length, page, limit, summary: logic.historySummary(all) };
};

// History level 2: the vessel's rounds, newest first, paged; TEU comes from the engine for the rounds on the page.
const historyVesselDetail = async (vesselId, params) => {
  const { rounds, voyagesByRound } = await historyRoundsWithVoyages({ vesselId }, { populatePorts: true });
  const { page, limit, skip } = parsePaging({ page: params.page, limit: params.limit || HISTORY_ROUNDS_PER_PAGE });
  const pageRounds = logic.orderHistoryRounds(rounds).slice(skip, skip + limit);
  const capByRound = await capacityRows(pageRounds);
  const counts = logic.historyCounts(rounds.flatMap((r) => voyagesByRound.get(String(r._id))));
  return {
    totals: { rounds: rounds.length, ...counts },
    rounds: pageRounds.map((r) => logic.historyBlock(r, voyagesByRound.get(String(r._id)), capByRound.get(String(r._id)) || new Map())),
    paging: { total: rounds.length, page, limit },
  };
};

/** Level 1: GET /voyages/vessel-overview?lifecycle=&search=&page=&limit= (lifecycle defaults to current) */
const vesselList = async (params = {}) => {
  const side = parseLifecycle(params.lifecycle) || 'current';
  const search = String(params.search || '').trim();
  if (side === 'history') return historyVesselList(params, search);

  const { rounds, voyagesByRound } = await openRoundsWithVoyages({});
  const vessels = await findVessels(vesselIdsOf(rounds), search);

  const { page, limit, skip } = parsePaging(params);
  const pageVessels = vessels.slice(skip, skip + limit);
  const pageIds = new Set(pageVessels.map((v) => String(v._id)));
  const pageRounds = rounds.filter((r) => pageIds.has(String(r.vesselId)));
  const capByRound = await capacityRows(pageRounds);

  const workOf = (v) => {
    const own = rounds.filter((r) => String(r.vesselId) === String(v._id));
    return logic.workCounts(own, own.flatMap((r) => voyagesByRound.get(String(r._id)) || []));
  };
  const bookingCounts = await vesselBookingCounts(pageVessels.map((v) => v._id), 'current');
  const data = pageVessels.map((v) => {
    const own = pageRounds.filter((r) => String(r.vesselId) === String(v._id));
    const b = bookingCounts.get(String(v._id));
    return logic.vesselRow(v, blocksOf(own, voyagesByRound, capByRound), { ...workOf(v), estimatedBookings: b.estimated, finalBookings: b.final });
  });
  return { data, total: vessels.length, page, limit, summary: logic.overviewSummary(vessels.map(workOf)) };
};

/** Level 2: GET /voyages/vessel-overview/:vesselId?lifecycle=&page=&limit= */
const vesselDetail = async (vesselId, params = {}) => {
  const side = parseLifecycle(params.lifecycle) || 'current';
  if (!mongoose.isValidObjectId(String(vesselId))) throw { status: 400, message: 'Invalid vessel' };
  const vessel = await Vessel.findById(vesselId).select('vesselCode vesselName capacity').lean();
  if (!vessel) throw { status: 404, message: 'Vessel not found' };
  const head = { _id: vessel._id, vesselCode: vessel.vesselCode, vesselName: vessel.vesselName, capacity: vessel.capacity ?? null };
  if (side === 'history') return { vessel: head, ...(await historyVesselDetail(vessel._id, params)) };

  const { rounds, voyagesByRound } = await openRoundsWithVoyages({ vesselId: vessel._id });
  const capByRound = await capacityRows(rounds);
  const blocks = blocksOf(rounds, voyagesByRound, capByRound);
  const order = logic.orderRounds(blocks.map((b) => b.round));
  const ordered = order.map((r) => blocks.find((b) => String(b.round._id) === String(r._id)));
  const all = ordered.flatMap((b) => b.voyages);
  const b = (await vesselBookingCounts([vessel._id], 'current')).get(String(vessel._id));

  return {
    vessel: head,
    totals: { ...logic.totalsOf(all), openVoyages: all.length, openRounds: ordered.length, estimatedBookings: b.estimated, finalBookings: b.final },
    rounds: ordered,
  };
};

module.exports = { vesselList, vesselDetail };
