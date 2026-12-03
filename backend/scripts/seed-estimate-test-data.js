'use strict';
// Test data for the ESTIMATED bookings view (Bookings -> Estimated, Voyage Details), sprint
// sprints/estimate-import-fix-2026-12-03-sprint.md Sprint C (owner D1: own test round + voyage, then estimates written
// by Claude, entered through the estimate Excel import).
//
// Runs against a RUNNING dev server (like the audit probes), so every record goes through the real services:
//   ZT vessel + service (route INNSA > INIXY > SAJED > SDPZU) + Active round + East run and West return,
//   8 ZT test agents, then ~30 estimates written into the downloadable template (sheet layout) and imported.
// The filled sheet is also saved to docs/booking/ZT-estimate-test-data.xlsx so the import can be tried by hand
// (preview only: importing it again creates the estimates again).
//
//   node scripts/seed-estimate-test-data.js            create (skips if the ZT round already exists)
//   node scripts/seed-estimate-test-data.js --remove   delete exactly what this script created
//
// Refuses any database other than `test` (the disposable test DB).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { buildEstimateTemplate } = require('../src/modules/bookings/estimateTemplate');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const REMOVE = process.argv.includes('--remove');
const OUT_FILE = path.join(__dirname, '..', '..', 'docs', 'booking', 'ZT-estimate-test-data.xlsx');

const VESSEL = { vesselCode: 'ZTVEST', vesselName: 'ZT Estimate Test Vessel' };
const SERVICE = { serviceCode: 'ZTSEST', serviceName: 'ZT Estimate Test Service' };
const ROUND_NAME = 'ZT Estimate Test Round';
const AGENTS = [
  ['ZTGULF', 'ZT Gulf Line'], ['ZTRSEA', 'ZT Red Sea Cargo'], ['ZTARAB', 'ZT Arabian Freight'], ['ZTINDS', 'ZT Indus Shipping'],
  ['ZTNILE', 'ZT Nile Logistics'], ['ZTCOAS', 'ZT Coastal Agencies'], ['ZTOCBR', 'ZT Ocean Bridge'], ['ZTSAHA', 'ZT Sahara Trading'],
];
const PORT_NAMES = ['Nhava Sheva', 'Kandla', 'Jeddah Islamic', 'Port Sudan']; // INNSA, INIXY, SAJED, SDPZU

