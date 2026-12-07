'use strict';

// Operations vessel hub probe (sprint operations-vessel-hub-2026-12-07, Sprint A).
// GET /voyages/vessel-overview (+ pagination.summary, work counts, estimated / final booking counts), /voyages/vessel-overview/:id,
// GET /rounds?vesselId=, and the History side. Read-only: run against the dev server + the disposable TEST database:
//   node scripts/audit-probes/operations-hub-probe.js
// PRINTS its results and writes no file and no data. The database is read directly (read-only) to cross-check the counts.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const OPEN_ROUND = ['Planned', 'Active'];
const OPEN_VOYAGE = ['Scheduled', 'Departed', 'In Transit', 'Arrived'];
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const section = (t) => console.log(`\n${t}`);

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) return null;
    this.token = (r.headers.getSetCookie().find((c) => c.startsWith('token=')) || '').split(';')[0].slice(6);
    return this;
  }
  async get(url) {
    const r = await fetch(`${BASE}${url}`, { headers: { Cookie: `token=${this.token}` } });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, body: json, data: json?.data, pagination: json?.pagination, message: json?.message };
  }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  // ── DB truth (read-only) ───────────────────────────────────────────────────
  const rounds = await db.collection('rounds').find({}, { projection: { vesselId: 1, status: 1, closeStatus: 1 } }).toArray();
  const currentRounds = rounds.filter((r) => OPEN_ROUND.includes(r.status) && r.closeStatus !== 'Closed');
  const currentRoundIds = new Set(currentRounds.map((r) => String(r._id)));
  const voyages = await db.collection('voyages').find({}, { projection: { roundId: 1, status: 1 } }).toArray();
  const currentVoyages = voyages.filter((v) => OPEN_VOYAGE.includes(v.status) && currentRoundIds.has(String(v.roundId)));
  const vesselIdsWithRound = [...new Set(currentRounds.map((r) => String(r.vesselId)))];

  section('1. Operations list (current)');
  const lv = await admin.get('/voyages/vessel-overview?limit=100');
  check('200 with rows + pagination.summary', lv.status === 200 && Array.isArray(lv.data) && lv.pagination?.summary, lv.message);
  const rows = lv.data || [];
  const sum = lv.pagination?.summary || {};
  check('D2: every vessel with a Planned / Active round is listed (also with no open voyage)', new Set(rows.map((r) => String(r.vesselId))).size === vesselIdsWithRound.length && vesselIdsWithRound.every((id) => rows.some((r) => String(r.vesselId) === id)), `${rows.length} rows vs ${vesselIdsWithRound.length} vessels`);
  check('summary.vessels = rows', sum.vessels === rows.length, `${sum.vessels} vs ${rows.length}`);
  check('summary.activeRounds = Active current rounds in the DB', sum.activeRounds === currentRounds.filter((r) => r.status === 'Active').length);
  check('summary.plannedRounds = Planned current rounds in the DB', sum.plannedRounds === currentRounds.filter((r) => r.status === 'Planned').length);
  check('summary.openVoyages = current open voyages in the DB', sum.openVoyages === currentVoyages.length, `${sum.openVoyages} vs ${currentVoyages.length}`);
  check('summary.scheduledVoyages = Scheduled current voyages', sum.scheduledVoyages === currentVoyages.filter((v) => v.status === 'Scheduled').length);
  check('summary.underWayVoyages = Departed + In Transit + Arrived', sum.underWayVoyages === currentVoyages.filter((v) => ['Departed', 'In Transit', 'Arrived'].includes(v.status)).length);
  check('summary = sum of the vessel rows', ['activeRounds', 'plannedRounds', 'openVoyages', 'scheduledVoyages', 'underWayVoyages'].every((k) => sum[k] === rows.reduce((s, r) => s + r[k], 0)));
  check('scheduled + under way = open voyages (every row)', rows.every((r) => r.scheduledVoyages + r.underWayVoyages === r.openVoyages));
  check('rows carry estimatedBookings / finalBookings numbers', rows.every((r) => Number.isInteger(r.estimatedBookings) && Number.isInteger(r.finalBookings)));
  check('row keeps the capacity numbers (vessel TEU, booked TEU, peak)', rows.every((r) => 'capacity' in r && Number.isFinite(r.bookedTEU) && 'peakUtilisationPct' in r));
  const noVoyage = rows.filter((r) => r.openVoyages === 0);
  console.log(`  info  ${rows.length} vessels, ${noVoyage.length} with a round but no open voyage`);

  section('2. Booking counts = the Bookings tab numbers (one source)');
  let mismatch = [];
  const est = await admin.get('/bookings/vessel-summary?tab=estimated&lifecycle=current&limit=100');
  const fin = await admin.get(`/bookings/vessel-summary?tab=operational&lifecycle=current&status=${encodeURIComponent('Final Loading')}&limit=100`);
  for (const r of rows) {
    const e = (est.data || []).find((x) => String(x.vesselId) === String(r.vesselId));
    const f = (fin.data || []).find((x) => String(x.vesselId) === String(r.vesselId));
    if ((e?.bookings || 0) !== r.estimatedBookings) mismatch.push(`${r.vesselCode} est ${e?.bookings || 0} vs ${r.estimatedBookings}`);
    if ((f?.bookings || 0) !== r.finalBookings) mismatch.push(`${r.vesselCode} final ${f?.bookings || 0} vs ${r.finalBookings}`);
  }
  check('estimatedBookings = vessel-summary estimated (current); finalBookings = vessel-summary operational with status Final Loading', mismatch.length === 0, mismatch.join('; '));

  section('3. Search, paging, vessel page');
  const first = rows[0];
  if (first) {
    const s = await admin.get(`/voyages/vessel-overview?search=${encodeURIComponent(first.vesselName)}`);
    check('search by vessel name finds it', (s.data || []).some((r) => String(r.vesselId) === String(first.vesselId)));
    check('the summary stays the whole set when searching? (it follows the search)', s.pagination?.summary?.vessels === s.pagination?.total);
    const d = await admin.get(`/voyages/vessel-overview/${first.vesselId}`);
    check('vessel page: 200, totals carry estimated / final', d.status === 200 && Number.isInteger(d.data?.totals?.estimatedBookings) && Number.isInteger(d.data?.totals?.finalBookings), d.message);
    check('vessel page: estimated / final = the list row', d.data?.totals?.estimatedBookings === first.estimatedBookings && d.data?.totals?.finalBookings === first.finalBookings);
    check('vessel page: a round without an open voyage is listed too', (d.data?.rounds || []).length === currentRounds.filter((r) => String(r.vesselId) === String(first.vesselId)).length);
    const rr = await admin.get(`/rounds?vesselId=${first.vesselId}&lifecycle=current&limit=100`);
    check('GET /rounds?vesselId= = the current rounds of that vessel', rr.status === 200 && (rr.data || []).length === currentRounds.filter((r) => String(r.vesselId) === String(first.vesselId)).length && (rr.data || []).every((r) => String(r.vesselId?._id || r.vesselId) === String(first.vesselId)));
  }
  const badV = await admin.get('/rounds?vesselId=not-an-id');
  check('GET /rounds?vesselId=bad -> 400', badV.status === 400, `${badV.status}`);
  const other = await admin.get(`/rounds?vesselId=${new mongoose.Types.ObjectId()}`);
  check('unknown vessel id -> 200 with no rows', other.status === 200 && (other.data || []).length === 0);

  section('4. History side');
  const h = await admin.get('/voyages/vessel-overview?lifecycle=history&limit=100');
  check('200 with summary', h.status === 200 && h.pagination?.summary, h.message);
  const hrows = h.data || [];
  const hs = h.pagination?.summary || {};
  check('history summary = sum of the rows', hs.vessels === hrows.length && ['rounds', 'voyages', 'completed', 'cancelled'].every((k) => hs[k] === hrows.reduce((s, r) => s + r[k], 0)));
  check('history rows carry estimated / final counts', hrows.every((r) => Number.isInteger(r.estimatedBookings) && Number.isInteger(r.finalBookings)));
  let hm = [];
  const hest = await admin.get('/bookings/vessel-summary?tab=estimated&lifecycle=history&limit=100');
  const hfin = await admin.get(`/bookings/vessel-summary?tab=operational&lifecycle=history&status=${encodeURIComponent('Final Loading')}&limit=100`);
  for (const r of hrows) {
    const e = (hest.data || []).find((x) => String(x.vesselId) === String(r.vesselId));
    const f = (hfin.data || []).find((x) => String(x.vesselId) === String(r.vesselId));
    if ((f?.bookings || 0) !== r.finalBookings) hm.push(`${r.vesselCode} final ${f?.bookings || 0} vs ${r.finalBookings}`);
    if ((e?.bookings || 0) !== r.estimatedBookings) hm.push(`${r.vesselCode} est ${e?.bookings || 0} vs ${r.estimatedBookings}`);
  }
  check('history estimated / final = vessel-summary (history; Final Loading status filter)', hm.length === 0, hm.join('; '));

  section('5. Guards');
  const anon = await fetch(`${BASE}/voyages/vessel-overview`);
  check('no cookie -> 401', anon.status === 401);
  const bl = await admin.get('/voyages/vessel-overview?lifecycle=sideways');
  check('bad lifecycle -> 400', bl.status === 400, `${bl.status}`);
  const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
  if (partner) {
    const p = await partner.get('/voyages/vessel-overview');
    check('partner user -> 403', p.status === 403, `${p.status}`);
  } else console.log('  info  partner user not available, skipped');

  await mongoose.disconnect();
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed}/${results.length} checks ok${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
