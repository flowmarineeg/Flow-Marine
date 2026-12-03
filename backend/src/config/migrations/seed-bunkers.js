'use strict';

// Master data: loads the owner's vessel bunker list (6 categories, 29 items; bunker.logic.js SEED_LIST) and the
// `bunkers` permission rows for the roles that already exist. Idempotent and non-destructive: only missing rows are
// added; a category or item a user renamed, re-ordered or deactivated is never changed, and an existing permission
// row (an admin's toggles) is never overwritten.
//   npm run seed:bunkers [-- --dry]
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../db');
const logger = require('../../utils/logger');
const BunkerCategory = require('../../modules/bunkers/bunkerCategory.model');
const BunkerType = require('../../modules/bunkers/bunkerType.model');
const Role = require('../../modules/roles/role.model');
const Permission = require('../../modules/permissions/permission.model');
const { planSeed } = require('../../modules/bunkers/bunker.logic');

const DRY = process.argv.includes('--dry');
const READ = { read: true, view: true };
// same grants as seed.js ROLE_DEFS for a fresh database (SuperAdmin bypasses RBAC; Viewer = read on every module)
const GRANTS = { 'Operations Manager': READ, 'Finance Officer': READ, Viewer: READ };
const ALL = { create: true, read: true, update: true, delete: true, import: true, export: true, view: true };

const seedBunkers = async ({ dry = false } = {}) => {
  const existingCats = await BunkerCategory.find({}).select('key').lean();
  const existingItems = await BunkerType.find({}).select('categoryId key').lean();
  const plan = planSeed(existingCats, existingItems);
  let categories = 0; let items = 0; let permissions = 0;
  if (!dry) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (plan.categories.length) categories = (await BunkerCategory.insertMany(plan.categories, { session })).length;
        const cats = new Map((await BunkerCategory.find({}).select('key').session(session).lean()).map((c) => [c.key, c._id]));
        const rows = plan.items.map(({ categoryKey, ...it }) => ({ ...it, categoryId: cats.get(categoryKey) })).filter((r) => r.categoryId);
        if (rows.length) items = (await BunkerType.insertMany(rows, { session })).length;
      });
    } finally { await session.endSession(); }
  }
  const roles = await Role.find({}).select('name isSystem').lean();
  for (const r of roles) {
    if (await Permission.exists({ roleId: r._id, module: 'bunkers' })) continue;
    permissions++;
    if (!dry) await Permission.create({ roleId: r._id, module: 'bunkers', actions: r.isSystem ? ALL : (GRANTS[r.name] || {}) });
  }
  return { plannedCategories: plan.categories.length, plannedItems: plan.items.length, categories, items, permissions, roles: roles.length };
};

if (require.main === module) {
  connectDB()
    .then(() => seedBunkers({ dry: DRY }))
    .then((r) => {
      logger.info(`[seed-bunkers]${DRY ? ' DRY' : ''} categories to add ${r.plannedCategories} (added ${r.categories}), items to add ${r.plannedItems} (added ${r.items}), permission rows ${DRY ? 'to add' : 'added'} ${r.permissions} of ${r.roles} roles`);
      process.exit(0);
    })
    .catch((e) => { logger.error(e.message); process.exit(1); });
}

module.exports = { seedBunkers };
