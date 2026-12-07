'use strict';

// Port call tracking, pure rules (no DB, no I/O). Source: docs/tracking/tracking.md (owner, 2026-12-07).
// One PortCall = one port of one voyage with its 14 timestamps, cargo moves, bunker ROB and off-hire / delay events.
// Money is integer minor units (USD cents), rounded once per figure with Math.round. Hours are decimals.

const HOUR = 3600000;

/** The 14 timestamps in the order of the port call lifecycle (the doc's "chronological table"). */
const EVENT_KEYS = Object.freeze([
  'etdLastPort', 'atdLastPort', 'etaNextPort', 'eosp', 'norTendered', 'etb', 'pobInbound', 'atb',
  'opsCommenced', 'opsCompleted', 'etdCurrentPort', 'pobOutbound', 'atdLastLine', 'cosp',
]);

/** Human labels (doc 2: Chronological Timestamps Table). */
const EVENT_LABELS = Object.freeze({
  etdLastPort: 'ETD (last port)', atdLastPort: 'ATD / COSP (last port)', etaNextPort: 'ETA (this port)',
  eosp: 'ATA / EOSP', norTendered: 'NOR tendered', etb: 'ETB', pobInbound: 'POB (inbound)', atb: 'ATB (all fast)',
  opsCommenced: 'Ops commenced', opsCompleted: 'Ops completed', etdCurrentPort: 'ETD (this port)',
  pobOutbound: 'POB (outbound)', atdLastLine: 'ATD (last line)', cosp: 'COSP (outward)',
});

/** Actual events that must never go backwards in time (estimates ETA / ETB / ETD are plans and are not ordered). */
const ACTUAL_ORDER = Object.freeze(['atdLastPort', 'eosp', 'norTendered', 'pobInbound', 'atb', 'opsCommenced', 'opsCompleted', 'pobOutbound', 'atdLastLine', 'cosp']);

/** Hours between two dates (decimal), null when either is missing / invalid. */
const hoursBetween = (from, to) => {
  const a = from ? new Date(from).getTime() : NaN;
  const b = to ? new Date(to).getTime() : NaN;
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return (b - a) / HOUR;
};

const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Order check of the actual events. Returns [] when fine, else messages like "ATB must not be before ATA / EOSP".
 * Only the events that are set are compared, each against the latest earlier actual that is set.
 */
const orderErrors = (events = {}) => {
  const errors = [];
  let prevKey = null;
  for (const key of ACTUAL_ORDER) {
    const at = events[key] ? new Date(events[key]).getTime() : NaN;
    if (Number.isNaN(at)) continue;
    if (prevKey && at < new Date(events[prevKey]).getTime()) errors.push(`${EVENT_LABELS[key]} must not be before ${EVENT_LABELS[prevKey]}`);
    else prevKey = key;
  }
  return errors;
};

/** Where the vessel is for this call: Not arrived | At Sea | At Anchorage | Alongside | Departed. */
const stageOf = (events = {}) => {
  if (events.atdLastLine || events.cosp) return 'Departed';
  if (events.atb) return 'Alongside';
  if (events.eosp) return 'At Anchorage';
  if (events.atdLastPort) return 'At Sea';
  return 'Not arrived';
};

/**
 * Waiting at anchorage (doc 3a): from EOSP until ATB, or until `now` while she has not berthed.
 * Returns null before EOSP. `ongoing` = the live ticker is running.
 */
const waitingOf = (events = {}, now = new Date()) => {
  if (!events.eosp) return null;
  // the wait ends at berthing, or at the first later event if she left without an ATB (never counts on for ever)
  const stop = events.atb || events.atdLastLine || events.cosp || null;
  const end = stop || now;
  const hours = Math.max(0, hoursBetween(events.eosp, end) ?? 0);
  return { hours: round2(hours), ongoing: !stop };
};

/**
 * Waiting cost (doc 3a): hire for the hours + idle bunkers for the hours.
 *   (hours / 24 x daily hire) + (hours / 24 x idle MT per day x bunker price)
 * Inputs in minor units (hire per day, price per MT). A missing input is listed in `missing` and its part is null;
 * the total is null when the hire is missing (fuel alone is not a total).
 */
const waitingCost = ({ hours, hireMinor, idleMtDay, priceMinorPerMt }) => {
  const h = num(hours);
  const missing = [];
  if (num(hireMinor) == null) missing.push('daily hire');
  if (num(idleMtDay) == null) missing.push('idle consumption');
  if (num(priceMinorPerMt) == null) missing.push('bunker price');
  if (h == null) return { hireMinor: null, fuelMinor: null, totalMinor: null, missing };
  const hire = num(hireMinor) == null ? null : Math.round((h / 24) * Number(hireMinor));
  const fuel = num(idleMtDay) == null || num(priceMinorPerMt) == null ? null : Math.round((h / 24) * Number(idleMtDay) * Number(priceMinorPerMt));
  return { hireMinor: hire, fuelMinor: fuel, totalMinor: hire == null ? null : hire + (fuel || 0), missing };
};

