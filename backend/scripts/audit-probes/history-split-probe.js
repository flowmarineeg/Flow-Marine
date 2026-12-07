'use strict';

// Operations / History split probe (sprint operations-history-split-2026-11-25:
// Sprint A rounds and voyages, Sprint B bookings and export).
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/history-split-probe.js
// PRINTS its results and writes NO file and NO data (read-only; a file under backend/ would restart nodemon).
// The expected sides are worked out here from the raw collections, not with lifecycle.logic.js.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const note = (m) => console.log(`  info  ${m}`);
const section = (t) => console.log(`\n${t}`);
const ids = (rows) => rows.map((r) => String(r._id)).sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) return null;
    this.token = (r.headers.getSetCookie().find((c) => c.startsWith('token=')) || '').split(';')[0].slice(6);
    this.csrf = r.headers.get('x-csrf-token');
    return this;
  }
  async exportCount(module, filters) { // POST /export/excel -> X-Export-Count = rows in the file
    const r = await fetch(`${BASE}/export/excel`, { method: 'POST', headers: { Cookie: `token=${this.token}`, 'X-CSRF-Token': this.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ module, filters, selectedIds: [] }) });
    await r.arrayBuffer();
    return { status: r.status, count: Number(r.headers.get('x-export-count')) };
  }
  async get(url) {
    const r = await fetch(`${BASE}${url}`, { headers: { Cookie: `token=${this.token}` } });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, body: json, data: json?.data, message: json?.message };
  }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`History split probe on database "${db.databaseName}" (${BASE})`);

  const rounds = await db.collection('rounds').find({}).project({ vesselId: 1, status: 1, closeStatus: 1, serviceId: 1 }).toArray();
  const voyages = await db.collection('voyages').find({}).project({ roundId: 1, status: 1 }).toArray();
  const liveRound = new Set(rounds.filter((r) => (r.status === 'Planned' || r.status === 'Active') && r.closeStatus !== 'Closed').map((r) => String(r._id)));
  const liveVoyage = (v) => !['Completed', 'Cancelled'].includes(v.status) && liveRound.has(String(v.roundId));
  const expect = {
    rounds: { current: ids(rounds.filter((r) => liveRound.has(String(r._id)))), history: ids(rounds.filter((r) => !liveRound.has(String(r._id)))) },
    voyages: { current: ids(voyages.filter(liveVoyage)), history: ids(voyages.filter((v) => !liveVoyage(v))) },
  };
  note(`rounds: ${rounds.length} (${expect.rounds.current.length} current, ${expect.rounds.history.length} history); voyages: ${voyages.length} (${expect.voyages.current.length} current, ${expect.voyages.history.length} history)`);
  note(`financially Closed rounds: ${rounds.filter((r) => r.closeStatus === 'Closed').length}, of which still Planned/Active: ${rounds.filter((r) => r.closeStatus === 'Closed' && ['Planned', 'Active'].includes(r.status)).length}`);

  const all = async (path, q = '') => admin.get(`${path}?limit=5000${q}`);

  // ── 1 + 2. the two lists ─────────────────────────────────────────────────
  for (const [name, path, docs, statuses] of [
    ['rounds', '/rounds', rounds, ['Planned', 'Active', 'Completed', 'Cancelled']],
    ['voyages', '/voyages', voyages, ['Scheduled', 'Departed', 'In Transit', 'Arrived', 'Completed', 'Cancelled']],
  ]) {
    section(`GET ${path}`);
    const def = await all(path);
    check(`${name}: without lifecycle every record is returned (unchanged)`, def.status === 200 && same(ids(def.data), ids(docs)) && def.body.pagination.total === docs.length, `${def.status} ${def.data?.length}/${docs.length}`);
    check(`${name}: lifecycle= (empty) is the same as none`, (await all(path, '&lifecycle=')).data.length === docs.length);
    const side = {};
    for (const lc of ['current', 'history']) {
      const r = await all(path, `&lifecycle=${lc}`);
      side[lc] = ids(r.data || []);
      check(`${name}: ${lc} = the ${expect[name][lc].length} records the DB expects`, r.status === 200 && same(side[lc], expect[name][lc]), `${r.status} got ${side[lc].length}`);
      check(`${name}: ${lc} pagination total matches`, r.body?.pagination?.total === expect[name][lc].length, JSON.stringify(r.body?.pagination));
    }
    check(`${name}: current + history = all, nothing on both sides`, side.current.length + side.history.length === docs.length && !side.current.some((x) => side.history.includes(x)));
    const bad = [];
    for (const s of statuses) {
      const q = `&status=${encodeURIComponent(s)}`;
      const [n, c, h] = await Promise.all([all(path, q), all(path, `${q}&lifecycle=current`), all(path, `${q}&lifecycle=history`)]);
      if (c.data.length + h.data.length !== n.data.length) bad.push(`${s}: ${c.data.length}+${h.data.length}!=${n.data.length}`);
      if (![...c.data, ...h.data].every((x) => x.status === s)) bad.push(`${s}: wrong status in result`);
      if (['Completed', 'Cancelled'].includes(s) && c.data.length) bad.push(`${s}: shows in current`);
    }
    check(`${name}: a status filter only narrows inside its side (${statuses.length} statuses)`, bad.length === 0, bad.join(' | '));
    check(`${name}: invalid lifecycle -> 400`, (await all(path, '&lifecycle=nope')).status === 400 && (await all(path, '&lifecycle=current&lifecycle=history')).status === 400);
    const p = await admin.get(`${path}?limit=1&lifecycle=history`);
    check(`${name}: paging works inside a side`, p.data.length === Math.min(1, expect[name].history.length) && p.body.pagination.total === expect[name].history.length);
  }
  const anyRound = rounds[0];
  if (anyRound) {
    const [c, h, n] = await Promise.all(['&lifecycle=current', '&lifecycle=history', ''].map((q) => all('/voyages', `&roundId=${anyRound._id}${q}`)));
    check('voyages: roundId + lifecycle splits that round only', c.data.length + h.data.length === n.data.length && n.data.length === voyages.filter((v) => String(v.roundId) === String(anyRound._id)).length);
  }
  const named = (await all('/rounds')).data.find((r) => r.roundNumber);
  if (named) {
    const q = `&search=${encodeURIComponent(named.roundNumber)}`;
    const [c, h] = await Promise.all([all('/rounds', `${q}&lifecycle=current`), all('/rounds', `${q}&lifecycle=history`)]);
    check('rounds: search + lifecycle finds the round on one side only', c.data.length + h.data.length === 1);
  }

  // ── 3. vessel overview ───────────────────────────────────────────────────
  section('GET /voyages/vessel-overview');
  const vesselOfRound = new Map(rounds.map((r) => [String(r._id), String(r.vesselId)]));
  const vesselsOf = (list) => [...new Set(list.map((v) => vesselOfRound.get(String(v.roundId))).filter(Boolean))].sort();
  const cur = await admin.get('/voyages/vessel-overview?limit=100');
  const cur2 = await admin.get('/voyages/vessel-overview?limit=100&lifecycle=current');
  check('default = lifecycle=current', cur.status === 200 && same(cur.data, cur2.data));
  // 2026-12-07 hub rule (owner D2): every vessel with a current (Planned / Active, not Closed) round is listed, also one with no open voyage yet
  const currentRoundVessels = [...new Set(rounds.filter((r) => ['Planned', 'Active'].includes(r.status) && r.closeStatus !== 'Closed').map((r) => String(r.vesselId)))].sort();
  check('current: vessels the DB expects', same(cur.data.map((r) => String(r.vesselId)).sort(), currentRoundVessels));
  check('current: open voyage counts add up to the current voyage list', cur.data.reduce((s, r) => s + r.openVoyages, 0) === expect.voyages.current.length);

  const histDocs = voyages.filter((v) => !liveVoyage(v));
  const his = await admin.get('/voyages/vessel-overview?limit=100&lifecycle=history');
  check('history level 1: 200, vessels the DB expects', his.status === 200 && same((his.data || []).map((r) => String(r.vesselId)).sort(), vesselsOf(histDocs)), `${his.status} ${his.message}`);
  check('history level 1: counts only, no TEU / peak fields', (his.data || []).every((r) => !('bookedTEU' in r) && !('peakUtilisationPct' in r)));
  const level1Bad = (his.data || []).filter((r) => {
    const own = histDocs.filter((v) => vesselOfRound.get(String(v.roundId)) === String(r.vesselId));
    return r.voyages !== own.length || r.completed !== own.filter((v) => v.status === 'Completed').length
      || r.cancelled !== own.filter((v) => v.status === 'Cancelled').length || r.rounds !== new Set(own.map((v) => String(v.roundId))).size;
  });
  check('history level 1: rounds / voyages / completed / cancelled match the DB', level1Bad.length === 0, level1Bad.map((r) => r.vesselCode).join(','));

  const engine = new Map();
  const capOf = async (id) => { if (!engine.has(id)) engine.set(id, (await admin.get(`/capacity/round/${id}`)).data); return engine.get(id); };
  const seen = []; const bad = [];
  for (const row of his.data || []) {
    const d = await admin.get(`/voyages/vessel-overview/${row.vesselId}?lifecycle=history&limit=100`);
    if (d.status !== 200) { bad.push(`${row.vesselCode} ${d.status} ${d.message}`); continue; }
    const t = d.data.totals;
    if (t.rounds !== row.rounds || t.voyages !== row.voyages || t.completed !== row.completed || t.cancelled !== row.cancelled) bad.push(`${row.vesselCode} totals differ from level 1`);
    if (d.body.pagination?.total !== row.rounds || d.data.rounds.length !== row.rounds) bad.push(`${row.vesselCode} round paging`);
    for (const b of d.data.rounds) {
      if (!b.round.closeStatus) bad.push(`${b.round.roundNumber} no closeStatus`);
      const rows = new Map(((await capOf(String(b.round._id))).voyages || []).map((x) => [String(x.voyageId), x]));
      for (const v of b.voyages) {
        seen.push(String(v._id));
        const e = rows.get(String(v._id));
        const want = v.status === 'Cancelled' ? [null, null] : [e?.loadedTEU || 0, e?.utilisationPct ?? null];
        if (v.loadedTEU !== want[0] || v.utilisationPct !== want[1]) bad.push(`${v.voyageNumber} numbers`);
        if (!v.polId?.name || !v.podId?.name) bad.push(`${v.voyageNumber} ports`);
      }
    }
  }
  check(`history level 2: all ${(his.data || []).length} vessels agree with level 1 and the capacity engine; Cancelled voyages have no numbers`, bad.length === 0, bad.slice(0, 5).join(' | '));
  check('history level 2: lists exactly the history voyages of the voyage list', same(seen.sort(), expect.voyages.history));
  const many = (his.data || []).find((r) => r.rounds > 1) || (his.data || [])[0];
  if (many) {
    const d = await admin.get(`/voyages/vessel-overview/${many.vesselId}?lifecycle=history`);
    check('history level 2: 10 rounds per page by default', d.body.pagination.limit === 10 && d.data.rounds.length === Math.min(10, many.rounds));
    const p1 = await admin.get(`/voyages/vessel-overview/${many.vesselId}?lifecycle=history&limit=1`);
    check('history level 2: limit=1 gives one round, the totals still cover all of them', p1.data.rounds.length === 1 && p1.data.totals.rounds === many.rounds && p1.body.pagination.totalPages === many.rounds);
    if (many.rounds === 1) note('no vessel has 2+ history rounds: page 2 content not checked');
    else {
      const p2 = await admin.get(`/voyages/vessel-overview/${many.vesselId}?lifecycle=history&limit=1&page=2`);
      check('history level 2: page 2 is another round', p2.data.rounds.length === 1 && String(p2.data.rounds[0].round._id) !== String(p1.data.rounds[0].round._id));
    }
  }
  const cur2d = cur.data[0] && await admin.get(`/voyages/vessel-overview/${cur.data[0].vesselId}`);
  if (cur2d) check('current level 2 keeps its shape (no pagination, no history totals)', cur2d.status === 200 && !cur2d.body.pagination && 'openVoyages' in cur2d.data.totals);
  check('invalid lifecycle -> 400 on both levels', (await admin.get('/voyages/vessel-overview?lifecycle=nope')).status === 400
    && (await admin.get(`/voyages/vessel-overview/${cur.data[0]?.vesselId || '000000000000000000000000'}?lifecycle=nope`)).status === 400);
  check('history level 2: invalid id -> 400, unknown id -> 404', (await admin.get('/voyages/vessel-overview/nope?lifecycle=history')).status === 400
    && (await admin.get('/voyages/vessel-overview/000000000000000000000000?lifecycle=history')).status === 404);
  const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
  if (partner) {
    const codes = await Promise.all(['/rounds', '/voyages', '/voyages/vessel-overview'].map(async (u) => (await partner.get(`${u}?lifecycle=history`)).status));
    check('a partner user is still refused on rounds and voyages history', codes.every((c) => c === 403), codes.join(','));
  } else note('partner@logistics.com not available: skipped');

  // ── 4. bookings: lists, summaries, export, partner scope (Sprint B) ─────
  const { resolveTEU } = require('../../src/utils/teuResolver');
  const sizes = new Map((await db.collection('containertypes').find({}).project({ size: 1 }).toArray()).map((t) => [String(t._id), t.size]));
  const liveVoyageIds = new Set(voyages.filter(liveVoyage).map((v) => String(v._id)));
  const voyageById = new Map(voyages.map((v) => [String(v._id), v]));
  const roundById = new Map(rounds.map((r) => [String(r._id), r]));
  const LAYERS = {
    operational: { coll: 'bookings', path: '/bookings', module: 'bookings' },
    estimated: { coll: 'manualbookings', path: '/bookings/manual', module: 'manualBookings' },
  };
  for (const l of Object.values(LAYERS)) l.docs = await db.collection(l.coll).find({}).project({ voyageId: 1, status: 1, dischargeStatus: 1, partnerId: 1, totalFreight: 1, totalTEU: 1, containerTypeId: 1 }).toArray();
  const isLive = (b) => b.status !== 'Cancelled' && liveVoyageIds.has(String(b.voyageId));
  const onSide = (docs, side) => docs.filter((b) => isLive(b) === (side === 'current'));
  const SIDES = ['current', 'history'];

  for (const [name, l] of Object.entries(LAYERS)) {
    section(`Booking list ${l.path}`);
    const orphans = l.docs.filter((b) => !voyageById.has(String(b.voyageId))).length;
    note(`${l.docs.length} ${name} bookings: ${onSide(l.docs, 'current').length} current, ${onSide(l.docs, 'history').length} history, ${orphans} without a voyage`);
    const def = await all(l.path);
    check(`${name}: without lifecycle every booking is returned (unchanged)`, def.status === 200 && same(ids(def.data), ids(l.docs)), `${def.status} ${def.data?.length}/${l.docs.length}`);
    const got = {};
    for (const side of SIDES) {
      const r = await all(l.path, `&lifecycle=${side}`);
      got[side] = ids(r.data || []);
      check(`${name}: ${side} = the bookings the DB expects, pagination total too`, r.status === 200 && same(got[side], ids(onSide(l.docs, side))) && r.body.pagination.total === got[side].length, `${r.status} ${got[side].length}/${onSide(l.docs, side).length}`);
    }
    check(`${name}: current + history = all, nothing on both sides`, got.current.length + got.history.length === l.docs.length && !got.current.some((x) => got.history.includes(x)));
    const bad = [];
    for (const s of ['Pending', 'Confirmed', 'Final Loading', 'Cancelled']) {
      const q = `&status=${encodeURIComponent(s)}`;
      const [n, c, h] = await Promise.all([all(l.path, q), all(l.path, `${q}&lifecycle=current`), all(l.path, `${q}&lifecycle=history`)]);
      if (c.data.length + h.data.length !== n.data.length || (s === 'Cancelled' && c.data.length)) bad.push(`${s}: ${c.data.length}+${h.data.length}/${n.data.length}`);
    }
    check(`${name}: a status filter only narrows inside its side; Cancelled is never current`, bad.length === 0, bad.join(' | '));
    check(`${name}: invalid lifecycle -> 400`, (await all(l.path, '&lifecycle=nope')).status === 400);
  }

  const money = (n) => Math.round(n * 100) / 100;
  const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const totalsOfDocs = (docs, name) => ({
    bookings: docs.length,
    totalFreight: money(docs.reduce((s, b) => s + (b.totalFreight || 0), 0)),
    totalTEU: docs.reduce((s, b) => s + (name === 'estimated' ? b.totalTEU || 0 : resolveTEU(sizes.get(String(b.containerTypeId))).teu), 0),
  });
  const differs = (row, want) => row.bookings !== want.bookings || row.totalTEU !== want.totalTEU || money(row.totalFreight) !== want.totalFreight;

  for (const tab of ['estimated', 'operational', 'discharged', 'remaining']) {
    section(`Booking summaries, tab ${tab}`);
    const name = tab === 'estimated' ? 'estimated' : 'operational';
    const l = LAYERS[name];
    const flag = tab === 'discharged' ? 'Discharged' : tab === 'remaining' ? 'Remaining' : null;
    const docs = flag ? l.docs.filter((b) => b.dischargeStatus === flag) : l.docs;
    for (const side of SIDES) {
      const q = `tab=${tab}&lifecycle=${side}&limit=100`;
      const v = await admin.get(`/bookings/vessel-summary?${q}`);
      const sideDocs = onSide(docs, side).filter((b) => voyageById.has(String(b.voyageId)));
      const vesselOfBooking = (b) => String(roundById.get(String(voyageById.get(String(b.voyageId)).roundId))?.vesselId);
      const want = new Set(sideDocs.map(vesselOfBooking));
      if (side === 'current' && !flag) voyages.filter(liveVoyage).forEach((x) => want.add(vesselOfRound.get(String(x.roundId))));
      check(`${tab}/${side}: vessels the DB expects (${want.size})`, v.status === 200 && same((v.data || []).map((r) => String(r.vesselId)).sort(), [...want].sort()), `${v.status} ${v.data?.length}`);
      if (side === 'history' || flag) check(`${tab}/${side}: no rows with 0 bookings`, (v.data || []).every((r) => r.bookings > 0));
      const grand = totalsOfDocs(sideDocs, name);
      check(`${tab}/${side}: vessel rows add up to the DB (${grand.bookings} bookings, ${grand.totalTEU} TEU, ${grand.totalFreight})`,
        sum(v.data || [], 'bookings') === grand.bookings && sum(v.data || [], 'totalTEU') === grand.totalTEU && money(sum(v.data || [], 'totalFreight')) === grand.totalFreight,
        `${sum(v.data || [], 'bookings')} / ${sum(v.data || [], 'totalTEU')} / ${money(sum(v.data || [], 'totalFreight'))}`);
      const wrong = []; let checked = 0;
      for (const row of v.data || []) {
        const r = await admin.get(`/bookings/round-summary?${q}&vesselId=${row.vesselId}`);
        if (r.status !== 200) { wrong.push(`${row.vesselCode} ${r.status}`); continue; }
        if (r.data.length !== row.rounds || ['bookings', 'totalTEU', 'voyages'].some((k) => sum(r.data, k) !== row[k]) || money(sum(r.data, 'totalFreight')) !== row.totalFreight) wrong.push(`${row.vesselCode}: rounds do not add up`);
        for (const rd of r.data) {
          checked += 1;
          const inRound = sideDocs.filter((b) => String(voyageById.get(String(b.voyageId)).roundId) === String(rd.roundId));
          if (differs(rd, totalsOfDocs(inRound, name))) wrong.push(`${rd.roundNumber}: row differs from the DB`);
          const list = await admin.get(`${l.path}?limit=5000&lifecycle=${side}&roundId=${rd.roundId}${flag ? `&dischargeStatus=${flag}` : ''}`);
          if (!same(ids(list.data || []), ids(inRound))) wrong.push(`${rd.roundNumber}: list rows differ`);
          const wantVoyages = side === 'history' ? new Set(inRound.map((b) => String(b.voyageId))).size : voyages.filter((x) => String(x.roundId) === String(rd.roundId) && liveVoyage(x)).length;
          if (rd.voyages !== wantVoyages) wrong.push(`${rd.roundNumber}: voyages ${rd.voyages} != ${wantVoyages}`);
          if (side === 'current' && !liveRound.has(String(rd.roundId))) wrong.push(`${rd.roundNumber}: not a current round`);
        }
      }
      check(`${tab}/${side}: vessel row = round rows = booking list = DB (${checked} rounds)`, wrong.length === 0, wrong.slice(0, 4).join(' | '));
      const [a, b] = await Promise.all([0, 1].map((n) => admin.get(`/bookings/vessel-summary?${q}&includeClosed=${n}`)));
      check(`${tab}/${side}: lifecycle replaces includeClosed`, same(a.data, v.data) && same(b.data, v.data) && !('includeClosed' in v.body.pagination));
    }
    check(`${tab}: invalid lifecycle -> 400 on both summaries`, (await admin.get(`/bookings/vessel-summary?tab=${tab}&lifecycle=nope`)).status === 400
      && (await admin.get(`/bookings/round-summary?tab=${tab}&lifecycle=nope&vesselId=000000000000000000000000`)).status === 400);
  }
  const cancelledRounds = new Set(rounds.filter((r) => r.status === 'Cancelled').map((r) => String(r._id)));
  note(`bookings on Cancelled rounds in the data: ${Object.values(LAYERS).reduce((s, l) => s + l.docs.filter((b) => cancelledRounds.has(String(voyageById.get(String(b.voyageId))?.roundId))).length, 0)}`);

  // ── export ────────────────────────────────────────────────────────────────
  section('Export row counts');
  for (const [module, total, wantOf] of [
    ['rounds', rounds.length, (side) => expect.rounds[side].length],
    ['voyages', voyages.length, (side) => expect.voyages[side].length],
    ['bookings', LAYERS.operational.docs.length, (side) => onSide(LAYERS.operational.docs, side).length],
    ['manualBookings', LAYERS.estimated.docs.length, (side) => onSide(LAYERS.estimated.docs, side).length],
  ]) {
    const none = await admin.exportCount(module, {});
    const c = await admin.exportCount(module, { lifecycle: 'current' });
    const h = await admin.exportCount(module, { lifecycle: 'history' });
    check(`export ${module}: none = ${total}, current = ${wantOf('current')}, history = ${wantOf('history')}`, none.status === 200 && none.count === total && c.count === wantOf('current') && h.count === wantOf('history'), `${none.status} ${none.count}/${c.count}/${h.count}`);
    check(`export ${module}: invalid lifecycle -> 400`, (await admin.exportCount(module, { lifecycle: 'nope' })).status === 400);
  }
  for (const [name, l] of Object.entries(LAYERS)) {
    for (const side of SIDES) {
      const hit = onSide(l.docs, side).find((b) => voyageById.has(String(b.voyageId)));
      if (!hit) { note(`no ${side} ${name} booking: export by round skipped`); continue; }
      const roundId = String(voyageById.get(String(hit.voyageId)).roundId);
      const n = (await admin.get(`${l.path}?limit=1&lifecycle=${side}&roundId=${roundId}`)).body.pagination.total;
      const e = await admin.exportCount(l.module, { lifecycle: side, roundId });
      check(`export ${l.module}, one round, ${side}: ${n} rows = the screen`, e.status === 200 && e.count === n, `${e.status} ${e.count}`);
    }
  }

  // ── partner scope on both sides ───────────────────────────────────────────
  section('Partner user, both sides');
  const pUser = await db.collection('users').findOne({ email: 'partner@logistics.com' });
  if (partner && pUser?.partnerId) {
    for (const [name, l] of Object.entries(LAYERS)) {
      for (const side of SIDES) {
        const own = onSide(l.docs, side).filter((b) => String(b.partnerId) === String(pUser.partnerId));
        const otherId = l.docs.find((b) => b.partnerId && String(b.partnerId) !== String(pUser.partnerId))?.partnerId;
        const list = await partner.get(`${l.path}?limit=5000&lifecycle=${side}${otherId ? `&partnerId=${otherId}` : ''}`);
        check(`partner, ${name}/${side}: list = only their own ${own.length} (asking for another partner changes nothing)`, list.status === 200 && same(ids(list.data), ids(own)), `${list.status} ${list.data?.length}`);
        const v = await partner.get(`/bookings/vessel-summary?tab=${name}&lifecycle=${side}&limit=100`);
        let rounded = 0;
        for (const row of v.data || []) rounded += sum((await partner.get(`/bookings/round-summary?tab=${name}&lifecycle=${side}&vesselId=${row.vesselId}&limit=100`)).data, 'bookings');
        check(`partner, ${name}/${side}: summaries total their own bookings, no 0 rows`, v.status === 200 && sum(v.data, 'bookings') === own.length && rounded === own.length && v.data.every((r) => r.bookings > 0), `${v.status} ${sum(v.data || [], 'bookings')}/${rounded}/${own.length}`);
      }
    }
  } else note('partner@logistics.com has no partner or is not available: partner booking checks skipped');

  await mongoose.disconnect();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
