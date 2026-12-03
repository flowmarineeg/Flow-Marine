'use strict';

// Vessel Charter Party probe (sprint vessel-charter-party-2026-12-03, Sprint A).
// Run against the dev server + the disposable TEST database:  node scripts/audit-probes/vessel-charter-probe.js
// Contract fields per C/P entry, optional delivery date, the vessel showing the newest entry, one PDF per entry.
// Builds one temporary vessel "ZCP..." and deletes it (and its files) at the end. PRINTS results, writes no report.
require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5000/api/v1';
const FILE_DIR = path.join(__dirname, '..', '..', 'src', 'uploads', 'vessels', 'charter');
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `  -> ${detail}` : ''}`); };
const section = (t) => console.log(`\n${t}`);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const onDisk = (url) => !!url && fs.existsSync(path.join(FILE_DIR, path.basename(url)));
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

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
    return { status: r.status, data: json?.data, message: json?.message };
  }
  async upload(url, buf, name, type) {
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type }), name);
    const r = await fetch(`${BASE}${url}`, { method: 'POST', headers: { Cookie: this.cookie, 'X-CSRF-Token': this.csrf }, body: fd });
    let json = null; try { json = await r.json(); } catch { /* not json */ }
    return { status: r.status, data: json?.data, message: json?.message };
  }
  async raw(url) { return fetch(`${BASE}${url}`, { headers: { Cookie: this.cookie } }); }
}

(async () => {
  const health = await fetch(`${BASE}/health`).then((r) => r.ok).catch(() => false);
  if (!health) { console.error(`Server not reachable at ${BASE} - start it with npm run dev`); process.exit(2); }
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  if (db.databaseName !== 'test') { console.error(`Refusing to run on database "${db.databaseName}" (test only)`); process.exit(2); }
  console.log(`Vessel charter probe on database "${db.databaseName}" (${BASE})`);
  const admin = await new Client().login(process.env.ADMIN_EMAIL || 'admin@logistics.com', process.env.ADMIN_PASSWORD || 'Admin@123456');
  if (!admin) { console.error('admin login failed'); process.exit(2); }

  const RUN = String(Date.now()).slice(-6);
  const imo = `9${RUN}`;
  const base = { vesselCode: `ZCP${RUN}`, vesselName: `ZCP Probe Vessel ${RUN}`, imoNumber: imo, callSign: 'ZCPCALL', capacity: 1200 };
  const cp1 = { charterPartyDate: day(-60), redeliveryDate: day(200), ownerName: 'First Owners Ltd', dailyHireRate: 11000.5, ownershipDescription: '12 months TC',
    ownerContacts: [{ name: 'Capt First', email: 'first@owners.test', phone: '+100', title: 'Chartering' }] };
  let vid = null;

  section('1. Entry without delivery date, contract in the entry');
  const c = await admin.call('POST', '/vessels', { ...base, ownershipType: 'Time Charter', ownerName: 'Body Owner (ignored)', defaultDailyHireRate: 1, charterHistory: [cp1] });
  vid = c.data?._id;
  check('create a Time Charter vessel whose entry has no delivery date -> 201', c.status === 201, `${c.status} ${c.message}`);
  const e1 = c.data?.charterHistory?.[0];
  check('entry stored with its contract (owner, hire rate, contacts, description), delivery empty', e1 && e1.deliveryDate === null && e1.ownerName === 'First Owners Ltd' && e1.dailyHireRate === '11000.50' && e1.ownerContacts?.[0]?.name === 'Capt First' && e1.ownershipDescription === '12 months TC', JSON.stringify(e1));
  check('vessel charter start stays empty until a delivery date (owner D2); end = redelivery', c.data?.charterStartDate === null && String(c.data?.charterEndDate).startsWith(day(200)));
  check('vessel shows the entry contract, the body values are ignored for a chartered vessel', c.data?.ownerName === 'First Owners Ltd' && c.data?.defaultDailyHireRate === '11000.50' && c.data?.ownerContacts?.[0]?.name === 'Capt First' && c.data?.ownershipDescription === '12 months TC',
    JSON.stringify([c.data?.ownerName, c.data?.defaultDailyHireRate]));
  check('no "incomplete" fields on the vessel', Array.isArray(c.data?.incompleteFields) && c.data.incompleteFields.length === 0, JSON.stringify(c.data?.incompleteFields));

  section('2. One PDF per entry');
  const fileUrl = (v, i = 0) => v?.charterHistory?.[i]?.contractFileUrl;
  const beforeFiles = fs.existsSync(FILE_DIR) ? fs.readdirSync(FILE_DIR).length : 0;
  const up = await admin.upload(`/vessels/${vid}/charter/${e1?._id}/file`, PDF, 'cp-first.pdf', 'application/pdf');
  check('upload a PDF to the entry -> 200, entry has the file, file on disk', up.status === 200 && up.data?.charterHistory?.[0]?.hasContractFile === true && up.data.charterHistory[0].contractOriginalName === 'cp-first.pdf' && onDisk(fileUrl(up.data)), `${up.status} ${up.message}`);
  const firstUrl = fileUrl(up.data);
  const dl = await admin.raw(`/vessels/${vid}/charter/${e1?._id}/file`);
  const body = Buffer.from(await dl.arrayBuffer());
  check('download -> 200 application/pdf, same bytes', dl.status === 200 && (dl.headers.get('content-type') || '').includes('application/pdf') && body.equals(PDF));
  const rep = await admin.upload(`/vessels/${vid}/charter/${e1?._id}/file`, PDF, 'cp-first-v2.pdf', 'application/pdf');
  check('replace -> new file recorded, the old file removed from disk', rep.status === 200 && fileUrl(rep.data) !== firstUrl && onDisk(fileUrl(rep.data)) && !onDisk(firstUrl), `${rep.status} ${rep.message}`);
  check('text sent as PDF -> 400 (content check)', (await admin.upload(`/vessels/${vid}/charter/${e1?._id}/file`, Buffer.from('not a pdf'), 'x.pdf', 'application/pdf')).status === 400);
  check('a .txt file -> 400 (PDF only)', (await admin.upload(`/vessels/${vid}/charter/${e1?._id}/file`, Buffer.from('hello'), 'x.txt', 'text/plain')).status === 400);
  check('unknown entry -> 404', (await admin.upload(`/vessels/${vid}/charter/000000000000000000000000/file`, PDF, 'x.pdf', 'application/pdf')).status === 404);
  check('unknown vessel -> 404', (await admin.upload(`/vessels/000000000000000000000000/charter/${e1?._id}/file`, PDF, 'x.pdf', 'application/pdf')).status === 404);
  const afterBad = fs.existsSync(FILE_DIR) ? fs.readdirSync(FILE_DIR).length : 0;
  check('refused uploads leave no file behind (only the one live PDF was added)', afterBad === beforeFiles + 1, `${beforeFiles} -> ${afterBad}`);
  check('download of an entry without a PDF -> 404', (await admin.raw(`/vessels/${vid}/charter/000000000000000000000000/file`)).status === 404);

  section('3. A second C/P entry: history keeps the first contract and its PDF');
  const g = await admin.call('GET', `/vessels/${vid}`);
  const keep = g.data.charterHistory; // what the screen sends back: the saved entries + the new one
  const cp2 = { charterPartyDate: day(-5), deliveryDate: day(-1), deliveryPrice: 500, redeliveryDate: day(20), ownerName: 'Second Owners SA', dailyHireRate: 13000, ownerContacts: [], ownershipDescription: null };
  const u2 = await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [...keep, cp2] });
  const h = u2.data?.charterHistory || [];
  check('second entry appended -> 200, two entries', u2.status === 200 && h.length === 2, `${u2.status} ${u2.message}`);
  check('first entry keeps its owner, hire rate, contacts and its PDF', h[0]?.ownerName === 'First Owners Ltd' && h[0]?.dailyHireRate === '11000.50' && h[0]?.ownerContacts?.length === 1 && h[0]?.hasContractFile && onDisk(h[0]?.contractFileUrl));
  check('vessel now shows the newest entry: owner, hire rate, delivery = charter start, alert (20 days)', u2.data?.ownerName === 'Second Owners SA' && u2.data?.defaultDailyHireRate === '13000.00' && String(u2.data?.charterStartDate).startsWith(day(-1)) && u2.data?.redeliveryAlert?.daysLeft <= 20);
  check('fields the newest entry leaves empty keep the vessel value (contacts, description)', u2.data?.ownerContacts?.[0]?.name === 'Capt First' && u2.data?.ownershipDescription === '12 months TC', JSON.stringify([u2.data?.ownerContacts, u2.data?.ownershipDescription]));
  const forged = await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ ...h[0], contractFileUrl: '/uploads/vessels/charter/forged.pdf', contractOriginalName: 'forged.pdf' }, h[1]] });
  check('a body cannot set or change an entry PDF (server-owned)', forged.status === 200 && forged.data?.charterHistory?.[0]?.contractFileUrl === h[0]?.contractFileUrl && forged.data.charterHistory[1].contractFileUrl === null);
  const ownerOnly = await admin.call('PUT', `/vessels/${vid}`, { ownerName: 'Typed on the vessel' });
  check('without charterHistory in the body the vessel fields still save as before', ownerOnly.status === 200 && ownerOnly.data?.ownerName === 'Typed on the vessel');

  section('4. Validation');
  check('entry without redelivery date -> 400', (await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ deliveryDate: day(1) }] })).status === 400);
  check('redelivery before delivery -> 400', (await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ deliveryDate: day(10), redeliveryDate: day(5) }] })).status === 400);
  check('bad daily hire rate -> 400', (await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ redeliveryDate: day(5), dailyHireRate: 'abc' }] })).status === 400);
  check('contact without a name -> 400', (await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ redeliveryDate: day(5), ownerContacts: [{ email: 'x@y.test' }] }] })).status === 400);
  check('owner name not text (NoSQL object) -> 400', (await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [{ redeliveryDate: day(5), ownerName: { $gt: '' } }] })).status === 400);
  const after = await admin.call('GET', `/vessels/${vid}`);
  check('refused saves changed nothing (still two entries)', after.data?.charterHistory?.length === 2);

  section('5. Removing the PDF, dropping an entry, access');
  const e1id = after.data.charterHistory[0]._id;
  const e1url = after.data.charterHistory[0].contractFileUrl;
  const rm = await admin.call('DELETE', `/vessels/${vid}/charter/${e1id}/file`);
  check('remove the PDF -> 200, entry has none, file gone', rm.status === 200 && rm.data?.charterHistory?.[0]?.hasContractFile === false && !onDisk(e1url), `${rm.status} ${rm.message}`);
  const up2 = await admin.upload(`/vessels/${vid}/charter/${e1id}/file`, PDF, 'again.pdf', 'application/pdf');
  const againUrl = fileUrl(up2.data);
  const dropped = await admin.call('PUT', `/vessels/${vid}`, { charterHistory: [up2.data.charterHistory[1]] });
  check('an entry dropped by a save takes its PDF with it', dropped.status === 200 && dropped.data?.charterHistory?.length === 1 && !onDisk(againUrl), `${dropped.status} ${dropped.message}`);
  check('no cookie -> 401', (await fetch(`${BASE}/vessels/${vid}/charter/${e1id}/file`)).status === 401);
  const partner = await new Client().login('partner@logistics.com', 'Demo@123456');
  if (partner) check('partner user -> 403', (await partner.raw(`/vessels/${vid}/charter/${e1id}/file`)).status === 403);
  const viewer = await new Client().login('viewer@logistics.com', 'Demo@123456');
  if (viewer) check('viewer (vessels read only) cannot upload -> 403', (await viewer.upload(`/vessels/${vid}/charter/${dropped.data?.charterHistory?.[0]?._id}/file`, PDF, 'v.pdf', 'application/pdf')).status === 403);

  section('6. Owned vessel unchanged');
  const own = await admin.call('POST', '/vessels', { ...base, vesselCode: `ZCQ${RUN}`, imoNumber: `8${RUN}`, ownershipType: 'Owned', ownerName: 'Own Fleet', defaultDailyHireRate: 9000 });
  check('Owned vessel keeps owner / hire rate on the vessel', own.status === 201 && own.data?.ownerName === 'Own Fleet' && own.data?.defaultDailyHireRate === '9000.00', `${own.status} ${own.message}`);

  // cleanup: deleting the vessels also removes their C/P PDFs
  const lastUrl = (await admin.call('GET', `/vessels/${vid}`)).data?.charterHistory?.map((e) => e.contractFileUrl).filter(Boolean) || [];
  const del = await admin.call('DELETE', `/vessels/${vid}`);
  if (own.data?._id) await admin.call('DELETE', `/vessels/${own.data._id}`);
  check('temporary vessels deleted, their PDFs removed', del.status === 200 && lastUrl.every((u) => !onDisk(u)) && (await db.collection('vessels').countDocuments({ vesselCode: { $in: [`ZCP${RUN}`, `ZCQ${RUN}`] } })) === 0, `${del.status} ${del.message}`);

  await mongoose.disconnect();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed${failed ? `, ${failed} FAILED` : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
