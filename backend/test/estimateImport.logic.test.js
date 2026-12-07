'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../src/modules/bookings/estimateImport.logic');

// Header of docs/booking/Booking_Senator...xlsx as SheetJS (the browser) reads it: a merged cell has its text only in its
// top-left cell, so the group cells right of 'Volume' are empty AND the sub row is empty under Customer, POL, POD ...
const GROUP = ['Sr', 'Vessel/Voy', 'Booking #', 'Quotation #', 'Booking Party', 'Customer', 'Booking Status', 'Comm', 'Type', 'POL', 'POD', 'Volume', null, null, 'Total Tonnage (GWT - MT)', null, null, 'Slot Rev ($)/ Contr', null, 'Revenue (USD)', null, null];
const SUB = ['', '', '', '', '', '', 'Confirm/Prospect', '', 'Dry /DG', '', '', "20'", "40'", 'Teus', "20'", "40'", 'Total', "20'", "40'", "20'", "40'", 'Total'];
const row = (o) => {
  const r = new Array(22).fill(null);
  Object.entries({ 0: o.sr, 1: 'Senator - 2605W', 3: 'Q-1', 5: o.customer, 6: o.status, 7: o.comm, 8: o.type, 9: o.pol, 10: o.pod, 11: o.q20, 12: o.q40, 13: 999, 16: o.t }).forEach(([i, v]) => { if (v !== undefined) r[i] = v; });
  return r;
};
const sheet = (...rows) => [['SENATOR-2605W', null, 'Fill Factor'], GROUP, SUB, ...rows];

test('layout: two header rows, group cells filled to the right, columns found by name', () => {
  const { dataStart, cols } = L.findLayout(sheet());
  assert.equal(dataStart, 3);
  assert.equal(cols.customer, 5);
  assert.equal(cols.pol, 9);
  assert.equal(cols.vol20, 11);
  assert.equal(cols.vol40, 12);
  assert.equal(cols.tonnage, 16); // the Total under Tonnage, not the 20' / 40' tonnage columns
  assert.equal(cols.status, 6);
  assert.equal(cols.type, 8);
});

test('layout: also works when the sub row repeats the merged labels (ExcelJS shape) and with one header row', () => {
  const SUB_FULL = ['Sr', 'Vessel/Voy', 'Booking #', 'Quotation #', 'Booking Party', 'Customer', 'Confirm/Prospect', 'Comm', 'Dry /DG', 'POL', 'POD', "20'", "40'", 'Teus', "20'", "40'", 'Total', "20'", "40'", "20'", "40'", 'Total'];
  const a = L.findLayout([['T'], GROUP, SUB_FULL]);
  assert.deepEqual([a.dataStart, a.cols.customer, a.cols.vol20, a.cols.vol40, a.cols.tonnage, a.cols.status, a.cols.type], [3, 5, 11, 12, 16, 6, 8]);
  const one = L.findLayout([['Customer', 'POL', 'POD', "20'", "40'", 'Total Tonnage'], ['SAG', 'NSA', 'PZU', 1, 2, 30]]);
  assert.deepEqual([one.dataStart, one.cols.vol20, one.cols.vol40], [1, 3, 4]);
});

test('layout: a data row right under the header is never taken as a sub-header', () => {
  const m = sheet(row({ sr: 1, customer: 'SAG', status: 'CONFIRMED', comm: 'MIX', type: 'Normal', pol: 'NSA', pod: 'PZU', q20: 32, q40: 10, t: 1146 }));
  assert.equal(L.findLayout(m).dataStart, 3);
  assert.equal(L.parseMatrix(m).length, 1);
});

test('missing required columns are named', () => {
  assert.throws(() => L.findLayout([['Customer', 'POL', 'POD']]), (e) => e.status === 400 && /20' volume/.test(e.message) && /40' volume/.test(e.message));
  assert.throws(() => L.findLayout([['a', 'b']]), (e) => e.status === 400 && /Header not found/.test(e.message));
});

test('parse: Quotation, TEU and revenue are never read; blank template rows skipped', () => {
  const rows = L.parseMatrix(sheet(
    row({ sr: 1, customer: 'SAG', status: 'CONFIRMED', comm: 'MIX', type: 'Normal', pol: 'NSA', pod: 'PZU', q20: 32, q40: 10, t: 1146 }),
    row({ sr: 2 }),
  ));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].customer, 'SAG');
  assert.equal(rows[0].qty20, '32');
  assert.equal(rows[0].tonnage, '1146');
  assert.equal(rows[0].quotation, undefined);
  assert.equal(rows[0].teu, undefined);
  assert.equal(rows[0].sheetRow, 4);
});

