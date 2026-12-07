'use strict';

// The downloadable template of the ESTIMATE (Layer 1) Excel import, in the layout of the example sheet
// docs/booking/Booking_Senator-IND - 2605W...xlsx: same 22 columns, same two header rows and merges, totals row on top,
// header frozen. Pure: it gets its lists (agents, ports, container types) from the caller, no DB access.
// The import reads it with estimateImport.logic.js (columns found by name), so the template and the import share the
// header names below. Grey headers = columns the system does not read (owner 2026-12-02: Quotation, Booking #,
// Booking Party, the sheet's TEU and revenue are ignored; TEU is computed by the system).

const ExcelJS = require('exceljs');

const BLUE = 'FFB4C6E7';   // the example sheet's header fill
const GREY = 'FFE7E6E6';   // columns the system does not read
const TOTAL = 'FFDDEBF7';  // totals row
const DATA_ROWS = 200;     // formatted empty rows (Sr numbered); rows without customer / ports / volume are skipped

// [group header (row 2), sub header (row 3), width, read by the system]
const COLUMNS = [
  ['Sr', 'Sr', 5, true],
  ['Vessel/Voy', 'Vessel/Voy', 14, false],
  ['Booking #', 'Booking #', 12, false],
  ['Quotation #', 'Quotation #', 12, false],
  ['Booking Party', 'Booking Party', 13, false],
  ['Customer', 'Customer', 22, true],
  ['Booking Status', 'Confirm/Prospect', 15, true],
  ['Comm', 'Comm', 10, true],
  ['Type', 'Dry /DG', 10, true],
  ['POL', 'POL', 8, true],
  ['POD', 'POD', 8, true],
  ['Volume', "20'", 7, true],
  ['Volume', "40'", 7, true],
  ['Volume', 'Teus', 7, false],
  ['Total Tonnage (GWT - MT)', "20'", 8, false],
  ['Total Tonnage (GWT - MT)', "40'", 8, false],
  ['Total Tonnage (GWT - MT)', 'Total', 9, true],
  ['Slot Rev ($)/ Contr', "20'", 9, false],
  ['Slot Rev ($)/ Contr', "40'", 9, false],
  ['Revenue (USD)', "20'", 10, false],
  ['Revenue (USD)', "40'", 10, false],
  ['Revenue (USD)', 'Total', 10, false],
];
// Same merges as the example sheet: group cells across, single headers down over rows 2-3.
const MERGES = ['A1:B1', 'L2:N2', 'O2:Q2', 'R2:S2', 'T2:V2', 'A2:A3', 'B2:B3', 'C2:C3', 'D2:D3', 'E2:E3', 'F2:F3', 'H2:H3', 'J2:J3', 'K2:K3'];
const STATUS_LIST = ['CONFIRMED', 'PROJECTED', 'PROSPECT'];
const TYPE_LIST = ['Normal', 'OT IG', 'OT OOG', 'OOG +1', 'OOG +2', 'OOG +3', 'DG'];

const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } };
const border = { top: thin, left: thin, bottom: thin, right: thin };
const col = (n) => String.fromCharCode(64 + n); // 1 -> A (22 columns, single letters)

/**
 * @param {object} p
 * @param {Array<{agentCode?:string, agentName:string}>} p.agents
 * @param {Array<{code?:string, name?:string}>} p.ports           the round's ports (empty when no round was chosen)
 * @param {Array<{code:string, size:string, type:string}>} p.containerTypes
 * @param {string} [p.title]                                       e.g. the round number + vessel, shown in A1
 * @returns {Promise<Buffer>}
 */