/** The red alert (doc 3a): waiting longer than the limit (default 12 h), or ETB later than ETA by more than the limit. */
const waitingAlert = ({ waiting, events = {}, limitHours = 12 }) => {
  const planned = hoursBetween(events.etaNextPort, events.etb);
  const live = waiting && waiting.ongoing && waiting.hours > limitHours;
  const expected = !events.eosp && planned != null && planned > limitHours;
  if (!live && !expected) return null;
  return live
    ? { level: 'red', kind: 'waiting', hours: waiting.hours, limitHours }
    : { level: 'amber', kind: 'expected', hours: round2(planned), limitHours };
};

const movesOf = (moves = {}) => {
  const d = Number(moves.discharge) || 0; const l = Number(moves.load) || 0; const s = Number(moves.shift) || 0;
  return { discharge: d, load: l, shift: s, total: d + l + s };
};

/**
 * Berth stay and crane productivity (doc 3b).
 *   gross = ATD(last line) - ATB;  net = Ops completed - Ops commenced - deductible delays;  BMPH = total moves / gross
 * Terminal SLA: planned hours = moves / SLA; delay = gross - planned (never negative); cost = delay / 24 x (hire + port daily bunker cost).
 */
const berthStats = ({ events = {}, moves, deductibleDelayHours = 0, slaMph = null, hireMinor = null, portMtDay = null, priceMinorPerMt = null }) => {
  const m = movesOf(moves);
  const gross = hoursBetween(events.atb, events.atdLastLine);
  const opsSpan = hoursBetween(events.opsCommenced, events.opsCompleted);
  const net = opsSpan == null ? null : Math.max(0, opsSpan - (Number(deductibleDelayHours) || 0));
  const bmph = gross && gross > 0 && m.total > 0 ? m.total / gross : null;
  const sla = num(slaMph);
  let terminalDelayHours = null;
  let terminalDelayCostMinor = null;
  if (sla && sla > 0 && gross != null && m.total > 0) {
    terminalDelayHours = Math.max(0, gross - m.total / sla);
    const portDaily = num(portMtDay) == null || num(priceMinorPerMt) == null ? 0 : Number(portMtDay) * Number(priceMinorPerMt);
    terminalDelayCostMinor = num(hireMinor) == null ? null : Math.round((terminalDelayHours / 24) * (Number(hireMinor) + portDaily));
  }
  return {
    moves: m, grossBerthHours: round2(gross), netOperatingHours: round2(net), bmph: round2(bmph),
    terminalDelayHours: round2(terminalDelayHours), terminalDelayCostMinor,
  };
};

/**
 * Off-hire (doc 4, tracker): hours of every event, and the amount to deduct from the hire statement:
 * hours / 24 x daily hire, plus the fuel burnt in those hours (idle MT per day x price). Events need from < to.
 */
const offHireOf = ({ events = [], hireMinor = null, idleMtDay = null, priceMinorPerMt = null }) => {
  const rows = (events || []).map((e) => ({ ...e, hours: round2(Math.max(0, hoursBetween(e.from, e.to) ?? 0)) }));
  const hours = rows.reduce((s, r) => s + (r.hours || 0), 0);
  const hire = num(hireMinor) == null ? null : Math.round((hours / 24) * Number(hireMinor));
  const fuel = num(idleMtDay) == null || num(priceMinorPerMt) == null ? null : Math.round((hours / 24) * Number(idleMtDay) * Number(priceMinorPerMt));
  return { events: rows, hours: round2(hours), deductionHireMinor: hire, deductionFuelMinor: fuel, deductionMinor: hire == null ? null : hire + (fuel || 0) };
};

/**
 * Everything computed for one port call. `profile` = { hireMinor, idleMtDay, portMtDay, priceMinorPerMt } from the vessel.
 * `call` = the stored document (or an empty shell). Pure: `now` is a parameter.
 */
