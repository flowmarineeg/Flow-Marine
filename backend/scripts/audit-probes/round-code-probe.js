'use strict';

// Round code probe (sprint round-auto-number-2026-12-03, Sprint A).
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/round-code-probe.js
// New rounds get <first 3 letters/digits of the vessel name>R<NNNN>, one counter per prefix, as both roundNumber and
// roundName; the name stays editable, the number never changes. Builds temporary "Z.." vessels + Planned rounds and
// removes them (and their counters) at the end. PRINTS results, writes no report.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

let cookie; let csrf;
const call = async (method, url, body) => {
  const r = await fetch(`${BASE}${url}`, { method, headers: { Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await r.json(); } catch { /* not json */ }
  return { status: r.status, data: json?.data, message: json?.message };
};

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  if (db.databaseName !== 'test') { console.error(`Refusing to run on database "${db.databaseName}" (test only)`); process.exit(2); }
  console.log(`Round code probe on database "${db.databaseName}" (${BASE})`);
  const lr = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: process.env.ADMIN_EMAIL || 'admin@logistics.com', password: process.env.ADMIN_PASSWORD || 'Admin@123456' }) });
  if (lr.status !== 200) { console.error('admin login failed'); process.exit(2); }
  cookie = lr.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '); csrf = lr.headers.get('x-csrf-token');

  // an Active service with a route of 2+ legs
  const services = await db.collection('services').find({ status: 'Active' }).project({ _id: 1, serviceCode: 1 }).toArray();
  let service = null;
  for (const s of services) {
    const route = await db.collection('routes').findOne({ serviceId: s._id });
    if (route && (await db.collection('routelegs').countDocuments({ routeId: route._id })) >= 2) { service = s; break; }
  }
  if (!service) { console.error('No Active service with a 2-leg route in the test DB'); process.exit(2); }

  // two fresh prefixes no counter uses yet
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const pick = async () => { for (;;) { const p = `Z${letters[Math.floor(Math.random() * 26)]}${letters[Math.floor(Math.random() * 26)]}`; if (!(await db.collection('counters').findOne({ _id: `round:${p}` }))) return p; } };
  const P1 = await pick(); let P2 = await pick(); while (P2 === P1) P2 = await pick();
  const oldGlobal = (await db.collection('counters').findOne({ _id: 'round' }))?.seq;
  const RUN = String(Date.now()).slice(-6);
  const vessels = []; const rounds = [];
  const mkVessel = async (name, n) => {
    const r = await call('POST', '/vessels', { vesselCode: `ZRC${RUN}${n}`, vesselName: name, imoNumber: `6${RUN.slice(0, 5)}${n}`, callSign: 'ZRC', capacity: 500, ownershipType: 'Owned', defaultDailyHireRate: 100 });
    if (r.status !== 201) throw new Error(`vessel ${name}: ${r.status} ${r.message}`);
    vessels.push(r.data._id); return r.data._id;
  };
  const mkRound = async (vesselId, extra = {}) => {
    const r = await call('POST', '/rounds', { serviceId: String(service._id), vesselId, startDate: day(200), endDate: day(240), status: 'Planned', ...extra });
    if (r.data?.round?._id) rounds.push(r.data.round._id);
    return r;
  };

  try {
    const vA = await mkVessel(`${P1} Alpha ${RUN}`, 1);
    const vB = await mkVessel(`${P1.toLowerCase()}-beta ${RUN}`, 2); // same prefix, other case + punctuation
    const vC = await mkVessel(`${P2} Gamma ${RUN}`, 3);

    console.log(`\n1. Codes (prefixes ${P1}, ${P2}; service ${service.serviceCode})`);
    const r1 = await mkRound(vA, { roundName: 'Typed by the user' });
    check(`first round of vessel A -> ${P1}R0001 as number and name (a typed name is ignored)`, r1.status === 201 && r1.data.round.roundNumber === `${P1}R0001` && r1.data.round.roundName === `${P1}R0001`, `${r1.status} ${r1.message} ${r1.data?.round?.roundNumber}/${r1.data?.round?.roundName}`);
    const r2 = await mkRound(vA);
    check(`second round of vessel A, no name sent -> 201 ${P1}R0002`, r2.status === 201 && r2.data.round.roundNumber === `${P1}R0002` && r2.data.round.roundName === `${P1}R0002`, `${r2.status} ${r2.message}`);
    const r3 = await mkRound(vB);
    check(`vessel B with the same prefix shares the counter -> ${P1}R0003`, r3.status === 201 && r3.data.round.roundNumber === `${P1}R0003`, `${r3.status} ${r3.data?.round?.roundNumber}`);
    const r4 = await mkRound(vC);
    check(`vessel C with another prefix starts its own counter -> ${P2}R0001`, r4.status === 201 && r4.data.round.roundNumber === `${P2}R0001`, `${r4.status} ${r4.data?.round?.roundNumber}`);
    check('the old global R000000 counter is not used', (await db.collection('counters').findOne({ _id: 'round' }))?.seq === oldGlobal);

    console.log('\n2. Edit');
    const id2 = r2.data.round._id;
    const e1 = await call('PUT', `/rounds/${id2}`, { roundName: 'Senator spring loop' });
    check('the name can be changed on edit; the number stays', e1.status === 200 && e1.data.roundName === 'Senator spring loop' && e1.data.roundNumber === `${P1}R0002`, `${e1.status} ${e1.message}`);
    const e2 = await call('PUT', `/rounds/${id2}`, { roundName: '' });
    check('a cleared name falls back to the code', e2.status === 200 && e2.data.roundName === `${P1}R0002`, `${e2.status} ${e2.data?.roundName}`);
    const e3 = await call('PUT', `/rounds/${id2}`, { roundNumber: 'HACKR0001', vesselId: vC });
    check('the number cannot be changed (not even with a vessel change)', e3.status === 200 && e3.data.roundNumber === `${P1}R0002`, `${e3.status} ${e3.message} ${e3.data?.roundNumber}`);

    console.log('\n3. Search');
    const s = await call('GET', `/rounds?search=${P1}R0003&limit=10`);
    check('search by the code finds the round', s.status === 200 && (s.data || []).some((r) => r.roundNumber === `${P1}R0003`), `${s.status}`);
  } finally {
    for (const id of rounds) await call('DELETE', `/rounds/${id}`);
    for (const id of vessels) await call('DELETE', `/vessels/${id}`);
    await db.collection('counters').deleteMany({ _id: { $in: [`round:${P1}`, `round:${P2}`] } });
    const left = (await db.collection('rounds').countDocuments({ _id: { $in: rounds.map((i) => new mongoose.Types.ObjectId(i)) } }))
      + (await db.collection('vessels').countDocuments({ vesselCode: { $regex: `^ZRC${RUN}` } }));
    check('temporary rounds, vessels and counters removed', left === 0, `${left} left`);
  }

  await mongoose.disconnect();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