test('cargo lines: TEU by size (20ft = 1, 40ft = 2), never the sheet TEU; tonnage split by TEU into kg', () => {
  const [r] = L.parseMatrix(sheet(row({ sr: 1, customer: 'SAG', status: 'CONFIRMED', comm: 'MIX', type: 'Normal', pol: 'NSA', pod: 'PZU', q20: 32, q40: 10, t: 1146 })));
  const lines = L.buildCargoLines(r);
  assert.deepEqual(lines.map((l) => [l.size, l.quantity, l.teu]), [['20ft', 32, 32], ['40ft', 10, 20]]);
  assert.ok(Math.abs(lines[0].vgm + lines[1].vgm - 1146000) < 0.02); // 1146 t in kg
  assert.ok(Math.abs(lines[0].vgm - (1146000 * 32) / 52) < 0.01);
  assert.equal(lines[0].commodity, 'MIX');
  assert.equal(lines[0].dg, false);
});

test('one size only gives one line; no tonnage gives null vgm', () => {
  const lines = L.buildCargoLines({ qty20: '', qty40: '3', tonnage: '', type: 'Normal', commodity: 'Rice' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].size, '40ft');
  assert.equal(lines[0].teu, 6);
  assert.equal(lines[0].vgm, null);
});

test('status: CONFIRMED -> Confirmed, Prospect or empty -> Pending, anything else refused', () => {
  assert.equal(L.mapStatus('CONFIRMED'), 'Confirmed');
  assert.equal(L.mapStatus(' confirm '), 'Confirmed');
  assert.equal(L.mapStatus('Prospect'), 'Pending');
  assert.equal(L.mapStatus('PROJECTED'), 'Pending'); // the example sheet's own drop-down: CONFIRMED, PROJECTED
  assert.equal(L.mapStatus(''), 'Pending');
  assert.equal(L.mapStatus('Cancelled'), null);
});

test('type: Normal = Dry, OT = Open Top, OOG keeps its text and a warning, DG sets dg', () => {
  assert.deepEqual(L.mapType('Normal'), { containerType: 'Dry', note: null, dg: false, dgValue: null, warning: null });
  assert.equal(L.mapType('OT OOG').containerType, 'Open Top');
  assert.equal(L.mapType('OT IG').containerType, 'Open Top');
  const oog = L.mapType('OOG +3');
  assert.equal(oog.containerType, 'Dry');
  assert.equal(oog.note, 'OOG +3');
  assert.match(oog.warning, /OOG \+3/);
  assert.equal(L.mapType('DG').dg, true);
});

test('row validation', () => {
  assert.deepEqual(L.validateRow({ customer: 'A', pol: 'X', pod: 'Y', qty20: '2', qty40: '', tonnage: '' }), []);
  assert.ok(L.validateRow({ customer: '', pol: '', pod: '', qty20: '', qty40: '' }).length >= 3);
  assert.ok(L.validateRow({ customer: 'A', pol: 'X', pod: 'Y', qty20: '1.5', qty40: '' }).some((e) => /whole number/.test(e)));
  assert.ok(L.validateRow({ customer: 'A', pol: 'X', pod: 'Y', qty20: '0', qty40: '0' }).some((e) => /Volume is required/.test(e)));
  assert.ok(L.validateRow({ customer: 'A', pol: 'X', pod: 'Y', qty20: '1', status: 'Maybe' }).some((e) => /Confirmed, Prospect or Projected/.test(e)));
});

test('agent match ignores case, spaces and punctuation; unknown and ambiguous are errors', () => {
  const idx = L.buildAgentIndex([{ _id: '1', agentName: 'Sky Bliss' }, { _id: '2', agentName: 'TRI OCEAN SHIPPING', agentCode: 'TOS' }, { _id: '3', agentName: 'Dup A' }, { _id: '4', agentName: 'dup-a' }]);
  assert.equal(L.resolveAgent('SKYBLISS', idx).agent._id, '1');
  assert.equal(L.resolveAgent('TRI OCEAN SHIPPING ', idx).agent._id, '2');
  assert.equal(L.resolveAgent('tos', idx).agent._id, '2');
  assert.match(L.resolveAgent('Nobody', idx).error, /not found/);
  assert.match(L.resolveAgent('Dup A', idx).error, /matches 2/);
});

test('ports: UN/LOCODE direct, short codes through the alias file', () => {
  const map = { INNSA: { code: 'INNSA' }, SDPZU: { code: 'SDPZU' }, SAJED: { code: 'SAJED' }, INIXY: { code: 'INIXY' } };
  assert.equal(L.resolvePort('INNSA', map).viaAlias, false);
  const p = L.resolvePort('nsa', map);
  assert.equal(p.port.code, 'INNSA');
  assert.equal(p.viaAlias, true);
  assert.equal(L.resolvePort('PZU', map).port.code, 'SDPZU');
  assert.equal(L.resolvePort('IXY', map).port.code, 'INIXY');
  assert.equal(L.resolvePort('JED', map).port.code, 'SAJED');
  assert.equal(L.resolvePort('ZZZ', map).port, null);
  assert.equal(L.resolvePort('', map).port, null);
});

