// The cells of an estimated (Layer 1) booking in the layout of the example Excel sheet (docs/booking):
// Comm | Type | 20' | 40' | TEU | Tonnage. Pure, no React. TEU is the stored server total, never recomputed here.

const sizeOf = (row) => String(row?.containerTypeId?.size || '').toUpperCase();

/** { q20, q40, teu, tonnage (t, null when no weight), commodity, type } of a ManualBooking with populated cargo rows. */
export const estimateCells = (m) => {
  const rows = m?.cargoRows || [];
  let q20 = 0; let q40 = 0; let kg = 0; let hasKg = false;
  rows.forEach((r) => {
    const s = sizeOf(r);
    if (s.startsWith('20')) q20 += Number(r.quantity) || 0;
    else if (s.startsWith('40')) q40 += Number(r.quantity) || 0;
    if (r.vgm != null) { kg += Number(r.vgm) || 0; hasKg = true; }
  });
  const commodity = [...new Set(rows.map((r) => (r.commodity || '').trim()).filter(Boolean))].join(', ');
  const types = [...new Set(rows.map((r) => r.containerTypeId?.type).filter(Boolean))];
  const type = types.length === 1 && types[0] === 'Dry' ? 'Normal' : types.join(' / ');
  return {
    q20, q40,
    teu: Number(m?.totalTEU) || 0,
    tonnage: hasKg ? Math.round(kg / 10) / 100 : null, // kg -> t, 2 decimals
    commodity, type,
  };
};

/** Column totals of the rows on screen (the sheet's totals line). */
export const estimateTotals = (rows) => rows.reduce((t, m) => {
  const c = estimateCells(m);
  return { q20: t.q20 + c.q20, q40: t.q40 + c.q40, teu: t.teu + c.teu, tonnage: t.tonnage + (c.tonnage || 0) };
}, { q20: 0, q40: 0, teu: 0, tonnage: 0 });

export const fmtTonnage = (t) => (t == null ? '—' : Number(t).toLocaleString('en-US', { maximumFractionDigits: 2 }));

// ── Sheet-shaped entry (manual estimate form, Sprint B2) ─────────────────────
// Mirror of backend estimateImport.logic.js `buildCargoLines` + the import's container-type pick, so a typed row
// and an imported row become the same cargo rows. Weight split only: the stored TEU is still computed by the server.
// Sheet type 'Dry' = Normal, 'Open Top' = OT. Sizes are the ContainerType enum values '20ft' / '40ft'.
export const SHEET_TYPES = [{ value: 'Dry', label: 'Normal' }, { value: 'Open Top', label: 'Open Top (OT)' }];
const SHEET_TEU = { '20ft': 1, '40ft': 2 }; // weight split only; same factors as teuResolver

const wholeOrZero = (v) => (v === '' || v == null ? 0 : Number(v));

/** Row checks shown in the form. -> { field: message } */
export const validateSheetEntry = (s) => {
  const e = {};
  const q20 = wholeOrZero(s.qty20); const q40 = wholeOrZero(s.qty40);
  if (!Number.isInteger(q20) || q20 < 0) e.qty20 = 'Whole number';
  if (!Number.isInteger(q40) || q40 < 0) e.qty40 = 'Whole number';
  if (!e.qty20 && !e.qty40 && q20 + q40 <= 0) e.qty20 = "20' or 40' volume is required";
  if (s.tonnage !== '' && s.tonnage != null && (!Number.isFinite(Number(s.tonnage)) || Number(s.tonnage) < 0)) e.tonnage = 'Non-negative number';
  return e;
};

/** The container type of a size + sheet type, picked like the import (first by code). */
export const sheetContainerType = (containerTypes, size, type) =>
  [...(containerTypes || [])].sort((a, b) => String(a.code).localeCompare(String(b.code)))
    .find((c) => c.size === size && c.type === type) || null;

/**
 * { qty20, qty40, tonnage (t), commodity, type } -> { rows: cargoRows for the API, missing: ['Open Top 40ft', ...] }.
 * One cargo row per size with units; tonnage split by TEU, stored as kg (vgm), 2 decimals; rate 0.
 */
export const sheetToCargoRows = (s, containerTypes) => {
  const sizes = [['20ft', wholeOrZero(s.qty20)], ['40ft', wholeOrZero(s.qty40)]].filter(([, q]) => q > 0);
  const teuOf = ([size, q]) => q * SHEET_TEU[size];
  const totalTeu = sizes.reduce((a, x) => a + teuOf(x), 0);
  const kg = s.tonnage === '' || s.tonnage == null ? null : Number(s.tonnage) * 1000;
  const missing = [];
  const rows = sizes.map((x) => {
    const ct = sheetContainerType(containerTypes, x[0], s.type || 'Dry');
    if (!ct) missing.push(`${s.type || 'Dry'} ${x[0]}`);
    return {
      containerTypeId: ct ? String(ct._id) : '',
      quantity: x[1],
      rate: 0,
      dg: false,
      dgValue: null,
      commodity: (s.commodity || '').trim() || null,
      vgm: kg === null || !totalTeu ? null : Math.round((kg * teuOf(x)) / totalTeu * 100) / 100,
    };
  });
  return { rows, missing, teu: totalTeu };
};

/**
 * Back from stored cargo rows to the sheet shape, or null when the booking does not fit it
 * (another size, DG, a rate, two rows of one size, mixed types or commodities). Then the form keeps the cargo rows.
 */
export const cargoRowsToSheet = (rows, containerTypes) => {
  if (!rows?.length) return null;
  const byId = new Map((containerTypes || []).map((c) => [String(c._id), c]));
  const s = { qty20: '', qty40: '', tonnage: '', commodity: '', type: 'Dry' };
  const types = new Set(); const comms = new Set(); const seen = new Set();
  let kg = 0; let hasKg = false;
  for (const r of rows) {
    const ct = byId.get(String(r.containerTypeId?._id || r.containerTypeId || ''));
    if (!ct || !SHEET_TEU[ct.size] || !['Dry', 'Open Top'].includes(ct.type)) return null;
    if (r.dg || Number(r.rate) > 0 || seen.has(ct.size)) return null;
    seen.add(ct.size); types.add(ct.type); comms.add((r.commodity || '').trim());
    if (ct.size === '20ft') s.qty20 = Number(r.quantity); else s.qty40 = Number(r.quantity);
    if (r.vgm != null && r.vgm !== '') { kg += Number(r.vgm) || 0; hasKg = true; }
  }
  if (types.size > 1 || comms.size > 1) return null;
  s.type = [...types][0];
  s.commodity = [...comms][0];
  s.tonnage = hasKg ? Math.round(kg / 10) / 100 : '';
  return s;
};