const computeCall = (call = {}, profile = {}, now = new Date()) => {
  const events = call.events || {};
  const waiting = waitingOf(events, now);
  const cost = waiting ? waitingCost({ hours: waiting.hours, hireMinor: profile.hireMinor, idleMtDay: profile.idleMtDay, priceMinorPerMt: profile.priceMinorPerMt }) : null;
  return {
    stage: stageOf(events),
    waiting: waiting && { ...waiting, cost },
    alert: waitingAlert({ waiting, events }),
    berth: berthStats({
      events, moves: call.moves, deductibleDelayHours: call.deductibleDelayHours, slaMph: call.terminalSlaMph,
      hireMinor: profile.hireMinor, portMtDay: profile.portMtDay, priceMinorPerMt: profile.priceMinorPerMt,
    }),
    offHire: offHireOf({ events: call.offHire, hireMinor: profile.hireMinor, idleMtDay: profile.idleMtDay, priceMinorPerMt: profile.priceMinorPerMt }),
  };
};

/** The vessel's cost profile from its master data (hire in minor units per day; consumption in MT per day; price per MT in minor units). */
const profileOf = (vessel = {}) => ({
  hireMinor: num(vessel.defaultDailyHireRateMinor) ?? num(vessel.dailyHireRateMinor),
  idleMtDay: num(vessel.consumptionPortIdleMtDay),
  portMtDay: num(vessel.consumptionPortWorkingMtDay),
  seaMtDay: num(vessel.consumptionSeaMtDay),
  priceMinorPerMt: num(vessel.bunkerPriceMinorPerMt),
});

/** Keep only the fields a client may set on a port call; dates -> Date | null, numbers -> number | null. Throws TypeError on garbage. */
const cleanPatch = (body = {}) => {
  const out = {};
  if (body.events && typeof body.events === 'object') {
    out.events = {};
    for (const key of EVENT_KEYS) {
      if (!(key in body.events)) continue;
      const v = body.events[key];
      if (v === null || v === '') { out.events[key] = null; continue; }
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new TypeError(`${EVENT_LABELS[key]}: not a valid date and time`);
      out.events[key] = d;
    }
  }
  const nonNeg = (label, v) => {
    if (v === null || v === '' || v === undefined) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new TypeError(`${label} must be a number, 0 or more`);
    return n;
  };
  if (body.moves) {
    out.moves = {};
    for (const k of ['discharge', 'load', 'shift']) if (k in body.moves) out.moves[k] = Math.round(nonNeg(`Moves (${k})`, body.moves[k]) || 0);
  }
  if ('deductibleDelayHours' in body) out.deductibleDelayHours = nonNeg('Deductible delays', body.deductibleDelayHours) || 0;
  if ('terminalSlaMph' in body) out.terminalSlaMph = nonNeg('Terminal SLA', body.terminalSlaMph);
  for (const group of ['arrivalRob', 'departureRob']) {
    if (body[group]) {
      out[group] = {};
      for (const k of ['vlsfo', 'mgo', 'freshwater']) if (k in body[group]) out[group][k] = nonNeg(`${group} ${k}`, body[group][k]);
    }
  }
  if (body.draft) {
    out.draft = {};
    for (const k of ['fore', 'aft']) if (k in body.draft) out.draft[k] = nonNeg(`Draft ${k}`, body.draft[k]);
  }
  if ('anchorageState' in body) out.anchorageState = body.anchorageState ? String(body.anchorageState).slice(0, 40) : null;
  if ('remarks' in body) out.remarks = body.remarks ? String(body.remarks).trim().slice(0, 1000) : null;
  return out;
};

/** One off-hire / delay event body -> { from, to, reason }. Throws TypeError when from / to are missing or to <= from. */
const cleanSpan = (body = {}, label = 'Event') => {
  if (body.from == null || body.from === '' || body.to == null || body.to === '') throw new TypeError(`${label}: from and to are required`);
  const from = new Date(body.from);
  const to = new Date(body.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new TypeError(`${label}: from and to are required`);
  if (to <= from) throw new TypeError(`${label}: "to" must be after "from"`);
  if ((to - from) / 3600000 > 24 * 365) throw new TypeError(`${label}: longer than a year, check the dates`);
  return { from, to, reason: body.reason ? String(body.reason).trim().slice(0, 300) : null };
};

/** A bunker price entered in USD per MT -> integer cents; blank = null. Throws TypeError on garbage / negative. */
const priceToMinor = (usd) => {
  if (usd === null || usd === undefined || usd === '') return null;
  const n = Number(usd);
  if (!Number.isFinite(n) || n < 0) throw new TypeError('Bunker price must be a number, 0 or more');
  return Math.round(n * 100);
};

module.exports = {
  EVENT_KEYS, EVENT_LABELS, ACTUAL_ORDER, hoursBetween, orderErrors, stageOf, waitingOf, waitingCost, waitingAlert,
  movesOf, berthStats, offHireOf, computeCall, profileOf, cleanPatch, cleanSpan, priceToMinor,
};