// ── the real example sheet (skipped if the file is not in the checkout) ─────
const DIR = path.join(__dirname, '..', '..', 'docs', 'booking');
const NAME = fs.existsSync(DIR) ? fs.readdirSync(DIR).find((f) => /senator/i.test(f) && f.endsWith('.xlsx')) : null;
const FILE = NAME ? path.join(DIR, NAME) : null;

/**
 * The sheet as a matrix. browserShape = true blanks every merged cell except its top-left one, which is what SheetJS
 * gives in the browser (ExcelJS copies the merged text into every cell; the import failed in the browser only).
 */
const readSheet = async (browserShape) => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(FILE);
  const ws = wb.worksheets[0];
  const matrix = [];
  ws.eachRow({ includeEmpty: true }, (r, i) => {
    const vals = [];
    r.eachCell({ includeEmpty: true }, (c, col) => {
      const v = c.value;
      vals[col - 1] = browserShape && c.isMerged && c.master.address !== c.address ? ''
        : (v && v.result !== undefined ? v.result : (v && v.richText ? v.richText.map((t) => t.text).join('') : v));
    });
    matrix[i - 1] = vals;
  });
  for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
  return matrix;
};

for (const browserShape of [false, true]) test(`real example sheet (${browserShape ? 'browser / SheetJS shape' : 'ExcelJS shape'}): 60 rows, 468 x 20ft, 137 x 40ft, TEU by system rule 742 (sheet says 746), 16,876 t`, { skip: !FILE }, async () => {
  const matrix = await readSheet(browserShape);
  if (browserShape) assert.equal(matrix[2][5] || '', '', 'Customer is blank in the sub-header row, as SheetJS gives it');

  const rows = L.parseMatrix(matrix);
  assert.equal(rows.length, 60);
  assert.equal(rows.filter((r) => L.validateRow(r).length).length, 0);
  const lines = rows.flatMap((r) => L.buildCargoLines(r));
  const sum = (size, k) => lines.filter((l) => l.size === size).reduce((a, l) => a + l[k], 0);
  assert.equal(sum('20ft', 'quantity'), 468);
  assert.equal(sum('40ft', 'quantity'), 137);
  assert.equal(lines.reduce((a, l) => a + l.teu, 0), 742);
  assert.equal(Math.round(lines.reduce((a, l) => a + l.vgm, 0) / 1000), 16876);
  assert.ok(rows.every((r) => L.mapStatus(r.status) === 'Confirmed'));
  assert.deepEqual([...new Set(rows.map((r) => r.pol))].sort(), ['INIXY', 'INNSA', 'IXY', 'NSA']);
  assert.deepEqual([...new Set(rows.map((r) => r.pod))].sort(), ['JED', 'PZU', 'SAJED', 'SDPZU']);
  // every code in the file resolves once the alias file is applied
  const map = { INNSA: 1, INIXY: 1, SAJED: 1, SDPZU: 1 };
  rows.forEach((r) => { assert.ok(L.resolvePort(r.pol, map).port); assert.ok(L.resolvePort(r.pod, map).port); });
  // the single OOG +3 row and the Open Top rows
  assert.equal(rows.filter((r) => /oog \+3/i.test(r.type)).length, 1);
  assert.ok(rows.filter((r) => /^OT/.test(r.type)).length >= 4);
  assert.ok(new Set(rows.map((r) => L.nameKey(r.customer))).size > 40);
});

test('customer match (master data): name or code, case / space / punctuation ignored; unknown = warning, ambiguous = error, blank = nothing', () => {
  const idx = L.buildCustomerIndex([{ _id: '1', customerName: 'Sky Bliss', customerCode: 'SKY' }, { _id: '2', customerName: 'Dup A' }, { _id: '3', customerName: 'dup-a' }]);
  assert.equal(L.resolveCustomer('SKYBLISS', idx).customer._id, '1');
  assert.equal(L.resolveCustomer('sky', idx).customer._id, '1');
  assert.match(L.resolveCustomer('Nobody', idx).warning, /not in master data/);
  assert.match(L.resolveCustomer('Dup A', idx).error, /matches 2/);
  assert.deepEqual(L.resolveCustomer('', idx), {});
});

test('a row without a Customer is valid (the agent is chosen on the screen)', () => {
  assert.ok(!L.validateRow({ customer: '', pol: 'X', pod: 'Y', qty20: '1', qty40: '0' }).some((e) => /Customer/.test(e)));
});

test('summarise lists customers that are not in the master data', () => {
  const s = L.summarise([{ _rowStatus: 'valid', _cargo: [], tonnage: '', _warnings: ['Customer "ACME" is not in master data (saved without a customer)'], _errors: [] }]);
  assert.deepEqual(s.unknownCustomers, ['ACME']);
});
