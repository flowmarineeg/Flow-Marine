'use strict';

// Pure rules of the FLOW MARINE loading list (docs/booking/FLOW_MARINE_Dry_SOC_Loading_List_Template.xlsx), 2026-12-07.
// The sheet has TEU [AUTO] and Audit_Flag [AUTO] formula columns; here they are computed by the system, never read from the file.
// No DB access.

const MOVE_TYPES = ['EXPORT', 'TRANSSHIPMENT'];
const TERMINAL_STATUSES = ['IN_TERMINAL', 'OUTSIDE_TERMINAL', 'HOLD_STOP'];

const up = (v) => String(v ?? '').trim().toUpperCase();

/** ISO size/type code (22G1, 42U1 ...): first character 2 = 20ft = 1 TEU, 4 = 40ft / 45ft = 2 TEU, else null (the sheet shows ERR). */
const teuOfIso = (iso) => {
  const c = up(iso).charAt(0);
  if (c === '2') return 1;
  if (c === '4') return 2;
  return null;
};

/** Container number check digit (ISO 6346): 4 letters + 7 digits, the last digit is the check digit. */
const LETTER_VALUE = (() => {
  const m = {}; let v = 10;
  for (let i = 0; i < 26; i++) { if (v % 11 === 0) v += 1; m[String.fromCharCode(65 + i)] = v; v += 1; }
  return m;
})();
const checkDigitOk = (cntr) => {
  const s = up(cntr);
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s.charAt(i);
    const val = i < 4 ? LETTER_VALUE[ch] : Number(ch);
    sum += val * (2 ** i);
  }
  return (sum % 11) % 10 === Number(s.charAt(10));
};
const formatOk = (cntr) => /^[A-Z]{4}[0-9]{7}$/.test(up(cntr));

/** "FULL" / "EMPTY" (any case) -> 'Full' | 'Empty' | null. */
const mapFullEmpty = (v) => { const s = up(v); return s === 'FULL' ? 'Full' : s === 'EMPTY' ? 'Empty' : null; };
const mapMoveType = (v) => { const s = up(v).replace(/[\s-]+/g, '_'); return s === 'TRANSHIPMENT' || s === 'TRANSSHIPMENT' || s === 'TS' || s === 'T/S' ? 'TRANSSHIPMENT' : s === 'EXPORT' ? 'EXPORT' : null; };
const mapTerminalStatus = (v) => { const s = up(v).replace(/[\s-]+/g, '_'); return TERMINAL_STATUSES.includes(s) ? s : null; };

/**
 * The sheet's Audit_Flag, in the sheet's own order. row = { containerNumber, isoCode, containerStatus ('Full'|'Empty'|null),
 * moveType, terminalStatus, vgm (kg, number|null), pol, pod, fpod } with pol / pod / fpod as comparable text; duplicate = the
 * container appears more than once in the file. -> 'OK' | 'CHECK: ...' | 'CRITICAL: ...'
 */
const auditFlag = (row, { duplicate = false } = {}) => {
  const cntr = up(row.containerNumber);
  if (!cntr) return '';
  const teu = teuOfIso(row.isoCode);
  const vgm = row.vgm == null || row.vgm === '' ? null : Number(row.vgm);
  const full = row.containerStatus === 'Full';
  if (duplicate) return 'CRITICAL: DUPLICATE CNTR';
  if (cntr.length !== 11) return 'CRITICAL: ISO LEN<>11';
  if (!formatOk(cntr)) return 'CRITICAL: ISO FORMAT';
  if (!checkDigitOk(cntr)) return 'CRITICAL: BAD CHECK DIGIT';
  if (!up(row.isoCode) || teu == null) return 'CRITICAL: INVALID ISO';
  if (row.terminalStatus === 'HOLD_STOP') return 'CRITICAL: HOLD / STOP';
  if (full && (vgm == null || !(vgm > 0))) return 'CRITICAL: NO VGM';
  if (row.terminalStatus === 'OUTSIDE_TERMINAL') return 'CHECK: OUTSIDE TERMINAL';
  if (row.moveType === 'TRANSSHIPMENT') {
    const fpod = up(row.fpod);
    if (!fpod || fpod === '-' || fpod === up(row.pod)) return 'CHECK: T/S FPOD';
  }
  if (vgm != null && Number.isFinite(vgm) && vgm > 32500) return 'CHECK: VGM > 32.5T';
  if (full && vgm != null && Number.isFinite(vgm) && ((teu === 1 && vgm < 5000) || (teu === 2 && vgm < 6000))) return 'CHECK: LOW WT FULL';
  return 'OK';
};

const auditLevel = (flag) => (!flag ? null : flag.startsWith('CRITICAL') ? 'critical' : flag.startsWith('CHECK') ? 'check' : 'ok');

/** The ContainerType of an ISO code: exact isoCode first, else by the size the code says (2 = 20ft, 4 = 40ft) and Dry / Open Top / Flat Rack from its type letters. */
const containerTypeOfIso = (iso, types) => {
  const code = up(iso);
  if (!code) return null;
  const exact = types.find((t) => up(t.isoCode) === code);
  if (exact) return exact;
  const size = code.startsWith('2') ? '20ft' : code.startsWith('4') ? '40ft' : null;
  if (!size) return null;
  const letter = code.charAt(2);
  // Only the dry-freight type letters fall back to Dry; reefer (R), tank (T), etc. must match an ISO code of a master container type.
  const kind = letter === 'U' ? 'Open Top' : letter === 'P' ? 'Flat Rack' : 'GVBS'.includes(letter) ? 'Dry' : null;
  if (!kind) return null;
  return types.find((t) => t.size === size && t.type === kind) || null;
};

/** Sums for the overview above the operational table (the sheet's Summary tab). rows = [{ lineCode, teu, units20, units40 (0/1), vgm }]. */
const summarise = (rows) => {
  const by = new Map();
  const tot = { bookings: 0, units20: 0, units40: 0, units: 0, teu: 0, weightKg: 0 };
  rows.forEach((r) => {
    const k = r.lineCode || '—';
    const l = by.get(k) || { lineCode: k, units20: 0, units40: 0, units: 0, teu: 0, weightKg: 0 };
    const w = Number(r.vgm) > 0 ? Number(r.vgm) : 0;
    [l, tot].forEach((o) => { o.units20 += r.units20 || 0; o.units40 += r.units40 || 0; o.units += (r.units20 || 0) + (r.units40 || 0); o.teu += r.teu || 0; o.weightKg += w; });
    tot.bookings += 1;
    by.set(k, l);
  });
  const round = (o) => ({ ...o, weightMT: Math.round((o.weightKg / 1000) * 100) / 100 });
  return { totals: round(tot), byLine: [...by.values()].sort((a, b) => b.teu - a.teu || a.lineCode.localeCompare(b.lineCode)).map(round) };
};

module.exports = { MOVE_TYPES, TERMINAL_STATUSES, teuOfIso, checkDigitOk, formatOk, mapFullEmpty, mapMoveType, mapTerminalStatus, auditFlag, auditLevel, containerTypeOfIso, summarise };
