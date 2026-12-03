'use strict';

// Bunkers master data probe (sprint bunkers-masterdata-2026-12-03, Sprint A).
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/bunkers-probe.js
// Checks the seeded owner list, CRUD, duplicate rules, the delete guard, validation, RBAC. Every record it creates is
// named "ZB ..." and removed at the end; the seeded list is only read. PRINTS its results and writes NO file.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const mongoose = require('mongoose');
const { seedRows } = require('../../src/modules/bunkers/bunker.logic');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const section = (t) => console.log(`\n${t}`);

class Client {
  async login(email, password) {
    const r = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) return null;
    this.cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    this.csrf = r.headers.get('x-csrf-token');
    return this;
  }
  async call(method, url, body) {
    const r = await fetch(`${BASE}${url}`, { method, headers: { Cookie: this.cookie, 'X-CSRF-Token': this.csrf, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, data: json?.data, body: json, message: json?.message, code: json?.code };
  }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  if (db.databaseName !== 'test') { console.error(`Refusing to run on database "${db.databaseName}" (test only)`); process.exit(2); }
  console.log(`Bunkers probe on database "${db.databaseName}" (${BASE})`);
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }
  const made = { types: [], cats: [] };

  section('1. The seeded owner list (npm run seed:bunkers)');
  const list = await admin.call('GET', '/bunkers/categories?withItems=1');
  check('GET /bunkers/categories?withItems=1 -> 200', list.status === 200, `${list.status} ${list.message}`);
  const want = seedRows();
  const seeded = (list.data || []).filter((c) => want.categories.some((w) => w.key === c.key));
  check('the 6 categories are there, in the owner order', JSON.stringify(seeded.map((c) => c.name)) === JSON.stringify(want.categories.map((c) => c.name)), seeded.map((c) => c.name).join(', '));
  const seededItems = seeded.flatMap((c) => c.items.map((i) => ({ cat: c.key, name: i.name, unit: i.unit })));
  check('all 29 items, each under its category with its unit', want.items.every((w) => seededItems.some((s) => s.cat === w.categoryKey && s.name === w.name && s.unit === w.unit)) && seeded.reduce((n, c) => n + c.itemCount, 0) >= 29,
    `${seededItems.length} items`);
  check('items keep the owner order inside a category (Fuel Oil)', JSON.stringify(seeded[0]?.items.map((i) => i.name)) === JSON.stringify(['HFO', 'VLSFO', 'HSFO', 'ULSFO', 'IFO 380', 'IFO 180']));
  const permRows = await db.collection('permissions').countDocuments({ module: 'bunkers' });
  const roleCount = await db.collection('roles').countDocuments({});
  check(`every role has a bunkers permission row (${permRows}/${roleCount})`, permRows === roleCount);

  section('2. Categories: create, duplicate, update, search');
  const c1 = await admin.call('POST', '/bunkers/categories', { name: '  ZB  Probe   Category ', sortOrder: 900 });
  if (c1.data?._id) made.cats.push(c1.data._id);
  check('create -> 201, name cleaned', c1.status === 201 && c1.data.name === 'ZB Probe Category' && c1.data.status === 'Active', `${c1.status} ${c1.message}`);
  const dup = await admin.call('POST', '/bunkers/categories', { name: 'zb-probe category' });
  check('duplicate name (case / spaces / punctuation ignored) -> 409 DUPLICATE', dup.status === 409 && dup.code === 'DUPLICATE', `${dup.status} ${dup.code}`);
  check('duplicate of a seeded category -> 409', (await admin.call('POST', '/bunkers/categories', { name: 'fuel oil' })).status === 409);
  const c2 = await admin.call('POST', '/bunkers/categories', { name: 'ZB Second Category', sortOrder: 901 });
  if (c2.data?._id) made.cats.push(c2.data._id);
  check('rename onto another category -> 409', (await admin.call('PUT', `/bunkers/categories/${c2.data?._id}`, { name: 'ZB probe category' })).status === 409);
  const up = await admin.call('PUT', `/bunkers/categories/${c2.data?._id}`, { name: 'ZB Second Category Renamed', status: 'Inactive' });
  check('update name + status -> 200', up.status === 200 && up.data.name === 'ZB Second Category Renamed' && up.data.status === 'Inactive', `${up.status} ${up.message}`);
  const inactive = await admin.call('GET', '/bunkers/categories?status=Inactive');
  check('status filter returns the inactive one, not the seeded ones', inactive.status === 200 && inactive.data.some((c) => c._id === c2.data?._id) && !inactive.data.some((c) => c.name === 'Fuel Oil'));

  section('3. Items: create, duplicate rules, move, search');
  const t1 = await admin.call('POST', '/bunkers/types', { categoryId: c1.data?._id, name: 'ZB Probe Oil', unit: 'L' });
  if (t1.data?._id) made.types.push(t1.data._id);
  check('create item -> 201 with its category name', t1.status === 201 && t1.data.categoryId?.name === 'ZB Probe Category' && t1.data.unit === 'L', `${t1.status} ${t1.message}`);
  check('same item name in the same category -> 409', (await admin.call('POST', '/bunkers/types', { categoryId: c1.data?._id, name: 'zb probe-oil', unit: 'MT' })).status === 409);
  const t2 = await admin.call('POST', '/bunkers/types', { categoryId: c2.data?._id, name: 'ZB Probe Oil', unit: 'MT' });
  if (t2.data?._id) made.types.push(t2.data._id);
  check('same item name in another category -> 201 (unique per category)', t2.status === 201, `${t2.status} ${t2.message}`);
  check('move it into the category that has the same name -> 409', (await admin.call('PUT', `/bunkers/types/${t2.data?._id}`, { categoryId: c1.data?._id })).status === 409);
  const t2u = await admin.call('PUT', `/bunkers/types/${t2.data?._id}`, { name: 'ZB Probe Water', unit: 'm3', sortOrder: 5 });
  check('update item name / unit / order -> 200', t2u.status === 200 && t2u.data.name === 'ZB Probe Water' && t2u.data.unit === 'm3', `${t2u.status} ${t2u.message}`);
  const byCat = await admin.call('GET', `/bunkers/types?categoryId=${c1.data?._id}`);
  check('list items by category', byCat.status === 200 && byCat.data.length === 1 && byCat.body.pagination.total === 1);
  const t3 = await admin.call('POST', '/bunkers/types', { categoryId: c1.data?._id, name: 'ZB Probe Inactive Item', unit: 'MT', status: 'Inactive' });
  if (t3.data?._id) made.types.push(t3.data._id);
  const fi = await admin.call('GET', '/bunkers/categories?withItems=1&status=Inactive');
  const fiC1 = (fi.data || []).find((c) => c._id === c1.data?._id);
  check('status Inactive finds an inactive item under an ACTIVE category (only the inactive items)', fi.status === 200 && fiC1 && fiC1.items.map((i) => i.name).join() === 'ZB Probe Inactive Item' && fiC1.itemCount === 2,
    JSON.stringify((fi.data || []).map((c) => [c.name, c.items?.length])));
  const fa = await admin.call('GET', '/bunkers/categories?withItems=1&status=Active');
  const faC2 = (fa.data || []).find((c) => c._id === c2.data?._id);
  check('status Active: the inactive category is listed only for its active item; the seeded ones are listed', faC2 && faC2.items.map((i) => i.name).join() === 'ZB Probe Water' && fa.data.some((c) => c.name === 'Fuel Oil'),
    JSON.stringify(faC2?.items?.map((i) => i.name)));
  const fiC2 = (fi.data || []).find((c) => c._id === c2.data?._id);
  check('status Inactive: the inactive category is listed (its own status) with no active item in it', fiC2 && fiC2.items.length === 0);
  const s = await admin.call('GET', '/bunkers/categories?withItems=1&search=vlsfo');
  check('search "vlsfo" -> only Fuel Oil with only VLSFO', s.status === 200 && s.data.length === 1 && s.data[0].name === 'Fuel Oil' && s.data[0].items.map((i) => i.name).join() === 'VLSFO', JSON.stringify((s.data || []).map((c) => [c.name, c.items?.length])));
  const s2 = await admin.call('GET', '/bunkers/categories?withItems=1&search=lubricating');
  check('search by category name -> the category with all 8 items', s2.data?.length === 1 && s2.data[0].items.length === 8);

  section('4. Validation');
  const bad = [
    ['POST', '/bunkers/categories', {}, 'no name'],
    ['POST', '/bunkers/categories', { name: '   ' }, 'blank name'],
    ['POST', '/bunkers/categories', { name: { $gt: '' } }, 'name not text (NoSQL)'],
    ['POST', '/bunkers/categories', { name: 'ZB X', status: 'Gone' }, 'bad status'],
    ['POST', '/bunkers/types', { name: 'ZB X', unit: 'MT' }, 'item without category'],
    ['POST', '/bunkers/types', { categoryId: c1.data?._id, name: 'ZB X', unit: 'kg' }, 'bad unit'],
    ['POST', '/bunkers/types', { categoryId: c1.data?._id, name: 'ZB X' }, 'no unit'],
    ['POST', '/bunkers/types', { categoryId: '000000000000000000000000', name: 'ZB X', unit: 'MT' }, 'unknown category'],
    ['GET', '/bunkers/categories/nope', null, 'bad id'],
    ['GET', '/bunkers/types?status=Gone', null, 'bad status filter'],
  ];
  for (const [m, u, b, what] of bad) {
    const r = await admin.call(m, u, b);
    check(`${what} -> 400`, r.status === 400, `${r.status} ${r.message}`);
  }
  check('unknown category id -> 404', (await admin.call('GET', '/bunkers/categories/000000000000000000000000')).status === 404);

  section('5. Delete guard');
  const blocked = await admin.call('DELETE', `/bunkers/categories/${c1.data?._id}`);
  check('a category with items -> 409 HAS_DEPENDENTS', blocked.status === 409 && blocked.code === 'HAS_DEPENDENTS', `${blocked.status} ${blocked.code} ${blocked.message}`);
  for (const id of made.types.splice(0)) check('delete item -> 200', (await admin.call('DELETE', `/bunkers/types/${id}`)).status === 200);
  for (const id of made.cats.splice(0)) check('delete the now empty category -> 200', (await admin.call('DELETE', `/bunkers/categories/${id}`)).status === 200);

  section('6. Access');
  check('no cookie -> 401', (await fetch(`${BASE}/bunkers/categories`)).status === 401);
  const viewer = await new Client().login('viewer@logistics.com', 'Demo@123456');
  if (viewer) {
    check('viewer can read', (await viewer.call('GET', '/bunkers/categories')).status === 200);
    check('viewer cannot create -> 403', (await viewer.call('POST', '/bunkers/categories', { name: 'ZB Viewer' })).status === 403);
  } else console.log('  info  viewer@logistics.com not available: skipped');
  const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
  if (partner) check('partner user -> 403 (bookings only)', (await partner.call('GET', '/bunkers/categories')).status === 403);
  else console.log('  info  partner@logistics.com not available: skipped');

  // safety net: anything left behind by a failed check
  const leftTypes = await db.collection('bunkertypes').deleteMany({ name: /^ZB / });
  const leftCats = await db.collection('bunkercategories').deleteMany({ name: /^ZB / });
  check('no ZB probe records left', (await db.collection('bunkercategories').countDocuments({ name: /^ZB / })) === 0, `${leftTypes.deletedCount}/${leftCats.deletedCount} cleaned`);

  await mongoose.disconnect();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
