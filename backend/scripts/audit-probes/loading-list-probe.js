'use strict';
// Probe for the loading list Final Loading import + operational overview (2026-12-07). Runs against a RUNNING dev server on the
// disposable test DB, Creates ZL* fixtures (vessel, service/route
// INNSA-INIXY-SAJED-SDPZU, round, east run, one agent, one 40ft Open Top container type) and removes them afterwards.
//   node scripts/audit-probes/loading-list-probe.js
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

(async () => {
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');

  // ── fixtures ────────────────────────────────────────────────────────────────
  const byName = async (n) => list(await admin.get(`/locations/ports?limit=20&search=${encodeURIComponent(n)}`)).find((p) => p.code);
  const P = [await byName('Nhava Sheva'), await byName('Kandla'), await byName('Jeddah Islamic'), await byName('Port Sudan')];
  const codes = P.map((p) => p && p.code);
  probe('LL-00', 'Ports INNSA, INIXY, SAJED, SDPZU exist (INNSA added 2026-12-02)', 'INNSA,INIXY,SAJED,SDPZU', codes.join(','), codes.join(',') === 'INNSA,INIXY,SAJED,SDPZU');
  if (P.some((p) => !p)) throw new Error('ports missing');
  const leg = (p) => ({ countryId: id(p.countryId), cityId: id(p.cityId), portId: id(p) });
  const rev = list(await admin.get('/ledger/account-lookup?rule=revenue'))[0]._id;

  const ag = await admin.post('/agents', { agentCode: `ZL${RUN}`, agentName: `ZL Probe Agent ${RUN}`, nameAr: 'وكيل', defaultCurrency: 'usd', portId: id(P[0]), roles: ['Port'] });
  if (ag.status !== 201) throw new Error('agent fixture: ' + sum(ag));
  cleanup.push(() => admin.del(`/agents/${ag.data._id}`));
  const vessel = await admin.post('/vessels', { vesselCode: `ZLV${RUN}`, vesselName: `ZL Probe Vessel ${RUN}`, ownershipType: 'Owned', imoNumber: String(7200000 + Math.floor(Math.random() * 899999)), callSign: `ZL${RUN}`, capacity: 1000, defaultDailyHireRate: 100 });
  if (vessel.status !== 201) throw new Error('vessel fixture: ' + sum(vessel));
  cleanup.push(() => admin.del(`/vessels/${vessel.data._id}`));
  const svc = await admin.post('/services', { serviceCode: `ZLS${RUN}`, serviceName: `ZL Probe Service ${RUN}`, revenueAccountId: rev });
  if (svc.status !== 201) throw new Error('service fixture: ' + sum(svc));
  cleanup.push(() => admin.del(`/services/${svc.data._id}`));
  const rt = await admin.put(`/services/${svc.data._id}/route`, { legs: P.map(leg) });
  if (rt.status !== 200) throw new Error('route fixture: ' + sum(rt));
  const round = await admin.post('/rounds', { serviceId: svc.data._id, vesselId: vessel.data._id, roundName: `ZL Probe Round ${RUN}`, startDate: '2031-01-01', endDate: '2031-04-01', status: 'Active' });
  if (round.status !== 201) throw new Error('round fixture: ' + sum(round));
  const RID = round.data.round._id;
  cleanup.unshift(() => admin.del(`/rounds/${RID}`));
  const legs = list(await admin.get(`/voyages/round-ports/${RID}`));
  const vy = await admin.post('/voyages', { roundId: RID, direction: 'East', fromLegKey: legs[0].legKey, toLegKey: legs[3].legKey, voyageName: 'ZL east' });
  if (vy.status !== 201) throw new Error('voyage fixture: ' + sum(vy));
  cleanup.unshift(() => admin.del(`/voyages/${vy.data._id}`));


  // ── loading list rows (the FLOW MARINE template columns), container numbers with a valid check digit ──────
  const LLg = require('../../src/modules/bookings/loadingList.logic');
  const mk = (pre, n) => { for (let d = 0; d < 10; d++) { const c = pre + String(n).padStart(6, '0') + d; if (LLg.checkDigitOk(c)) return c; } };
  const C1 = mk('ZLAU', 100001 + Number(Date.now() % 800000)), C2 = mk('ZLBU', 200001 + Number(Date.now() % 700000)), C3 = mk('ZLCU', 300001 + Number(Date.now() % 600000));
  const row = (c, o = {}) => ({ containerNumber: c, isoCode: '22G1', containerStatus: 'Full', lineCode: 'MSC', boxOperator: 'MSC', moveType: 'EXPORT', terminalStatus: 'IN_TERMINAL', vgm: '18000', pol: 'INNSA', pod: 'SAJED', fpod: '', dg: '', imdgCode: '', oogDim: '', podAgentDetails: 'Agent A', ...o });
  const good = [row(C1), row(C2, { isoCode: '42G1', containerStatus: 'Empty', vgm: '', lineCode: 'CMA' }), row(C3, { terminalStatus: 'HOLD_STOP', vgm: '20000' })];
  const AG = id(ag.data);

  console.log('\n[1] Preview');
  const pv = await admin.post('/bookings/import/preview', { rows: [...good, row(C1)], agentId: AG, roundId: RID, importType: 'finalLoading' });
  const prow = pv.data || [];
  probe('LL-01', 'Preview: ISO code gives the container type, blank rate accepted, audit flag computed, duplicate flagged', '4 rows, flags OK / OK / CRITICAL: HOLD / STOP / CRITICAL: DUPLICATE CNTR', `${sum(pv)} ${prow.map((r) => r._auditFlag + '/' + r._rowStatus).join(' | ')}`,
    pv.status === 200 && prow.length === 4 && prow[0]._auditFlag === 'OK' && prow[1]._auditFlag === 'OK' && prow[2]._auditFlag === 'CRITICAL: HOLD / STOP' && prow[3]._auditFlag === 'CRITICAL: DUPLICATE CNTR' && prow[3]._rowStatus === 'invalid' && !!prow[0]._resolvedCt);

  // an estimate of the same agent and round, to prove Final Loading leaves estimates alone
  const est = await admin.post('/bookings/manual/import/save', { rows: [{ sheetRow: '1', customer: '', status: 'CONFIRMED', type: 'Dry', pol: 'INNSA', pod: 'SAJED', qty20: '2', qty40: '0', tonnage: '' }], roundId: RID, agentId: AG });
  probe('LL-02', 'Fixture: one estimate on the round', '201, 1 created', sum(est) + ' n=' + est.data?.createdCount, est.status === 201 && est.data?.createdCount === 1);
  const estBefore = list(await admin.get(`/bookings/manual?roundId=${RID}&limit=50`));
  cleanup.unshift(async () => { for (const b of list(await admin.get(`/bookings/manual?roundId=${RID}&limit=50`))) await admin.del(`/bookings/manual/${b._id}`); });

  console.log('\n[2] Save as Final Loading');
  const bad = await admin.post('/bookings/import/save', { rows: [...good, row(C1)], agentId: AG, roundId: RID, importType: 'finalLoading' });
  probe('LL-03', 'A file with an invalid row (duplicate) is refused whole', '400', sum(bad), bad.status === 400);
  const sv = await admin.post('/bookings/import/save', { rows: good, agentId: AG, roundId: RID, importType: 'finalLoading' });
  probe('LL-04', 'Save the loading list as Final Loading', '201, 3 created, 3 marked', `${sum(sv)} created=${sv.data?.created?.length} marked=${sv.data?.markedFinalLoading?.length}`, sv.status === 201 && sv.data?.created?.length === 3 && sv.data?.markedFinalLoading?.length === 3);
  const bks = list(await admin.get(`/bookings?roundId=${RID}&limit=50`));
  cleanup.unshift(async () => { for (const b of bks) await admin.del(`/bookings/${b._id}`); });
  const b1 = bks.find((b) => b.containerNumber === C1);
  probe('LL-05', 'Stored: status Final Loading, rate 0, loading list columns kept', 'Final Loading, freight 0, iso 22G1, line MSC, EXPORT, IN_TERMINAL, flag OK', b1 ? `${b1.status} ${b1.totalFreight} ${b1.isoCode} ${b1.lineCode} ${b1.moveType} ${b1.terminalStatus} ${b1.auditFlag} agentPod=${b1.podAgentDetails}` : 'missing',
    !!b1 && b1.status === 'Final Loading' && b1.totalFreight === 0 && b1.isoCode === '22G1' && b1.lineCode === 'MSC' && b1.moveType === 'EXPORT' && b1.terminalStatus === 'IN_TERMINAL' && b1.auditFlag === 'OK' && b1.podAgentDetails === 'Agent A');
  const estAfter = list(await admin.get(`/bookings/manual?roundId=${RID}&limit=50`));
  probe('LL-06', 'Final Loading does NOT remove or cancel the estimates (they are removed by hand)', 'same count, none Cancelled', `before=${estBefore.length} after=${estAfter.length} statuses=${[...new Set(estAfter.map((e) => e.status))]}`, estBefore.length === 1 && estAfter.length === 1 && estAfter.every((e) => e.status !== 'Cancelled'));

  console.log('\n[3] Overview above the operational rows');
  const ov = await admin.get(`/bookings/loading-overview?roundId=${RID}`);
  const t = ov.data?.totals || {};
  const lst = await admin.get(`/bookings?roundId=${RID}&limit=50`);
  probe('LL-07', 'Overview totals match the rows (20ft + 40ft + 20ft = 4 TEU, weight in MT)', '3 bookings, 20ft 2, 40ft 1, TEU 4, 38 MT', `${sum(ov)} bookings=${t.bookings} u20=${t.units20} u40=${t.units40} teu=${t.teu} mt=${t.weightMT} listTotal=${lst.body?.pagination?.total}`,
    ov.status === 200 && t.bookings === 3 && t.units20 === 2 && t.units40 === 1 && t.teu === 4 && t.weightMT === 38 && lst.body?.pagination?.total === 3);
  const lines = (ov.data?.byLine || []).map((l) => l.lineCode + ':' + l.teu);
  probe('LL-08', 'Per line code and audit counts', '2 line codes (CMA 2 TEU, MSC 2 TEU); audit ok 2, critical 1', `${lines.join(',')} audit=${JSON.stringify(ov.data?.audit)}`, (ov.data?.byLine || []).length === 2 && ov.data?.audit?.critical === 1 && ov.data?.audit?.ok === 2);

  for (const fn of cleanup) { try { await fn(); } catch { /* best effort */ } }
  const badp = out.filter((o) => !o.ok);
  console.log(`\n${out.length} probes, ${badp.length} defects: ${badp.map((b) => b.key).join(', ')}`);
})().catch((e) => { console.error('probe aborted:', e); process.exit(2); });
