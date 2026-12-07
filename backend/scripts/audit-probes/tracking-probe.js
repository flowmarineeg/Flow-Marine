'use strict';

// New tracking probe (sprint operations-vessel-hub-2026-12-07, docs/tracking/tracking.md).
// GET /tracking/vessel/:id, PUT /tracking/voyage/:id/calls/:i, off-hire / delays, bunker price, guards.
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/tracking-probe.js
// It writes port call facts on ONE open voyage of the test DB and removes them (and restores the vessel's bunker price) at the end.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const section = (t) => console.log(`\n${t}`);
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) return null;
    this.token = (r.headers.getSetCookie().find((c) => c.startsWith('token=')) || '').split(';')[0].slice(6);
    this.csrf = r.headers.get('x-csrf-token');
    return this;
  }
  async call(method, url, body) {
    const r = await fetch(`${BASE}${url}`, {
      method, headers: { Cookie: `token=${this.token}`, 'X-CSRF-Token': this.csrf || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, body: json, data: json?.data, message: json?.message };
  }
  get(url) { return this.call('GET', url); }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  // a vessel with a current round and an open voyage that has 2+ port calls
  const ov = await admin.get('/voyages/vessel-overview?limit=100');
  let vessel = null; let voyage = null;
  for (const row of ov.data || []) {
    const t = await admin.get(`/tracking/vessel/${row.vesselId}`);
    const v = (t.data?.voyages || []).find((x) => x.calls.length >= 2 && x.status !== 'Cancelled');
    if (v) { vessel = t.data.vessel; voyage = v; break; }
  }
  if (!voyage) { console.error('no open voyage with 2+ port calls in the test DB'); process.exit(2); }
  const vid = voyage.voyageId;
  const vesselDoc = await db.collection('vessels').findOne({ _id: new mongoose.Types.ObjectId(vessel._id) });
  const oldPrice = vesselDoc.bunkerPriceMinorPerMt ?? null;
  console.log(`  info  vessel ${vessel.vesselCode}, voyage ${voyage.voyageNumber}, ${voyage.calls.length} port calls`);

  try {
    section('1. Read');
    const t = await admin.get(`/tracking/vessel/${vessel._id}`);
    check('200 with vessel profile, voyages, alerts', t.status === 200 && t.data.vessel.profile && Array.isArray(t.data.voyages) && Array.isArray(t.data.alerts), t.message);
    check('every call has stage + computed blocks', t.data.voyages.every((v) => v.calls.every((c) => typeof c.stage === 'string' && c.berth && c.offHire && 'waiting' in c)));
    check('only current voyages (lifecycle default current)', t.data.voyages.every((v) => ['Scheduled', 'Departed', 'In Transit', 'Arrived'].includes(v.status)));
    const h = await admin.get(`/tracking/vessel/${vessel._id}?lifecycle=history`);
    check('history side: 200 and no current voyage in it', h.status === 200 && !h.data.voyages.some((v) => v.voyageId === vid));
    check('bad lifecycle -> 400', (await admin.get(`/tracking/vessel/${vessel._id}?lifecycle=x`)).status === 400);
    check('bad vessel id -> 400', (await admin.get('/tracking/vessel/xyz')).status === 400);
    check('unknown vessel -> 404', (await admin.get(`/tracking/vessel/${new mongoose.Types.ObjectId()}`)).status === 404);

    section('2. Bunker price (USD per MT, stored as cents)');
    const bp = await admin.call('PUT', `/tracking/vessel/${vessel._id}/bunker-price`, { priceUsdPerMt: '650.55' });
    check('save 650.55 -> 65055 cents', bp.status === 200 && bp.data.priceMinorPerMt === 65055 && bp.data.priceUsdPerMt === 650.55, JSON.stringify(bp.body));
    check('negative price -> 400', (await admin.call('PUT', `/tracking/vessel/${vessel._id}/bunker-price`, { priceUsdPerMt: -1 })).status === 400);
    await admin.call('PUT', `/tracking/vessel/${vessel._id}/bunker-price`, { priceUsdPerMt: '650' });

    section('3. Save a port call, computed figures');
    const eosp = hoursAgo(36);
    const s1 = await admin.call('PUT', `/tracking/voyage/${vid}/calls/0`, { events: { eosp, norTendered: hoursAgo(35) }, moves: { discharge: 10 }, remarks: 'probe' });
    check('PUT call 0 -> 200', s1.status === 200, s1.message);
    let tv = (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid);
    let c0 = tv.calls[0];
    check('stage At Anchorage, recorded', c0.stage === 'At Anchorage' && c0.recorded === true);
    check('waiting is live, about 36 h', c0.waiting && c0.waiting.ongoing === true && Math.abs(c0.waiting.hours - 36) < 0.1, JSON.stringify(c0.waiting));
    const p = (await admin.get(`/tracking/vessel/${vessel._id}`)).data.vessel.profile;
    const expectHire = p.hireMinor == null ? null : Math.round((c0.waiting.hours / 24) * p.hireMinor);
    check('waiting cost = hours / 24 x daily hire (+ idle bunkers) in whole cents', c0.waiting.cost.hireMinor === expectHire && Number.isSafeInteger(c0.waiting.cost.hireMinor ?? 0), JSON.stringify(c0.waiting.cost));
    check('red alert after more than 12 h waiting', c0.alert?.level === 'red');
    check('the alert is also in the vessel alerts', (await admin.get(`/tracking/vessel/${vessel._id}`)).data.alerts.some((a) => a.voyageId === vid && a.callIndex === 0));

    const s2 = await admin.call('PUT', `/tracking/voyage/${vid}/calls/0`, { events: { atb: hoursAgo(24), opsCommenced: hoursAgo(22), opsCompleted: hoursAgo(4), atdLastLine: hoursAgo(2) }, moves: { load: 240, shift: 50 }, deductibleDelayHours: 2, terminalSlaMph: 25 });
    check('PUT berth events -> 200', s2.status === 200, s2.message);
    tv = (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid);
    c0 = tv.calls[0];
    check('stage Departed; waiting stopped at ATB (12 h)', c0.stage === 'Departed' && c0.waiting.ongoing === false && Math.abs(c0.waiting.hours - 12) < 0.1, JSON.stringify(c0.waiting));
    check('gross berth 22 h, net 16 h, moves 300, BMPH 13.64', c0.berth.grossBerthHours === 22 && c0.berth.netOperatingHours === 16 && c0.berth.moves.total === 300 && c0.berth.bmph === 13.64, JSON.stringify(c0.berth));
    check('terminal delay = gross - moves / SLA = 10 h', c0.berth.terminalDelayHours === 10, JSON.stringify(c0.berth));
    check('an earlier set field is kept (moves.discharge 10, remarks)', c0.moves.discharge === 10 && c0.remarks === 'probe');

    section('4. Rules');
    const atbBefore = (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid).calls[0].events.atb;
    const bad = await admin.call('PUT', `/tracking/voyage/${vid}/calls/0`, { events: { atb: hoursAgo(40) } });
    check('ATB before EOSP -> 400 EVENT_ORDER', bad.status === 400 && /ATB/.test(bad.message), `${bad.status} ${bad.message}`);
    check('not a date -> 400', (await admin.call('PUT', `/tracking/voyage/${vid}/calls/0`, { events: { eosp: 'soon' } })).status === 400);
    check('negative moves -> 400', (await admin.call('PUT', `/tracking/voyage/${vid}/calls/0`, { moves: { load: -3 } })).status === 400);
    check('call index outside the run -> 400', (await admin.call('PUT', `/tracking/voyage/${vid}/calls/99`, { remarks: 'x' })).status === 400);
    check('unknown voyage -> 404', (await admin.call('PUT', `/tracking/voyage/${new mongoose.Types.ObjectId()}/calls/0`, { remarks: 'x' })).status === 404);
    check('a rejected save changed nothing', (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid).calls[0].events.atb === atbBefore);

    section('5. Off-hire and delays');
    const oh = await admin.call('POST', `/tracking/voyage/${vid}/calls/1/off-hire`, { from: hoursAgo(30), to: hoursAgo(18), reason: 'generator' });
    check('add off-hire (12 h) -> 201', oh.status === 201, oh.message);
    const dl = await admin.call('POST', `/tracking/voyage/${vid}/calls/1/delays`, { from: hoursAgo(10), to: hoursAgo(8), reason: 'crane' });
    check('add delay -> 201', dl.status === 201, dl.message);
    check('to before from -> 400', (await admin.call('POST', `/tracking/voyage/${vid}/calls/1/off-hire`, { from: hoursAgo(5), to: hoursAgo(9) })).status === 400);
    tv = (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid);
    const c1 = tv.calls[1];
    check('off-hire 12 h, deduction = 12 / 24 x hire', c1.offHire.hours === 12 && (p.hireMinor == null || c1.offHire.deductionHireMinor === Math.round(0.5 * p.hireMinor)), JSON.stringify(c1.offHire));
    check('delay listed', c1.delays.length === 1 && c1.delays[0].reason === 'crane');
    const spanId = c1.offHire.events[0]._id;
    const rm = await admin.call('DELETE', `/tracking/voyage/${vid}/calls/1/off-hire/${spanId}`);
    check('remove off-hire -> 200 and gone', rm.status === 200 && (await admin.get(`/tracking/vessel/${vessel._id}`)).data.voyages.find((v) => v.voyageId === vid).calls[1].offHire.events.length === 0, rm.message);
    check('remove an unknown event -> 404', (await admin.call('DELETE', `/tracking/voyage/${vid}/calls/1/off-hire/${new mongoose.Types.ObjectId()}`)).status === 404);

    section('6. Guards');
    const anon = await fetch(`${BASE}/tracking/vessel/${vessel._id}`);
    check('no cookie -> 401', anon.status === 401);
    const viewer = await new Client().login('viewer@logistics.com', 'Demo@123456');
    if (viewer) {
      const r = await viewer.call('PUT', `/tracking/voyage/${vid}/calls/0`, { remarks: 'viewer' });
      check('a user without tracking update cannot write (403)', r.status === 403, `${r.status}`);
    }
    const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
    if (partner) check('partner user -> 403', (await partner.get(`/tracking/vessel/${vessel._id}`)).status === 403);
    check('the old API is gone: GET /tracking/latest is not served', (await admin.get('/tracking/latest')).status === 404);
  } finally {
    await db.collection('portcalls').deleteMany({ voyageId: new mongoose.Types.ObjectId(String(vid)) });
    await db.collection('vessels').updateOne({ _id: new mongoose.Types.ObjectId(String(vessel._id)) }, { $set: { bunkerPriceMinorPerMt: oldPrice } });
    await mongoose.disconnect();
  }
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks ok${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