const buildEstimateTemplate = async ({ customers = [], agents = [], ports = [], containerTypes = [], title = '' } = {}) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Logistics';
  wb.created = new Date();

  // ── Sheet 1: Booking Template ──────────────────────────────────────────────
  const ws = wb.addWorksheet('Booking Template', { views: [{ state: 'frozen', ySplit: 3, xSplit: 0 }] });
  ws.columns = COLUMNS.map(([, , width]) => ({ width }));

  // Row 1: title + live totals (SUBTOTAL, like the example sheet: they follow Excel filters)
  const r1 = ws.getRow(1);
  r1.getCell(1).value = title || 'VESSEL - VOYAGE';
  r1.getCell(3).value = 'Totals';
  const last = 3 + DATA_ROWS;
  [12, 13, 14, 17, 20, 21, 22].forEach((c) => {
    r1.getCell(c).value = { formula: `SUBTOTAL(9,${col(c)}4:${col(c)}${last})` };
    r1.getCell(c).numFmt = '#,##0';
  });
  for (let c = 1; c <= COLUMNS.length; c++) {
    const cell = r1.getCell(c);
    cell.font = { bold: true, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL } };
    cell.border = border;
  }

  // Rows 2-3: headers
  COLUMNS.forEach(([group, sub, , read], i) => {
    const c = i + 1;
    ws.getRow(2).getCell(c).value = group;
    ws.getRow(3).getCell(c).value = sub;
    [2, 3].forEach((r) => {
      const cell = ws.getRow(r).getCell(c);
      cell.font = { bold: true, size: 10, color: { argb: read ? 'FF000000' : 'FF7F7F7F' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: read ? BLUE : GREY } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = border;
    });
    if (!read) ws.getRow(3).getCell(c).note = 'Not read by the system';
  });
  ws.getRow(2).height = 18;
  ws.getRow(3).height = 18;
  MERGES.forEach((m) => ws.mergeCells(m));
  ws.getCell('F2').note = 'Customer = a customer of the master data (Agents/Customers), name or code (see the Lists sheet). The agent is chosen on the import screen.';
  ws.getCell('N3').note = 'TEU is computed by the system (20\' = 1, 40\' = 2); this column is not read';
  ws.getCell('Q3').note = 'Total tonnage of the row in metric tons; split between the 20\' and 40\' containers by TEU';

  // Rows 4..: empty formatted rows, Sr numbered, the sheet's own Teus / revenue formulas
  for (let r = 4; r <= last; r++) {
    const row = ws.getRow(r);
    row.getCell(1).value = r - 3;
    row.getCell(14).value = { formula: `IF(L${r}+M${r}=0,"",L${r}+M${r}*2)` };
    row.getCell(20).value = { formula: `IF(R${r}="","",R${r}*L${r})` };
    row.getCell(21).value = { formula: `IF(S${r}="","",S${r}*M${r})` };
    row.getCell(22).value = { formula: `IF(T${r}&U${r}="","",N(T${r})+N(U${r}))` };
    for (let c = 1; c <= COLUMNS.length; c++) {
      const cell = row.getCell(c);
      cell.font = { size: 9 };
      cell.border = border;
    }
  }

  // Drop-down lists (other values are still accepted: OOG +4, a port name, an agent code ...)
  const agentRange = customers.length ? `Lists!$A$2:$A$${customers.length + 1}` : null;
  const portRange = ports.length ? `Lists!$D$2:$D$${ports.length + 1}` : null;
  const list = (formula) => ({ type: 'list', allowBlank: true, showErrorMessage: false, formulae: [formula] });
  for (let r = 4; r <= last; r++) {
    ws.getCell(`G${r}`).dataValidation = list(`"${STATUS_LIST.join(',')}"`);
    ws.getCell(`I${r}`).dataValidation = list(`"${TYPE_LIST.join(',')}"`);
    if (agentRange) ws.getCell(`F${r}`).dataValidation = list(agentRange);
    if (portRange) { ws.getCell(`J${r}`).dataValidation = list(portRange); ws.getCell(`K${r}`).dataValidation = list(portRange); }
  }

  // ── Sheet 2: How to fill ───────────────────────────────────────────────────
  const how = wb.addWorksheet('How to fill');
  how.columns = [{ width: 22 }, { width: 100 }];
  const rules = [
    ['How to fill', 'One row per customer and route. Rows without Customer, POL, POD and a volume are skipped. Do not change the two header rows.'],
    ['Round', 'Chosen on the import screen; one round per file. The voyage of each row is found by the system from its POL and POD.'],
    ['Customer', 'The customer of the estimate (Agents/Customers master data), name or code (case, spaces and punctuation are ignored). Optional: an unknown name is listed and the row is saved without a customer. The agent is NOT in the sheet: choose it on the import screen. See the Lists sheet.'],
    ['Booking Status', 'CONFIRMED = Confirmed. PROJECTED or PROSPECT (or empty) = Pending.'],
    ['Comm', 'Commodity, free text (e.g. Rice, MIX).'],
    ['Type (Dry /DG)', 'Normal = Dry containers. OT ... (OT IG, OT OOG) = Open Top. OOG +3 and other notes are kept in the remarks; TEU is still counted by container size. DG sets dangerous goods.'],
    ['POL / POD', 'Port name or UN/LOCODE (e.g. INNSA, SAJED). Short codes NSA, IXY, PZU, JED are also accepted. Both ports must be on the chosen round.'],
    ['Volume 20\' / 40\'', 'Number of containers of each size (whole numbers). At least one of the two.'],
    ['Tonnage Total', 'Total weight of the row in metric tons. It is split between the 20\' and 40\' containers by TEU.'],
    ['Not read', 'Grey columns: Vessel/Voy, Booking #, Quotation #, Booking Party, Teus, tonnage 20\'/40\', Slot Rev, Revenue. TEU is computed by the system (20\' = 1, 40\' = 2); the rate of an estimate is 0.'],
    ['Container types', 'A row uses the system\'s Dry or Open Top type of that size. If the type does not exist (see Lists) the row is refused.'],
    ['Re-import', 'Importing the same file again creates the estimates again (no duplicate check).'],
  ];
  rules.forEach(([k, v], i) => {
    const row = how.getRow(i + 1);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(1).font = { bold: true, size: i === 0 ? 12 : 10 };
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(1).alignment = { vertical: 'top' };
  });

  // ── Sheet 3: Lists (agents, the round's ports, container types) ────────────
  const ls = wb.addWorksheet('Lists');
  ls.columns = [{ width: 30 }, { width: 14 }, { width: 3 }, { width: 10 }, { width: 28 }, { width: 3 }, { width: 12 }, { width: 8 }, { width: 10 }];
  const head = (c, text) => { const cell = ls.getRow(1).getCell(c); cell.value = text; cell.font = { bold: true }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } }; };
  head(1, 'Customer name'); head(2, 'Customer code');
  head(4, 'Port code'); head(5, 'Port name');
  head(7, 'Container type'); head(8, 'Size'); head(9, 'Type');
  customers.forEach((a, i) => { ls.getRow(i + 2).getCell(1).value = a.customerName; ls.getRow(i + 2).getCell(2).value = a.customerCode || ''; });
  if (ports.length) ports.forEach((p, i) => { ls.getRow(i + 2).getCell(4).value = p.code || p.name; ls.getRow(i + 2).getCell(5).value = p.name || ''; });
  else ls.getRow(2).getCell(5).value = 'Choose a round before downloading to list its ports';
  containerTypes.filter((t) => ['20ft', '40ft'].includes(t.size) && ['Dry', 'Open Top'].includes(t.type))
    .forEach((t, i) => { const r = ls.getRow(i + 2); r.getCell(7).value = t.code; r.getCell(8).value = t.size; r.getCell(9).value = t.type; });
  ls.views = [{ state: 'frozen', ySplit: 1 }];

  return wb.xlsx.writeBuffer();
};

module.exports = { buildEstimateTemplate, COLUMNS, STATUS_LIST, TYPE_LIST, DATA_ROWS };
