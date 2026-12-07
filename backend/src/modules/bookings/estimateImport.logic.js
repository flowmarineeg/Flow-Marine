'use strict';

// Pure rules of the ESTIMATE (Layer 1) Excel import. No DB access.
// Layout = docs/booking/Booking_Senator-IND - 2605W...xlsx: two header rows (group + sub), then one row per customer
// with the 20' and 40' counts side by side. Owner decisions 2026-12-02 (sprints/estimate-import-2026-12-02-sprint.md):
//  - Customer = the AGENT; the Quotation, Booking # and Booking Party columns are never read;
//  - the sheet's TEU and revenue columns are never read: TEU is always computed by the server (20' = 1, 40' = 2);
//  - tonnage (Total) is kept: split between the row's cargo rows by TEU, stored as kg in `vgm`;
//  - short port codes (NSA, IXY, PZU, JED) are translated by config/data/port-aliases.json.

const PORT_ALIASES = require('../../config/data/port-aliases.json');
const { resolveTEU } = require('../../utils/teuResolver');

const bad = (status, message, extra = {}) => ({ status, message, ...extra });
const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
/** Comparison key for names: letters and digits only ("SKY BLISS" = "Skybliss"). */
const nameKey = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ── 1. Find the columns ──────────────────────────────────────────────────────
const isHeaderRow = (row) => {
  const cells = (row || []).map(norm);
  return cells.includes('customer') && cells.includes('pol') && cells.includes('pod');
};

