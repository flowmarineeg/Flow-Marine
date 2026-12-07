'use strict';
// Probe for the estimate (Layer 1) Excel import, sprint 2026-12-02 Sprint A. Runs against a RUNNING dev server on the
// disposable test DB, with the real example sheet in docs/booking. Creates ZE* fixtures (vessel, service/route
// INNSA-INIXY-SAJED-SDPZU, round, east run, one agent, one 40ft Open Top container type) and removes them afterwards.
//   node scripts/audit-probes/estimate-import-probe.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const RUN = Date.now().toString(36).toUpperCase().slice(-5);
const out = [];

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) throw new Error(`login ${email} -> ${r.status}`);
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
    return { status: r.status, data: json?.data, message: json?.message, body: json };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b ?? {}); }
  put(u, b) { return this.req('PUT', u, b); } del(u) { return this.req('DELETE', u); }
}
const list = (r) => (Array.isArray(r.data) ? r.data : []);
const id = (x) => String(x?._id || x);
const probe = (key, title, expected, observed, ok) => {
  out.push({ key, title, expected, observed, ok });
  console.log(`${ok ? 'ok    ' : 'DEFECT'} ${key}  ${title}\n         expected: ${expected}\n         observed: ${observed}`);
};
const sum = (r) => `${r.status} ${r.message || ''}`.trim();
const cleanup = [];

const loadMatrix = async () => {
  const dir = path.join(__dirname, '..', '..', '..', 'docs', 'booking');
  const f = fs.readdirSync(dir).find((n) => /senator/i.test(n) && n.endsWith('.xlsx'));
  if (!f) throw new Error('example sheet not found in docs/booking');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path.join(dir, f));
  // Same shape as the browser sends (SheetJS): a merged cell keeps its text only in its top-left cell (2026-12-03 fix).
  const matrix = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, (r, i) => {
    const vals = [];
    r.eachCell({ includeEmpty: true }, (c, col) => {
      const v = c.value;
      vals[col - 1] = c.isMerged && c.master.address !== c.address ? ''
        : (v && v.result !== undefined ? v.result : (v && v.richText ? v.richText.map((t) => t.text).join('') : v));
    });
    matrix[i - 1] = vals;
  });
  for (let i = 0; i < matrix.length; i++) if (!matrix[i]) matrix[i] = [];
  return matrix;
};

