'use strict';

// Master data: vessel bunker categories and items (sprint bunkers-masterdata-2026-12-03).
const mongoose = require('mongoose');
const AppError = require('../../utils/AppError');
const { escapeRegex } = require('../../utils/escapeRegex');
const { assertNoDependents, DEPENDENTS } = require('../../utils/dependents');
const { DEFAULT_PAGE, DEFAULT_LIMIT, MAX_LIMIT } = require('../../config/constants');
const BunkerCategory = require('./bunkerCategory.model');
const BunkerType = require('./bunkerType.model');
const { cleanName, nameKey } = require('./bunker.logic');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v)) && /^[a-f0-9]{24}$/i.test(String(v));
const needId = (v, what) => { if (!isId(v)) throw new AppError(400, `Invalid ${what} id`, 'INVALID_ID'); return String(v); };
const sortAsList = { sortOrder: 1, name: 1, _id: 1 };

// ── categories ───────────────────────────────────────────────────────────────

/**
 * All categories in list order, each with itemCount; withItems adds their items. `search` keeps a category whose name
 * matches (with all its items) or the items whose name matches. `status` keeps the items with that status, shown under
 * their category whatever the category's own status, plus the categories that have that status themselves (so an
 * Inactive item of an Active category is found by "Inactive").
 */
const listCategories = async ({ search = '', status = '', withItems = false } = {}) => {
  const categories = await BunkerCategory.find({}).sort(sortAsList).lean();
  const counts = new Map((await BunkerType.aggregate([{ $group: { _id: '$categoryId', n: { $sum: 1 } } }])).map((c) => [String(c._id), c.n]));
  const items = withItems || search || status
    ? await BunkerType.find(status ? { status } : {}).sort(sortAsList).lean()
    : [];
  const rx = search ? new RegExp(escapeRegex(cleanName(search)), 'i') : null;
  const out = [];
  for (const c of categories) {
    let own = items.filter((i) => String(i.categoryId) === String(c._id));
    if (status && c.status !== status && !own.length) continue;
    if (rx && !rx.test(c.name)) {
      own = own.filter((i) => rx.test(i.name));
      if (!own.length) continue;
    }
    out.push({ ...c, itemCount: counts.get(String(c._id)) || 0, ...(withItems ? { items: own } : {}) });
  }
  return out;
};

const getCategory = async (id) => {
  const c = await BunkerCategory.findById(needId(id, 'category')).lean();
  if (!c) throw new AppError(404, 'Bunker category not found', 'NOT_FOUND');
  return c;
};

const assertCategoryFree = async (key, exceptId = null) => {
  const q = { key, ...(exceptId ? { _id: { $ne: exceptId } } : {}) };
  const dup = await BunkerCategory.findOne(q).select('name').lean();
  if (dup) throw new AppError(409, `A bunker category "${dup.name}" already exists`, 'DUPLICATE');
};

const createCategory = async (data, userId) => {
  const name = cleanName(data.name);
  const key = nameKey(name);
  if (!key) throw new AppError(400, 'Category name is required', 'VALIDATION');
  await assertCategoryFree(key);
  const doc = await BunkerCategory.create({ name, key, sortOrder: Number(data.sortOrder) || 0, status: data.status || 'Active', createdBy: userId });
  return doc.toObject();
};

const updateCategory = async (id, data, userId) => {
  const c = await BunkerCategory.findById(needId(id, 'category'));
  if (!c) throw new AppError(404, 'Bunker category not found', 'NOT_FOUND');
  if (data.name !== undefined) {
    const name = cleanName(data.name);
    const key = nameKey(name);
    if (!key) throw new AppError(400, 'Category name is required', 'VALIDATION');
    await assertCategoryFree(key, c._id);
    c.name = name; c.key = key;
  }
  if (data.sortOrder !== undefined) c.sortOrder = Number(data.sortOrder) || 0;
  if (data.status !== undefined) c.status = data.status;
  c.updatedBy = userId;
  await c.save();
  return c.toObject();
};

