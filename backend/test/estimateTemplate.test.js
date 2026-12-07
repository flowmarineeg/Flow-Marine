'use strict';

// The downloadable estimate template must be read by the estimate import with no layout error, in the shape the
// browser sends (SheetJS: a merged cell keeps its text only in its top-left cell), and a filled row must import.

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { buildEstimateTemplate, COLUMNS } = require('../src/modules/bookings/estimateTemplate');
const L = require('../src/modules/bookings/estimateImport.logic');

const AGENTS = [{ agentCode: 'SAG', agentName: 'SAG Shipping' }, { agentCode: 'EMK', agentName: 'Emkay Lines' }];
const CUSTOMERS = AGENTS.map((a) => ({ customerCode: a.agentCode, customerName: a.agentName })); // the Customer column lists master-data customers (2026-12-07)
const PORTS = [{ code: 'INNSA', name: 'Nhava Sheva' }, { code: 'SAJED', name: 'Jeddah' }];
const CTS = [{ code: '20DRY', size: '20ft', type: 'Dry' }, { code: '40DRY', size: '40ft', type: 'Dry' }, { code: '20RF', size: '20ft', type: 'Reefer' }];

/** Workbook buffer -> first sheet as a matrix in the browser shape (formula cells without a cached value = ''). */
const toMatrix = async (buffer, fill) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (fill) fill(ws);
  const matrix = [];
  ws.eachRow({ includeEmpty: true }, (r, i) => {
    const vals = [];
    r.eachCell({ includeEmpty: true }, (c, col) => {
      const v = c.value;
      vals[col - 1] = c.isMerged && c.master.address !== c.address ? ''
        : v && typeof v === 'object' && 'formula' in v ? (v.result ?? '') : (v ?? '');
    });
    matrix[i - 1] = vals;
  });
  for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
  return { matrix, wb };
};

test('template: same 22 columns and two header rows as the example sheet; the import finds every column', async () => {
  const buf = await buildEstimateTemplate({ customers: CUSTOMERS, agents: AGENTS, ports: PORTS, containerTypes: CTS, title: 'R000001 - Test' });
  const { matrix, wb } = await toMatrix(buf);
  assert.equal(COLUMNS.length, 22);
  const { dataStart, cols } = L.findLayout(matrix);
  assert.equal(dataStart, 3);
  assert.deepEqual([cols.sr, cols.customer, cols.status, cols.commodity, cols.type, cols.pol, cols.pod, cols.vol20, cols.vol40, cols.tonnage], [0, 5, 6, 7, 8, 9, 10, 11, 12, 16]);
  assert.equal(L.parseMatrix(matrix).length, 0, 'empty numbered rows are skipped');
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Booking Template', 'How to fill', 'Lists']);
  assert.equal(wb.worksheets[0].getCell('A1').value, 'R000001 - Test');
});

test('template lists: agents, the round ports, only Dry / Open Top 20ft-40ft types; drop-downs on status and type', async () => {
  const buf = await buildEstimateTemplate({ customers: CUSTOMERS, agents: AGENTS, ports: PORTS, containerTypes: CTS });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ls = wb.getWorksheet('Lists');
  assert.equal(ls.getCell('A2').value, 'SAG Shipping');
  assert.equal(ls.getCell('B3').value, 'EMK');
  assert.equal(ls.getCell('D2').value, 'INNSA');
  assert.deepEqual([ls.getCell('G2').value, ls.getCell('G3').value, ls.getCell('G4').value], ['20DRY', '40DRY', null]); // no Reefer
  const ws = wb.getWorksheet('Booking Template');
  assert.match(ws.getCell('G4').dataValidation.formulae[0], /CONFIRMED,PROJECTED,PROSPECT/);
  assert.match(ws.getCell('F10').dataValidation.formulae[0], /Lists!\$A\$2:\$A\$3/);
  assert.match(ws.getCell('J10').dataValidation.formulae[0], /Lists!\$D\$2:\$D\$3/);
});

test('template without a round: no port list, a hint instead', async () => {
  const buf = await buildEstimateTemplate({ customers: CUSTOMERS, agents: AGENTS, containerTypes: CTS });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  assert.match(String(wb.getWorksheet('Lists').getCell('E2').value), /Choose a round/);
  assert.equal(wb.getWorksheet('Booking Template').getCell('J10').dataValidation?.formulae, undefined);
});

test('a filled template row is imported: PROJECTED = Pending, TEU by size, tonnage split', async () => {
  const buf = await buildEstimateTemplate({ customers: CUSTOMERS, agents: AGENTS, ports: PORTS, containerTypes: CTS });
  const { matrix } = await toMatrix(buf, (ws) => {
    const r = ws.getRow(4);
    [[6, 'SAG Shipping'], [7, 'PROJECTED'], [8, 'Rice'], [9, 'Normal'], [10, 'INNSA'], [11, 'SAJED'], [12, 3], [13, 2], [17, 70]].forEach(([c, v]) => { r.getCell(c).value = v; });
  });
  const rows = L.parseMatrix(matrix);
  assert.equal(rows.length, 1);
  const [r] = rows;
  assert.deepEqual([r.sr, r.customer, r.pol, r.pod, r.qty20, r.qty40, r.tonnage], ['1', 'SAG Shipping', 'INNSA', 'SAJED', '3', '2', '70']);
  assert.deepEqual(L.validateRow(r), []);
  assert.equal(L.mapStatus(r.status), 'Pending');
  const lines = L.buildCargoLines(r);
  assert.deepEqual(lines.map((l) => [l.size, l.quantity, l.teu, l.vgm]), [['20ft', 3, 3, 30000], ['40ft', 2, 4, 40000]]);
});