(async () => {
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  const matrix = await loadMatrix();

  // ── fixtures ────────────────────────────────────────────────────────────────
  const byName = async (n) => list(await admin.get(`/locations/ports?limit=20&search=${encodeURIComponent(n)}`)).find((p) => p.code);
  const P = [await byName('Nhava Sheva'), await byName('Kandla'), await byName('Jeddah Islamic'), await byName('Port Sudan')];
  const codes = P.map((p) => p && p.code);
  probe('EI-00', 'Ports INNSA, INIXY, SAJED, SDPZU exist (INNSA added 2026-12-02)', 'INNSA,INIXY,SAJED,SDPZU', codes.join(','), codes.join(',') === 'INNSA,INIXY,SAJED,SDPZU');
  if (P.some((p) => !p)) throw new Error('ports missing');
  const leg = (p) => ({ countryId: id(p.countryId), cityId: id(p.cityId), portId: id(p) });
  const rev = list(await admin.get('/ledger/account-lookup?rule=revenue'))[0]._id;

  const ag = await admin.post('/agents', { agentCode: `ZE${RUN}`, agentName: `ZE Probe Agent ${RUN}`, nameAr: 'وكيل', defaultCurrency: 'usd', portId: id(P[0]), roles: ['Port'] });
  if (ag.status !== 201) throw new Error('agent fixture: ' + sum(ag));
  cleanup.push(() => admin.del(`/agents/${ag.data._id}`));
  const ct = await admin.post('/container-types', { code: `ZE${RUN}OT`, size: '40ft', type: 'Open Top' });
  if (ct.status !== 201) throw new Error('container type fixture: ' + sum(ct));
  cleanup.push(() => admin.del(`/container-types/${ct.data._id}`));
  const vessel = await admin.post('/vessels', { vesselCode: `ZEV${RUN}`, vesselName: `ZE Probe Vessel ${RUN}`, ownershipType: 'Owned', imoNumber: String(7200000 + Math.floor(Math.random() * 899999)), callSign: `ZE${RUN}`, capacity: 1000, defaultDailyHireRate: 100 });
  if (vessel.status !== 201) throw new Error('vessel fixture: ' + sum(vessel));
  cleanup.push(() => admin.del(`/vessels/${vessel.data._id}`));
  const svc = await admin.post('/services', { serviceCode: `ZES${RUN}`, serviceName: `ZE Probe Service ${RUN}`, revenueAccountId: rev });
  if (svc.status !== 201) throw new Error('service fixture: ' + sum(svc));
  cleanup.push(() => admin.del(`/services/${svc.data._id}`));
  const rt = await admin.put(`/services/${svc.data._id}/route`, { legs: P.map(leg) });
  if (rt.status !== 200) throw new Error('route fixture: ' + sum(rt));
  const round = await admin.post('/rounds', { serviceId: svc.data._id, vesselId: vessel.data._id, roundName: `ZE Probe Round ${RUN}`, startDate: '2031-01-01', endDate: '2031-04-01', status: 'Active' });
  if (round.status !== 201) throw new Error('round fixture: ' + sum(round));
  const RID = round.data.round._id;
  cleanup.unshift(() => admin.del(`/rounds/${RID}`));
  const legs = list(await admin.get(`/voyages/round-ports/${RID}`));
  const vy = await admin.post('/voyages', { roundId: RID, direction: 'East', fromLegKey: legs[0].legKey, toLegKey: legs[3].legKey, voyageName: 'ZE east' });
  if (vy.status !== 201) throw new Error('voyage fixture: ' + sum(vy));
  cleanup.unshift(() => admin.del(`/voyages/${vy.data._id}`));

  // ── 1. preview of the sheet as it is: ports and voyages resolve, the 55 customers are not agents yet ─────────
  console.log('\n[1] Preview, raw sheet');
  const pv = await admin.post('/bookings/manual/import/preview', { matrix, roundId: RID, agentId: id(ag.data) });
  const rows = pv.data?.rows || []; const s = pv.data?.summary || {};
  probe('EI-01', 'Preview of the example sheet', '200, 60 rows', `${sum(pv)} rows=${rows.length}`, pv.status === 200 && rows.length === 60);
  const portErr = rows.filter((r) => r._errors.some((e) => /^P(OL|OD) /.test(e) || /No voyage/.test(e)));
  probe('EI-02', 'Every port code of the sheet resolves (short codes through the alias file) and every row finds the east run', '0 port / voyage errors', `${portErr.length} rows; alias warnings=${rows.filter((r) => r._warnings.some((w) => /read as/.test(w))).length}`, portErr.length === 0);
  probe('EI-03', 'The agent is chosen on the screen: sheet customers that are not in the master data are warnings, rows stay valid', 'valid 60, unknownCustomers > 40', `valid=${s.valid} invalid=${s.invalid} unknownCustomers=${(s.unknownCustomers || []).length}`, s.valid === 60 && (s.unknownCustomers || []).length > 40);
  probe('EI-04', 'Totals by system rule', '468 x 20ft, 137 x 40ft', `units20=${s.units20} units40=${s.units40}`, s.units20 === 468 && s.units40 === 137);

  // ── 2. every customer replaced by one fixture agent: the file is valid ───────────────────────────────────
  console.log('\n[2] Preview and save, every row assigned to one fixture agent; one row carries a real master-data customer');
  const cust = list(await admin.get('/customers?limit=1'))[0];
  const parsed = rows.map((r, i) => ({ sheetRow: r.sheetRow, sr: r.sr, customer: i === 0 && cust ? cust.customerName : r.customer, status: r.status, commodity: r.commodity, type: r.type, pol: r.pol, pod: r.pod, qty20: r.qty20, qty40: r.qty40, tonnage: r.tonnage }));
  const pv2 = await admin.post('/bookings/manual/import/preview', { rows: parsed, roundId: RID, agentId: id(ag.data) });
  const s2 = pv2.data?.summary || {};
  probe('EI-05', 'Preview with a known agent', '60 valid, 468 x 20ft, 137 x 40ft, 742 TEU, 16876 t', `valid=${s2.valid} 20ft=${s2.units20} 40ft=${s2.units40} teu=${s2.teu} t=${s2.tonnage}`, s2.valid === 60 && s2.units20 === 468 && s2.units40 === 137 && s2.teu === 742 && Math.round(s2.tonnage) === 16876);
  const oog = (pv2.data?.rows || []).find((r) => /OOG \+3/.test(r.type));
  probe('EI-06', 'OOG +3 row: system TEU (2), remark kept, warning shown', 'teu 2, remarks "OOG +3", warning', `teu=${oog?._teu} remarks=${oog?._remarks} warn=${(oog?._warnings || []).length}`, oog && oog._teu === 2 && oog._remarks === 'OOG +3' && oog._warnings.length >= 1);

  const sv = await admin.post('/bookings/manual/import/save', { rows: parsed, roundId: RID, agentId: id(ag.data) });
  probe('EI-07', 'Save', '201, 60 estimates', `${sum(sv)} created=${sv.data?.createdCount}`, sv.status === 201 && sv.data?.createdCount === 60);
  const mb = list(await admin.get(`/bookings/manual?roundId=${RID}&limit=200`));
  cleanup.unshift(async () => { for (const b of mb) await admin.del(`/bookings/manual/${b._id}`); });
  const teu = mb.reduce((a, b) => a + b.totalTEU, 0);
  probe('EI-08', 'Stored estimates', '60 rows, Estimate kind, 742 TEU, rate 0, all Confirmed, voyage = the east run', `n=${mb.length} teu=${teu} kinds=${[...new Set(mb.map((b) => b.kind))]} status=${[...new Set(mb.map((b) => b.status))]} freight=${mb.reduce((a, b) => a + b.totalFreight, 0)}`,
    mb.length === 60 && teu === 742 && mb.every((b) => b.kind === 'Estimate' && b.status === 'Confirmed' && b.totalFreight === 0 && id(b.voyageId) === id(vy.data)));
  probe('EI-08b', 'Every estimate belongs to the chosen agent; the master-data customer is linked, unknown ones are kept in the remarks', 'agentId = fixture, 1 customerId (if a customer exists), others none', `agents=${[...new Set(mb.map((b) => id(b.agentId)))].length} withCustomer=${mb.filter((b) => b.customerId).length}`,
    mb.every((b) => id(b.agentId) === id(ag.data)) && mb.filter((b) => b.customerId).length === (cust ? 1 : 0) && mb.filter((b) => !b.customerId).every((b) => /Customer \(sheet\):/.test(b.remarks || '')));
  const kg = mb.reduce((a, b) => a + b.cargoRows.reduce((x, r) => x + (r.vgm || 0), 0), 0);
  probe('EI-09', 'Tonnage kept as vgm (kg) on the cargo rows', '16,876,000 kg', String(Math.round(kg)), Math.abs(kg - 16876000) < 5);
  const ot = mb.filter((b) => b.cargoRows.some((r) => r.containerTypeId?.type === 'Open Top'));
  probe('EI-10', 'OT rows use the Open Top container type', '>= 4 bookings', String(ot.length), ot.length >= 4);

  // ── 3. refusals ──────────────────────────────────────────────────────────────
  console.log('\n[3] Refusals');
  const bad1 = await admin.post('/bookings/manual/import/save', { rows: [{ ...parsed[0], pol: 'XXX' }], roundId: RID, agentId: id(ag.data) });
  probe('EI-11', 'Save with only invalid rows', '400, nothing saved', sum(bad1), bad1.status === 400);
  const noRound = await admin.post('/bookings/manual/import/preview', { rows: parsed, roundId: '', agentId: id(ag.data) });
  probe('EI-12', 'No round', '400', sum(noRound), noRound.status === 400);
  const noAgent = await admin.post('/bookings/manual/import/preview', { rows: parsed, roundId: RID });
  probe('EI-12b', 'No agent', '400 Agent is required', sum(noAgent), noAgent.status === 400 && /Agent is required/.test(noAgent.message || ''));
  const badSheet = await admin.post('/bookings/manual/import/preview', { matrix: [['a', 'b'], [1, 2]], roundId: RID, agentId: id(ag.data) });
  probe('EI-13', 'A file without the layout', '400 header not found', sum(badSheet), badSheet.status === 400 && /Header not found/.test(badSheet.message || ''));
  const mixed = await admin.post('/bookings/manual/import/save', { rows: [parsed[0], { ...parsed[1], pol: 'XXX' }], roundId: RID, agentId: id(ag.data) });
  probe('EI-14', 'Mixed file: valid rows saved, the bad one reported', '201, 1 created, 1 failed', `${sum(mixed)} created=${mixed.data?.createdCount} failed=${mixed.data?.failed?.length}`, mixed.status === 201 && mixed.data?.createdCount === 1 && mixed.data?.failed?.length === 1);
  const mb2 = list(await admin.get(`/bookings/manual?roundId=${RID}&limit=200`));
  cleanup.unshift(async () => { for (const b of mb2) await admin.del(`/bookings/manual/${b._id}`); });

  // ── 4. partner user ──────────────────────────────────────────────────────────
  console.log('\n[4] Partner user');
  try {
    const pu = await new Client().login('partner@logistics.com', 'Demo@123456');
    const pr = await pu.post('/bookings/manual/import/save', { rows: [{ ...parsed[2], status: 'CONFIRMED' }], roundId: RID, agentId: id(ag.data) });
    const mb3 = list(await admin.get(`/bookings/manual?roundId=${RID}&limit=200`));
    const mine = mb3.filter((b) => b.source === 'PartnerUser');
    cleanup.unshift(async () => { for (const b of mine) await admin.del(`/bookings/manual/${b._id}`); });
    probe('EI-15', 'Partner user imports: own partner label, Pending, Estimate', '201, source PartnerUser, status Pending', `${sum(pr)} n=${mine.length} status=${mine[0]?.status} partner=${mine[0]?.partnerId ? 'set' : 'none'}`, pr.status === 201 && mine.length === 1 && mine[0].status === 'Pending' && !!mine[0].partnerId && mine[0].kind === 'Estimate');
  } catch (e) { probe('EI-15', 'Partner user imports', 'login ok', String(e.message), false); }

  // ── cleanup ─────────────────────────────────────────────────────────────────
  for (const fn of cleanup) { try { await fn(); } catch { /* best effort */ } }
  const bad = out.filter((o) => !o.ok);
  console.log(`\n${out.length} probes, ${bad.length} defects: ${bad.map((b) => b.key).join(', ')}`);
  const outDir = path.join(__dirname, '..', '..', '..', 'probe-results');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'estimate-import-probe.result.json'), JSON.stringify(out, null, 2));
})().catch((e) => { console.error('probe aborted:', e); process.exit(2); });