/** Second header row: sub-labels (20', 40', Teus, Confirm/Prospect, Dry/DG ...) and no data (no number anywhere). */
const SUB_LABEL = /^(20|40)\s*('|ft|’)?$|^teus?$|confirm|prospect|^dry|\bdg\b/;
const isSubHeaderRow = (row) => {
  const cells = row || [];
  if (cells.some((v) => typeof v === 'number' || (/^\d+(\.\d+)?$/.test(String(v ?? '').trim())))) return false;
  return cells.map(norm).filter((s) => SUB_LABEL.test(s)).length >= 2;
};

/**
 * matrix = the sheet as an array of arrays (SheetJS `header:1`). Returns { dataStart, cols } (0-based).
 * Throws 400 naming every required column that was not found.
 */
const findLayout = (matrix) => {
  if (!Array.isArray(matrix) || !matrix.length) throw bad(400, 'The file has no rows');
  let first = -1;
  for (let i = 0; i < Math.min(matrix.length, 20); i++) if (isHeaderRow(matrix[i])) { first = i; break; }
  if (first < 0) throw bad(400, 'Header not found: the sheet needs Customer, POL and POD columns (see the example sheet)');
  let last = first;
  // Cells merged DOWN over the header rows (Customer, POL, POD ...) have their text only in the top row when read by
  // SheetJS (the browser), so the sub-header row below is found by its own labels, not by Customer/POL/POD.
  while (last + 1 < matrix.length && (isHeaderRow(matrix[last + 1]) || isSubHeaderRow(matrix[last + 1]))) last += 1;

  // Label of each column = its lowest non-empty header cell (a cell merged down keeps the top row's text).
  const width = Math.max(...matrix.slice(first, last + 1).map((r) => (r || []).length));
  const sub = [];
  for (let i = 0; i < width; i++) {
    sub[i] = '';
    for (let k = last; k >= first; k--) { const v = norm((matrix[k] || [])[i]); if (v) { sub[i] = v; break; } }
  }
  const grp = [];
  let carry = '';
  for (let i = 0; i < width; i++) { const g = norm((matrix[first] || [])[i]); if (g) carry = g; grp[i] = carry; } // merged group cells: fill to the right
  const find = (fn, from = 0) => { for (let i = from; i < width; i++) if (fn(sub[i] || '', grp[i] || '', i)) return i; return -1; };

  const cols = {
    customer: find((s) => s === 'customer'),
    pol: find((s) => s === 'pol'),
    pod: find((s) => s === 'pod'),
    sr: find((s) => s === 'sr'),
    status: find((s, g) => /confirm|prospect/.test(s) || /booking status/.test(g)),
    commodity: find((s) => s === 'comm' || s === 'commodity'),
    type: find((s) => /\bdg\b|dry/.test(s) && !/^(20|40)/.test(s)),
  };
  const after = cols.pod >= 0 ? cols.pod + 1 : 0;
  cols.vol20 = find((s) => /^20/.test(s), after);
  cols.vol40 = find((s) => /^40/.test(s), after);
  cols.tonnage = find((s, g) => /^total/.test(s) && /tonnage/.test(g), after);
  if (cols.tonnage < 0) cols.tonnage = find((s, g) => /^total/.test(s) && /tonnage|weight|gwt/.test(g), after);

  const names = { customer: 'Customer', pol: 'POL', pod: 'POD', vol20: "20' volume", vol40: "40' volume" };
  const missing = Object.keys(names).filter((k) => cols[k] < 0).map((k) => names[k]);
  if (missing.length) throw bad(400, `Columns not found: ${missing.join(', ')}`);
  return { dataStart: last + 1, cols };
};

// ── 2. Read the data rows ───────────────────────────────────────────────────
/** One parsed row per customer line. Fully empty template rows are skipped. Never reads TEU, revenue or quotation. */
const parseMatrix = (matrix) => {
  const { dataStart, cols } = findLayout(matrix);
  const cell = (row, c) => (c >= 0 ? row[c] : undefined);
  const out = [];
  for (let i = dataStart; i < matrix.length; i++) {
    const row = matrix[i] || [];
    const r = {
      sheetRow: i + 1,
      sr: text(cell(row, cols.sr)),
      customer: text(cell(row, cols.customer)),
      status: text(cell(row, cols.status)),
      commodity: text(cell(row, cols.commodity)),
      type: text(cell(row, cols.type)),
      pol: text(cell(row, cols.pol)),
      pod: text(cell(row, cols.pod)),
      qty20: text(cell(row, cols.vol20)),
      qty40: text(cell(row, cols.vol40)),
      tonnage: text(cell(row, cols.tonnage)),
    };
    if (!r.customer && !r.pol && !r.pod && !r.qty20 && !r.qty40) continue; // blank template row
    out.push(r);
  }
  return out;
};

// ── 3. Field rules ───────────────────────────────────────────────────────────
const num = (s) => (s === '' || s === null || s === undefined ? 0 : Number(String(s).replace(/,/g, '')));

/** Confirm / Prospect -> booking status. Empty reads as Pending (the safe side). PROJECTED is the example sheet's own
 * drop-down word for a prospect (its list is "CONFIRMED, PROJECTED"). */
const mapStatus = (raw) => {
  const s = norm(raw);
  if (!s || s === 'prospect' || s === 'projected' || s === 'pending') return 'Pending';
  if (s === 'confirmed' || s === 'confirm') return 'Confirmed';
  return null;
};

/**
 * Dry/DG column -> { containerType, note, dg, dgValue }.
 * Normal -> Dry. OT ... -> Open Top. Anything else (OOG +3 ...) is Dry with the text kept in the remarks.
 * A value that names dangerous goods sets dg. OOG has no field of its own (owner D4: the system counts TEU by size).
 */
const mapType = (raw) => {
  const t = text(raw);
  const s = norm(t);
  if (!s || s === 'normal' || s === 'dry' || s === 'general') return { containerType: 'Dry', note: null, dg: false, dgValue: null, warning: null };
  if (/\bimdg\b|\bdg\b|hazard|dangerous/.test(s)) return { containerType: 'Dry', note: null, dg: true, dgValue: t, warning: null };
  if (/(^|\s)ot(\s|$)|open top/.test(s)) return { containerType: 'Open Top', note: t, dg: false, dgValue: null, warning: null };
  const oog = s.match(/oog\s*\+\s*(\d+)/);
  return {
    containerType: 'Dry', note: t, dg: false, dgValue: null,
    warning: oog ? `"${t}": the system counts TEU by container size only (the sheet's extra TEU is not applied)` : `Type "${t}" has no container type of its own: imported as Dry, text kept in the remarks`,
  };
};

/** Row-level checks that need no database. Returns an array of messages. */
const validateRow = (r) => {
  const errors = [];
  if (!r.pol) errors.push('POL is required');
  if (!r.pod) errors.push('POD is required');
  const q20 = num(r.qty20); const q40 = num(r.qty40);
  if (!Number.isInteger(q20) || q20 < 0) errors.push("20' volume must be a whole number");
  if (!Number.isInteger(q40) || q40 < 0) errors.push("40' volume must be a whole number");
  if (Number.isInteger(q20) && Number.isInteger(q40) && q20 + q40 <= 0) errors.push("Volume is required (20' or 40')");
  if (r.tonnage !== '' && r.tonnage !== undefined && (!Number.isFinite(num(r.tonnage)) || num(r.tonnage) < 0)) errors.push('Tonnage must be a non-negative number');
  if (r.status && !mapStatus(r.status)) errors.push(`Status "${r.status}" must be Confirmed, Prospect or Projected`);
  return errors;
};

/**
 * The cargo lines of one row: one per size that has units. TEU comes from resolveTEU (20' = 1, 40' = 2), never from the sheet.
 * Tonnage (MT) is split between the lines by TEU and stored as kg (vgm), 2 decimals. Rate is 0 (optional on an estimate).
 * -> [{ size: '20ft'|'40ft', containerType, quantity, teu, vgm, commodity, dg, dgValue }]
 */
const buildCargoLines = (r) => {
  const t = mapType(r.type);
  const sizes = [['20ft', num(r.qty20)], ['40ft', num(r.qty40)]].filter(([, q]) => q > 0);
  const teuOf = ([size, q]) => q * resolveTEU(size).teu;
  const totalTeu = sizes.reduce((a, s) => a + teuOf(s), 0);
  const kg = r.tonnage === '' || r.tonnage === undefined ? null : num(r.tonnage) * 1000;
  return sizes.map((s) => ({
    size: s[0],
    containerType: t.containerType,
    quantity: s[1],
    teu: teuOf(s),
    vgm: kg === null || !totalTeu ? null : Math.round((kg * teuOf(s)) / totalTeu * 100) / 100,
    commodity: r.commodity || null,
    dg: t.dg,
    dgValue: t.dgValue,
  }));
};

// ── 4. Matching names and ports ─────────────────────────────────────────────
/** key -> [agent] */
const buildAgentIndex = (agents) => {
  const idx = new Map();
  (agents || []).forEach((a) => {
    [a.agentName, a.agentCode].forEach((v) => {
      const k = nameKey(v);
      if (!k) return;
      const list = idx.get(k) || [];
      if (!list.some((x) => String(x._id) === String(a._id))) list.push(a);
      idx.set(k, list);
    });
  });
  return idx;
};

/** -> { agent } | { error } ; an unknown or ambiguous name is an error row, never a guess. */
const resolveAgent = (name, index) => {
  const k = nameKey(name);
  if (!k) return { error: 'Customer (agent) is required' };
  const hit = index.get(k) || [];
  if (!hit.length) return { error: `Agent "${text(name)}" not found` };
  if (hit.length > 1) return { error: `Agent "${text(name)}" matches ${hit.length} agents` };
  return { agent: hit[0] };
};

/** Customers of the master data (Agents/Customers) by name or code, same matching as the agents. */
const buildCustomerIndex = (customers) => {
  const idx = new Map();
  (customers || []).forEach((c) => {
    [c.customerName, c.customerCode].forEach((v) => {
      const k = nameKey(v);
      if (!k) return;
      const list = idx.get(k) || [];
      if (!list.some((x) => String(x._id) === String(c._id))) list.push(c);
      idx.set(k, list);
    });
  });
  return idx;
};

/** -> { customer } | { warning } | { error } | {} (blank). The agent is chosen on the screen; the sheet's Customer only labels
 *  the row, so an unknown name is a warning (saved without a customer) and an ambiguous one an error. */
const resolveCustomer = (name, index) => {
  const k = nameKey(name);
  if (!k) return {};
  const hit = index.get(k) || [];
  if (!hit.length) return { warning: `Customer "${text(name)}" is not in master data (saved without a customer)` };
  if (hit.length > 1) return { error: `Customer "${text(name)}" matches ${hit.length} customers` };
  return { customer: hit[0] };
};

/** portMap: UPPERCASE name or code -> port. A code the system does not know is tried through the alias file. */
const resolvePort = (raw, portMap) => {
  const k = text(raw).toUpperCase();
  if (!k) return { port: null, viaAlias: false };
  if (portMap[k]) return { port: portMap[k], viaAlias: false };
  const alias = PORT_ALIASES[k];
  if (alias && portMap[alias]) return { port: portMap[alias], viaAlias: true };
  return { port: null, viaAlias: false };
};

// ── 5. Summary of an analysed file ──────────────────────────────────────────
/** rows: analysed rows with _rowStatus, _errors, _cargo ([{ quantity, size, teu }]), tonnage. */
const summarise = (rows) => {
  const s = { rows: rows.length, valid: 0, invalid: 0, units20: 0, units40: 0, teu: 0, tonnage: 0, unknownAgents: [], unknownCustomers: [], unknownPorts: [] };
  const agents = new Set(); const ports = new Set(); const customers = new Set();
  rows.forEach((r) => {
    if (r._rowStatus === 'valid') {
      s.valid += 1;
      (r._cargo || []).forEach((c) => { if (c.size === '20ft') s.units20 += c.quantity; else s.units40 += c.quantity; s.teu += c.teu; });
      s.tonnage += num(r.tonnage);
    } else s.invalid += 1;
    (r._warnings || []).forEach((w) => { const c = w.match(/^Customer "(.*)" is not in master data/); if (c) customers.add(c[1]); });
    (r._errors || []).forEach((e) => {
      const a = e.match(/^Agent "(.*)" not found$/); if (a) agents.add(a[1]);
      const p = e.match(/^P(?:OL|OD) "(.*)" not found/); if (p) ports.add(p[1]);
    });
  });
  s.unknownAgents = [...agents]; s.unknownCustomers = [...customers]; s.unknownPorts = [...ports];
  s.tonnage = Math.round(s.tonnage * 100) / 100;
  return s;
};

module.exports = { findLayout, parseMatrix, mapStatus, mapType, validateRow, buildCargoLines, buildAgentIndex, resolveAgent, buildCustomerIndex, resolveCustomer, resolvePort, summarise, nameKey, PORT_ALIASES };