const deleteCategory = async (id) => {
  const c = await getCategory(id);
  await assertNoDependents('bunker category', c._id, DEPENDENTS.bunkerCategory);
  await BunkerCategory.deleteOne({ _id: c._id });
};

// ── items ────────────────────────────────────────────────────────────────────

const listTypes = async ({ categoryId = '', search = '', status = '', page = DEFAULT_PAGE, limit = DEFAULT_LIMIT } = {}) => {
  const q = {};
  if (categoryId) q.categoryId = needId(categoryId, 'category');
  if (status) q.status = status;
  if (search) q.name = { $regex: escapeRegex(cleanName(search)), $options: 'i' };
  const lim = Math.min(Math.max(Number(limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const pg = Math.max(Number(page) || 1, 1);
  const [data, total] = await Promise.all([
    BunkerType.find(q).sort({ categoryId: 1, ...sortAsList }).skip((pg - 1) * lim).limit(lim).populate('categoryId', 'name status').lean(),
    BunkerType.countDocuments(q),
  ]);
  return { data, total, page: pg, limit: lim };
};

const getType = async (id) => {
  const t = await BunkerType.findById(needId(id, 'bunker item')).populate('categoryId', 'name status').lean();
  if (!t) throw new AppError(404, 'Bunker item not found', 'NOT_FOUND');
  return t;
};

const assertTypeFree = async (categoryId, key, exceptId = null) => {
  const q = { categoryId, key, ...(exceptId ? { _id: { $ne: exceptId } } : {}) };
  const dup = await BunkerType.findOne(q).select('name').lean();
  if (dup) throw new AppError(409, `"${dup.name}" already exists in this category`, 'DUPLICATE');
};

const assertCategoryExists = async (categoryId) => {
  if (!(await BunkerCategory.exists({ _id: needId(categoryId, 'category') }))) throw new AppError(400, 'Bunker category not found', 'CATEGORY_NOT_FOUND');
};

const createType = async (data, userId) => {
  await assertCategoryExists(data.categoryId);
  const name = cleanName(data.name);
  const key = nameKey(name);
  if (!key) throw new AppError(400, 'Item name is required', 'VALIDATION');
  await assertTypeFree(data.categoryId, key);
  const doc = await BunkerType.create({ categoryId: data.categoryId, name, key, unit: data.unit, sortOrder: Number(data.sortOrder) || 0, status: data.status || 'Active', createdBy: userId });
  return getType(doc._id);
};

const updateType = async (id, data, userId) => {
  const t = await BunkerType.findById(needId(id, 'bunker item'));
  if (!t) throw new AppError(404, 'Bunker item not found', 'NOT_FOUND');
  const categoryId = data.categoryId !== undefined ? data.categoryId : t.categoryId;
  if (data.categoryId !== undefined) await assertCategoryExists(categoryId);
  const name = data.name !== undefined ? cleanName(data.name) : t.name;
  const key = nameKey(name);
  if (!key) throw new AppError(400, 'Item name is required', 'VALIDATION');
  await assertTypeFree(categoryId, key, t._id);
  Object.assign(t, { categoryId, name, key, updatedBy: userId });
  if (data.unit !== undefined) t.unit = data.unit;
  if (data.sortOrder !== undefined) t.sortOrder = Number(data.sortOrder) || 0;
  if (data.status !== undefined) t.status = data.status;
  await t.save();
  return getType(t._id);
};

const deleteType = async (id) => {
  const t = await getType(id);
  await assertNoDependents('bunker item', t._id, DEPENDENTS.bunkerType);
  await BunkerType.deleteOne({ _id: t._id });
};

module.exports = { listCategories, getCategory, createCategory, updateCategory, deleteCategory, listTypes, getType, createType, updateType, deleteType };