// The estimates, in the sheet's own words (Customer by name or code, CONFIRMED / PROJECTED, short or UN/LOCODE ports).
// [customer, status, comm, type, pol, pod, 20', 40', tonnage t]
const ROWS = [
  // East run INNSA > INIXY > SAJED > SDPZU
  ['ZT Gulf Line', 'CONFIRMED', 'Rice', 'Normal', 'INNSA', 'SAJED', 24, 8, 690],
  ['ZT Gulf Line', 'PROJECTED', 'MIX', 'Normal', 'INNSA', 'SDPZU', 10, 4, 300],
  ['ZTRSEA', 'CONFIRMED', 'General', 'Normal', 'NSA', 'JED', 12, 0, 250],
  ['ZT Red Sea Cargo', 'CONFIRMED', 'Rice', 'Normal', 'NSA', 'PZU', 30, 10, 980],
  ['ZT Arabian Freight', 'CONFIRMED', 'Sugar', 'Normal', 'INIXY', 'SAJED', 18, 6, 520],
  ['ZT Arabian Freight', 'PROJECTED', 'MIX', 'OOG +3', 'INIXY', 'SDPZU', 0, 1, 18],
  ['ZTINDS', 'CONFIRMED', 'Textiles', 'Normal', 'IXY', 'JED', 6, 12, 310],
  ['ZT Indus Shipping', 'PROJECTED', 'Rice', 'Normal', 'IXY', 'PZU', 20, 0, 420],
  ['ZT Nile Logistics', 'CONFIRMED', 'Machinery', 'OT IG', 'INNSA', 'SAJED', 4, 0, 60],
  ['ZT Nile Logistics', 'CONFIRMED', 'Steel', 'Normal', 'INNSA', 'INIXY', 8, 2, 230],
  ['ZT Coastal Agencies', 'CONFIRMED', 'Spices', 'Normal', 'INNSA', 'SDPZU', 14, 0, 210],
  ['ZTOCBR', 'PROJECTED', 'General', 'Normal', 'INIXY', 'SDPZU', 0, 6, 140],
  ['ZT Ocean Bridge', 'CONFIRMED', 'Rice', 'Normal', 'SAJED', 'SDPZU', 16, 4, 470],
  ['ZT Sahara Trading', 'CONFIRMED', 'Sugar', 'Normal', 'INNSA', 'SAJED', 22, 0, 480],
  ['ZT Sahara Trading', 'PROSPECT', 'MIX', 'Normal', 'NSA', 'IXY', 5, 5, 175],
  ['ZT Gulf Line', 'CONFIRMED', 'Chemicals (non-DG)', 'Normal', 'INIXY', 'SAJED', 0, 10, 240],
  ['ZT Coastal Agencies', 'PROJECTED', 'Tiles', 'Normal', 'INIXY', 'SAJED', 12, 0, 300],
  ['ZT Red Sea Cargo', 'CONFIRMED', 'Machinery', 'OT OOG', 'INNSA', 'SDPZU', 2, 0, 38],
  // West return SDPZU > SAJED > INIXY > INNSA
  ['ZT Nile Logistics', 'CONFIRMED', 'Sesame', 'Normal', 'SDPZU', 'INNSA', 20, 0, 400],
  ['ZT Nile Logistics', 'PROJECTED', 'Cotton', 'Normal', 'PZU', 'NSA', 0, 8, 160],
  ['ZT Sahara Trading', 'CONFIRMED', 'Gum Arabic', 'Normal', 'SDPZU', 'INIXY', 10, 0, 190],
  ['ZT Arabian Freight', 'CONFIRMED', 'Scrap', 'Normal', 'SAJED', 'INNSA', 6, 6, 330],
  ['ZT Arabian Freight', 'PROJECTED', 'Empties', 'Normal', 'JED', 'NSA', 15, 15, 120],
  ['ZT Ocean Bridge', 'CONFIRMED', 'Dates', 'Normal', 'SAJED', 'INIXY', 8, 0, 150],
  ['ZT Coastal Agencies', 'CONFIRMED', 'Plastics', 'Normal', 'SDPZU', 'SAJED', 4, 4, 140],
  ['ZT Indus Shipping', 'PROJECTED', 'MIX', 'Normal', 'INIXY', 'INNSA', 6, 0, 90],
  ['ZT Gulf Line', 'CONFIRMED', 'Paper', 'Normal', 'SAJED', 'INNSA', 0, 12, 260],
  ['ZT Red Sea Cargo', 'CONFIRMED', 'Livestock feed', 'Normal', 'SDPZU', 'INNSA', 9, 3, 260],
];

