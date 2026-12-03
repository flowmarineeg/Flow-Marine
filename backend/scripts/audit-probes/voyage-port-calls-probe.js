'use strict';

// Voyage port-calls probe (sprint voyage-port-calls-2026-12-03, Sprint A).
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/voyage-port-calls-probe.js
// A voyage's port calls can be chosen among the round's legs (skip / reorder / add, each leg once, ends fixed), on
// create and later (also with bookings, while every live booking keeps its POL before its POD). Builds a temporary
// "ZP..." service / vessel / round / voyages / estimates and removes them at the end. PRINTS results only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const RUN = String(Date.now()).slice(-6);
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const section = (t) => console.log(`\n${t}`);
const id = (x) => String(x?._id || x);
const list = (r) => (Array.isArray(r.data) ? r.data : []);
const sum = (r) => `${r.status} ${r.message || ''}`;

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) return null;
    this.cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); this.csrf = r.headers.get('x-csrf-token');
    return this;
  }
  async req(method, url, body) {
    const r = await fetch(`${BASE}${url}`, { method, headers: { Cookie: this.cookie, 'X-CSRF-Token': this.csrf, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, data: j?.data, message: j?.message, code: j?.code };
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b); } put(u, b) { return this.req('PUT', u, b); } del(u) { return this.req('DELETE', u); }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  if (db.databaseName !== 'test') { console.error(`Refusing to run on database "${db.databaseName}" (test only)`); process.exit(2); }
  console.log(`Voyage port-calls probe on database "${db.databaseName}" (${BASE})`);
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }

  const cleanup = [];
  try {
    // ── fixtures: 4-port route, a 1-TEU vessel, an Active round ───────────────────────────────────────────────
    const ports = list(await admin.get('/locations/ports?limit=100')).filter((p) => !/^E2E|^Z/.test(p.name));
    const [P1, P2, P3, P4] = ports;
    const leg = (p) => ({ countryId: id(p.countryId), cityId: id(p.cityId), portId: id(p) });
    const AG = list(await admin.get('/agents?limit=5'))[0];
    const CT = list(await admin.get('/container-types?limit=50')).find((c) => String(c.size) === '20') || list(await admin.get('/container-types?limit=5'))[0];
    const rev = list(await admin.get('/ledger/account-lookup?rule=revenue'))[0]?._id;
    const vessel = await admin.post('/vessels', { vesselCode: `ZPV${RUN}`, vesselName: `ZP Probe Vessel ${RUN}`, ownershipType: 'Owned', imoNumber: String(7200000 + Math.floor(Math.random() * 799999)), callSign: 'ZP', capacity: 1, defaultDailyHireRate: 100 });
    if (vessel.status !== 201) throw new Error('vessel: ' + sum(vessel));
    cleanup.push(() => admin.del(`/vessels/${vessel.data._id}`));
    const svc = await admin.post('/services', { serviceCode: `ZPS${RUN}`, serviceName: `ZP Probe Service ${RUN}`, revenueAccountId: rev });
    if (svc.status !== 201) throw new Error('service: ' + sum(svc));
    cleanup.push(() => admin.del(`/services/${svc.data._id}`));
    const rt = await admin.put(`/services/${svc.data._id}/route`, { legs: [P1, P2, P3, P4].map(leg) });
    if (rt.status !== 200) throw new Error('route: ' + sum(rt));
    const round = await admin.post('/rounds', { serviceId: svc.data._id, vesselId: vessel.data._id, startDate: '2031-05-01', endDate: '2031-08-01', status: 'Active' });
    if (round.status !== 201) throw new Error('round: ' + sum(round));
    const RID = round.data.round._id;
    cleanup.unshift(() => admin.del(`/rounds/${RID}`));
    const K = list(await admin.get(`/voyages/round-ports/${RID}`)).map((l) => l.legKey); // k1..k4 = P1..P4
    const keysOf = (v) => (v?.portCalls || []).map((c) => c.legKey);
    const mkVoyage = async (body) => {
      const r = await admin.post('/voyages', { roundId: RID, direction: 'East', fromLegKey: K[0], toLegKey: K[3], voyageName: `ZP ${RUN}`, ...body });
      if (r.status === 201) cleanup.unshift(() => admin.del(`/voyages/${r.data._id}`));
      return r;
    };

    section('1. Create with a chosen port-call list');
    const v1 = await mkVoyage({ portCallKeys: [K[0], K[2], K[1], K[3]], voyageName: 'ZP custom' });
    check('create with reordered calls P1 P3 P2 P4 -> 201, stored in that order, customCalls', v1.status === 201 && keysOf(v1.data).join() === [K[0], K[2], K[1], K[3]].join() && v1.data.customCalls === true, sum(v1));
    check('voyage POL / POD = first / last call', id(v1.data?.polId) === id(P1) && id(v1.data?.podId) === id(P4));
    const v2 = await mkVoyage({ portCallKeys: [K[0], K[1], K[2], K[3]], voyageName: 'ZP plain', portCalls: [{ legKey: K[3], eta: '2031-06-20' }] });
    check('create with the plain list -> customCalls false; call dates still accepted', v2.status === 201 && v2.data.customCalls === false && String(v2.data.portCalls[3].eta).startsWith('2031-06-20'), sum(v2));
    const v3 = await mkVoyage({ portCallKeys: [K[0], K[3]], voyageName: 'ZP skip' });
    check('create skipping both middle ports -> 2 calls', v3.status === 201 && keysOf(v3.data).length === 2 && v3.data.customCalls === true, sum(v3));
    check('first call not the start port -> 400', (await mkVoyage({ portCallKeys: [K[1], K[0], K[3]] })).status === 400);
    check('last call not the end port -> 400', (await mkVoyage({ portCallKeys: [K[0], K[3], K[2]] })).status === 400);
    check('a leg twice -> 400', (await mkVoyage({ portCallKeys: [K[0], K[1], K[1], K[3]] })).status === 400);
    check('a key that is not a round leg -> 400', (await mkVoyage({ portCallKeys: [K[0], 'nope', K[3]] })).status === 400);
    check('a one-call list -> 400', (await mkVoyage({ portCallKeys: [K[0]] })).status === 400);

    section('2. Bookings follow the chosen order');
    const est = async (pol, pod, voyageId) => {
      const r = await admin.post('/bookings/manual', { roundId: RID, agentId: id(AG), polId: id(pol), podId: id(pod), cargoRows: [{ containerTypeId: id(CT), quantity: 1, rate: 10 }], ...(voyageId ? { voyageId } : {}) });
      if (r.data?._id) cleanup.unshift(() => admin.del(`/bookings/manual/${r.data._id}`));
      return r;
    };
    const a = await est(P3, P2);
    check('estimate P3 -> P2 is placed on the reordered voyage (the only one calling P3 before P2)', a.status === 201 && id(a.data.voyageId) === id(v1.data._id), `${sum(a)} voyage ${a.data?.voyageId}`);

    section('3. Refresh and later edits');
    const rf = await admin.post(`/voyages/${v1.data._id}/refresh-port-calls`);
    check('refresh on a customised voyage -> 409 VOYAGE_CUSTOM_CALLS', rf.status === 409 && rf.code === 'VOYAGE_CUSTOM_CALLS', `${rf.status} ${rf.code}`);
    const off1 = await admin.put(`/voyages/${v1.data._id}/port-calls`, { portCallKeys: [K[0], K[1], K[3]] });
    check('dropping a booked POL -> 409 BOOKING_PORTS_OFF_VOYAGE naming the booking', off1.status === 409 && off1.code === 'BOOKING_PORTS_OFF_VOYAGE' && off1.message.includes(a.data.bookingNumber), `${off1.status} ${off1.code} ${off1.message}`);
    const off2 = await admin.put(`/voyages/${v1.data._id}/port-calls`, { portCallKeys: [K[0], K[1], K[2], K[3]] });
    check('putting the booked POD before its POL -> 409', off2.status === 409 && off2.code === 'BOOKING_PORTS_OFF_VOYAGE', `${off2.status} ${off2.code}`);
    check('refused edits changed nothing', keysOf((await admin.get(`/voyages/${v1.data._id}`)).data).join() === [K[0], K[2], K[1], K[3]].join());

    // v2 (plain) with two 1-TEU estimates P1->P2 and P3->P4 on a 1-TEU vessel: no overlap on the plain run
    const b = await est(P1, P2, v2.data._id); const c = await est(P3, P4, v2.data._id);
    check('two estimates on the plain voyage (no shared segment)', b.status === 201 && c.status === 201 && id(b.data.voyageId) === id(v2.data._id) && id(c.data.voyageId) === id(v2.data._id), `${sum(b)} / ${sum(c)}`);
    const ok = await admin.put(`/voyages/${v2.data._id}/port-calls`, { portCallKeys: [K[0], K[2], K[1], K[3]] });
    check('reorder with bookings still in order -> 200, customCalls, list saved', ok.status === 200 && ok.data.customCalls === true && keysOf(ok.data).join() === [K[0], K[2], K[1], K[3]].join(), sum(ok));
    check('a kept call keeps its date', String(ok.data?.portCalls?.[3]?.eta).startsWith('2031-06-20'));
    check('capacity warning for the segment now carrying both (no block)', Array.isArray(ok.data?.warnings) && ok.data.warnings.some((w) => /overbooked/i.test(w)), JSON.stringify(ok.data?.warnings));
    const back = await admin.put(`/voyages/${v2.data._id}/port-calls`, { portCallKeys: [K[0], K[1], K[2], K[3]] });
    check('back to the plain list -> customCalls false, no warning', back.status === 200 && back.data.customCalls === false && back.data.warnings.length === 0, sum(back));
    check('edit with the start moved -> 400', (await admin.put(`/voyages/${v2.data._id}/port-calls`, { portCallKeys: [K[1], K[0], K[3]] })).status === 400);
    check('edit without a list -> 400', (await admin.put(`/voyages/${v2.data._id}/port-calls`, {})).status === 400);
    const cancel = await admin.put(`/voyages/${v3.data._id}`, { status: 'Cancelled' });
    check('a Cancelled voyage cannot be edited -> 400', cancel.status === 200 && (await admin.put(`/voyages/${v3.data._id}/port-calls`, { portCallKeys: [K[0], K[1], K[3]] })).status === 400, sum(cancel));

    section('4. Access');
    const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
    if (partner) check('partner user -> 403', (await partner.put(`/voyages/${v2.data._id}/port-calls`, { portCallKeys: [K[0], K[3]] })).status === 403);
    const viewer = await new Client().login('viewer@logistics.com', 'Demo@123456');
    if (viewer) check('viewer (read only) -> 403', (await viewer.put(`/voyages/${v2.data._id}/port-calls`, { portCallKeys: [K[0], K[3]] })).status === 403);
  } catch (e) {
    check('fixtures', false, e.message);
  } finally {
    for (const fn of cleanup) { try { await fn(); } catch { /* keep going */ } }
    const left = (await db.collection('vessels').countDocuments({ vesselCode: `ZPV${RUN}` })) + (await db.collection('services').countDocuments({ serviceCode: `ZPS${RUN}` }));
    check('temporary vessel, service, round, voyages and estimates removed', left === 0, `${left} left`);
  }

  await mongoose.disconnect();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
