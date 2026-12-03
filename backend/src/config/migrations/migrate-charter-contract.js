'use strict';

// 2026-12-03 (sprint vessel-charter-party): each Charter Party entry now carries its own Ownership & Charter Contract
// (owner, daily hire rate, contacts, description). This copies the vessel's current values into the NEWEST entry of
// every chartered vessel whose newest entry has none of them yet, so the current contract shows in the history.
// Older entries stay without them (their contract was never recorded). Idempotent: an entry that already has any of
// the four fields is left alone.
//   npm run migrate:charter-contract [-- --dry]
require('dotenv').config();
const connectDB = require('../db');
const logger = require('../../utils/logger');
const Vessel = require('../../modules/vessels/vessel.model');
const { CHARTER_TYPES, latestCharter } = require('../../modules/vessels/vessel.logic');

const DRY = process.argv.includes('--dry');
const blank = (v) => v === null || v === undefined || v === '';
const hasContract = (e) => !blank(e.ownerName) || !blank(e.dailyHireRateMinor) || (e.ownerContacts || []).length > 0 || !blank(e.ownershipDescription);

const migrate = async ({ dry = false } = {}) => {
  const vessels = await Vessel.find({ ownershipType: { $in: CHARTER_TYPES }, 'charterHistory.0': { $exists: true } });
  let filled = 0; let skipped = 0;
  for (const v of vessels) {
    const last = latestCharter(v.charterHistory);
    if (hasContract(last)) { skipped++; continue; }
    filled++;
    if (dry) continue;
    last.ownerName = v.ownerName || null;
    last.dailyHireRateMinor = v.defaultDailyHireRateMinor ?? null;
    last.ownerContacts = (v.ownerContacts || []).map((c) => ({ name: c.name, title: c.title, phone: c.phone, email: c.email }));
    last.ownershipDescription = v.ownershipDescription || null;
    await v.save();
  }
  return { vessels: vessels.length, filled, skipped };
};

if (require.main === module) {
  connectDB()
    .then(() => migrate({ dry: DRY }))
    .then((r) => { logger.info(`[migrate-charter-contract]${DRY ? ' DRY' : ''} chartered vessels with history ${r.vessels}: newest entry ${DRY ? 'to fill' : 'filled'} ${r.filled}, already had a contract ${r.skipped}`); process.exit(0); })
    .catch((e) => { logger.error(e.message); process.exit(1); });
}

module.exports = { migrate };