// ── helpers ──────────────────────────────────────────────────────────────────
const dbNameOf = (uri) => {
  try { const p = new URL(uri).pathname.replace(/^\//, ''); return p || 'test'; } catch { return null; } // mongoose default = test
};
class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) throw new Error(`login -> ${r.status} (is the dev server running on ${BASE}?)`);
    this.token = (r.headers.getSetCookie().find((c) => c.startsWith('token=')) || '').split(';')[0].slice(6);
    this.csrf = r.headers.get('x-csrf-token');
    return this;
  }
  async req(method, url, body) {
    const headers = { Cookie: `token=${this.token}` };
    if (method !== 'GET') headers['X-CSRF-Token'] = this.csrf;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(`${BASE}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await r.json(); } catch { /* */ }
    return { status: r.status, data: json?.data, message: json?.message, pagination: json?.pagination };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b ?? {}); }
  put(u, b) { return this.req('PUT', u, b); } del(u) { return this.req('DELETE', u); }
}
const list = (r) => (Array.isArray(r.data) ? r.data : []);
const id = (x) => String(x?._id || x);
const must = (r, what, code = [200, 201]) => {
  if (!code.includes(r.status)) throw new Error(`${what}: ${r.status} ${r.message || ''}`);
  return r.data;
};
const find = async (api, url, pred) => list(await api.get(url)).find(pred) || null;

/** The sheet as the browser sends it (SheetJS shape: a merged cell keeps its text only in its top-left cell). */
const toMatrix = async (buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const matrix = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, (r, i) => {
    const vals = [];
    r.eachCell({ includeEmpty: true }, (c, col) => {
      const v = c.value;
      vals[col - 1] = c.isMerged && c.master.address !== c.address ? ''
        : v && typeof v === 'object' && 'formula' in v ? (v.result ?? '') : (v ?? '');
    });
    matrix[i - 1] = vals;
  });
  for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
  return matrix;
};

// ── remove ───────────────────────────────────────────────────────────────────
const remove = async (api) => {
  const round = await find(api, `/rounds?search=${encodeURIComponent(ROUND_NAME)}&limit=50`, (r) => r.roundName === ROUND_NAME);
  let estimates = 0;
  if (round) {
    const mb = list(await api.get(`/bookings/manual?roundId=${round._id}&limit=1000`));
    for (const b of mb) { must(await api.del(`/bookings/manual/${b._id}`), `delete ${b.bookingNumber}`); estimates++; }
    must(await api.del(`/rounds/${round._id}`), 'delete round'); // also deletes its own voyages
  }
  const svc = await find(api, `/services?search=${SERVICE.serviceCode}&limit=50`, (s) => s.serviceCode === SERVICE.serviceCode);
  if (svc) must(await api.del(`/services/${svc._id}`), 'delete service');
  const vessel = await find(api, `/vessels?search=${VESSEL.vesselCode}&limit=50`, (v) => v.vesselCode === VESSEL.vesselCode);
  if (vessel) must(await api.del(`/vessels/${vessel._id}`), 'delete vessel');
  let agents = 0;
  for (const [code] of AGENTS) {
    const a = await find(api, `/agents?search=${code}&limit=50`, (x) => x.agentCode === code);
    if (a) { must(await api.del(`/agents/${a._id}`), `delete agent ${code}`); agents++; }
  }
  const hadFile = fs.existsSync(OUT_FILE);
  if (hadFile) fs.unlinkSync(OUT_FILE);
  console.log(`Removed: ${estimates} estimates, round ${round ? 'yes' : 'no (not found)'}, service ${svc ? 'yes' : 'no'}, vessel ${vessel ? 'yes' : 'no'}, ${agents} agents, file ${hadFile ? path.basename(OUT_FILE) : "none"}.`);
};

// ── create ───────────────────────────────────────────────────────────────────
const create = async (api) => {
  const existing = await find(api, `/rounds?search=${encodeURIComponent(ROUND_NAME)}&limit=50`, (r) => r.roundName === ROUND_NAME);
  if (existing) {
    const mb = await api.get(`/bookings/manual?roundId=${existing._id}&limit=1`);
    console.log(`Already seeded: ${existing.roundNumber} "${ROUND_NAME}" with ${mb.pagination?.total ?? '?'} estimates. Run with --remove first to rebuild.`);
    return;
  }

  // ports of the route (they exist in the test DB: INNSA added 2026-12-02)
  const P = [];
  for (const n of PORT_NAMES) {
    const p = await find(api, `/locations/ports?limit=20&search=${encodeURIComponent(n)}`, (x) => x.code);
    if (!p) throw new Error(`port "${n}" not found`);
    P.push(p);
  }
  console.log('Route:', P.map((p) => p.code).join(' > '));

  // agents (re-used when a previous run stopped half way)
  const agentIds = [];
  for (const [code, name] of AGENTS) {
    const a = await find(api, `/agents?search=${code}&limit=50`, (x) => x.agentCode === code)
      || must(await api.post('/agents', { agentCode: code, agentName: name, nameAr: 'وكيل اختبار', defaultCurrency: 'usd', portId: id(P[0]), roles: ['Port'] }), `agent ${code}`);
    agentIds.push(a._id);
  }

  const vessel = await find(api, `/vessels?search=${VESSEL.vesselCode}&limit=50`, (v) => v.vesselCode === VESSEL.vesselCode)
    || must(await api.post('/vessels', { ...VESSEL, ownershipType: 'Owned', imoNumber: '9799991', callSign: 'ZTEST', capacity: 1100, defaultDailyHireRate: 100 }), 'vessel');
  const rev = list(await api.get('/ledger/account-lookup?rule=revenue'))[0];
  if (!rev) throw new Error('no revenue account (run seed:chart)');
  let svc = await find(api, `/services?search=${SERVICE.serviceCode}&limit=50`, (s) => s.serviceCode === SERVICE.serviceCode);
  if (!svc) {
    svc = must(await api.post('/services', { ...SERVICE, revenueAccountId: rev._id }), 'service');
    must(await api.put(`/services/${svc._id}/route`, { legs: P.map((p) => ({ countryId: id(p.countryId), cityId: id(p.cityId), portId: id(p) })) }), 'route');
  }

  const start = new Date(Date.now() + 7 * 864e5);
  const end = new Date(start.getTime() + 42 * 864e5);
  const day = (d) => d.toISOString().slice(0, 10);
  const round = must(await api.post('/rounds', { serviceId: svc._id, vesselId: vessel._id, startDate: day(start), endDate: day(end), status: 'Active' }), 'round').round;
  // the server names a new round with its code (2026-12-03); the test round is renamed so it can be found again
  must(await api.put("/rounds/" + round._id, { roundName: ROUND_NAME }), 'round name');
  const legs = list(await api.get(`/voyages/round-ports/${round._id}`));
  const east = must(await api.post('/voyages', { roundId: round._id, direction: 'East', fromLegKey: legs[0].legKey, toLegKey: legs[legs.length - 1].legKey, voyageName: 'ZT East' }), 'east voyage');
  const west = must(await api.post('/voyages', { roundId: round._id, direction: 'West', fromLegKey: legs[legs.length - 1].legKey, toLegKey: legs[0].legKey, voyageName: 'ZT West' }), 'west voyage');
  console.log(`Round ${round.roundNumber} "${ROUND_NAME}" (Active), voyages ${east.voyageNumber} East and ${west.voyageNumber} West.`);

  // the estimates: written into the downloadable template (sheet layout), saved, then imported like a user would
  const lk = must(await api.get(`/bookings/lookups?roundId=${round._id}`), 'lookups');
  const tpl = await buildEstimateTemplate({ agents: lk.agents, ports: lk.ports, containerTypes: lk.containerTypes, title: `${round.roundNumber} - ${ROUND_NAME}` });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(tpl);
  const ws = wb.getWorksheet('Booking Template');
  ROWS.forEach(([customer, status, comm, type, pol, pod, q20, q40, t], i) => {
    const r = ws.getRow(4 + i);
    r.getCell(2).value = `ZT - ${east.voyageNumber}/${west.voyageNumber}`;
    [[6, customer], [7, status], [8, comm], [9, type], [10, pol], [11, pod], [17, t]].forEach(([c, v]) => { r.getCell(c).value = v; });
    if (q20) r.getCell(12).value = q20;
    if (q40) r.getCell(13).value = q40;
  });
  const filled = Buffer.from(await wb.xlsx.writeBuffer());
  fs.writeFileSync(OUT_FILE, filled);

  const matrix = await toMatrix(filled);
  const pv = must(await api.post('/bookings/manual/import/preview', { roundId: round._id, matrix }), 'preview');
  const bad = pv.rows.filter((r) => r._rowStatus !== 'valid');
  if (bad.length) throw new Error(`preview: ${bad.length} rows not valid: ${bad.map((r) => `${r.sr} ${r._errors.join('; ')}`).join(' | ')}`);
  const saved = must(await api.post('/bookings/manual/import/save', { roundId: round._id, matrix }), 'save');

  const s = pv.summary;
  console.log(`Imported ${saved.createdCount} estimates (${saved.created[0]} .. ${saved.created[saved.created.length - 1]}): ${s.units20} x 20', ${s.units40} x 40', ${s.teu} TEU, ${s.tonnage} t; ${saved.failed.length} rows skipped.`);
  console.log(`Sheet saved: ${path.relative(path.join(__dirname, '..', '..'), OUT_FILE)}`);
  console.log(`View: Bookings -> Estimated -> ${VESSEL.vesselName} -> ${round.roundNumber}; or Voyages -> ${VESSEL.vesselName} -> ${east.voyageNumber} / ${west.voyageNumber}.`);
};

(async () => {
  const db = dbNameOf(process.env.MONGODB_URI || '');
  if (db !== 'test') throw new Error(`Refusing: the backend database is "${db}", this script only runs on the disposable "test" DB`);
  const api = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (REMOVE) await remove(api); else await create(api);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
