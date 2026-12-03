'use strict';

// Master data: vessel bunker categories and their items (sprint bunkers-masterdata-2026-12-03). Pure rules, unit-tested.

const BUNKER_UNITS = ['MT', 'L', 'm3'];
const BUNKER_STATUS = ['Active', 'Inactive'];

/** Display name: trimmed, inner spaces collapsed. */
const cleanName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

/** Duplicate key: case, spaces and punctuation ignored ("IFO 380" = "ifo-380" = "IFO380"). */
const nameKey = (s) => cleanName(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// The owner's list (prompt.txt 2026-12-03), in this order. Units: owner decision D2.
const SEED_LIST = [
  { name: 'Fuel Oil', unit: 'MT', items: ['HFO', 'VLSFO', 'HSFO', 'ULSFO', 'IFO 380', 'IFO 180'] },
  { name: 'Marine Gas Oil (MGO)', unit: 'MT', items: ['MGO', 'DMA', 'DMZ'] },
  { name: 'Marine Diesel Oil (MDO)', unit: 'MT', items: ['MDO', 'DMB'] },
  { name: 'Lubricating Oil', unit: 'L', items: ['Main Engine Oil', 'Auxiliary Engine Oil', 'Cylinder Oil', 'System Oil', 'Hydraulic Oil', 'Gear Oil', 'Stern Tube Oil', 'Compressor Oil'] },
  { name: 'Fresh Water', unit: 'MT', items: ['Fresh Water', 'Drinking Water', 'Technical Water'] },
  { name: 'Other Bunkers', unit: 'MT', items: ['LNG', 'LPG', 'Methanol', 'Biofuel', 'Ammonia', { name: 'Marine Gas Oil Additives', unit: 'L' }, { name: 'Urea (AdBlue)', unit: 'L' }] },
];

/** The seed list flattened: categories [{name, key, sortOrder}] and items [{categoryKey, name, key, unit, sortOrder}]. */
const seedRows = (list = SEED_LIST) => {
  const categories = []; const items = [];
  list.forEach((c, ci) => {
    const categoryKey = nameKey(c.name);
    categories.push({ name: cleanName(c.name), key: categoryKey, sortOrder: (ci + 1) * 10 });
    c.items.forEach((it, ii) => {
      const name = cleanName(typeof it === 'string' ? it : it.name);
      items.push({ categoryKey, name, key: nameKey(name), unit: (typeof it === 'string' ? null : it.unit) || c.unit, sortOrder: (ii + 1) * 10 });
    });
  });
  return { categories, items };
};

/**
 * What the seed must insert, given what exists: existingCategories [{_id, key}], existingItems [{categoryId, key}].
 * Only missing rows are returned; an existing row (even re-ordered or deactivated by a user) is never touched. An item
 * counts as present in ANY category (no name repeats across the list), so an item a user moved is not added twice.
 * Returns { categories: [rows to insert], items: [rows to insert, with categoryKey] }.
 */
const planSeed = (existingCategories = [], existingItems = [], list = SEED_LIST) => {
  const { categories, items } = seedRows(list);
  const catByKey = new Map(existingCategories.map((c) => [c.key, String(c._id)]));
  const itemKeys = new Set(existingItems.map((i) => i.key));
  return {
    categories: categories.filter((c) => !catByKey.has(c.key)),
    items: items.filter((i) => !itemKeys.has(i.key)),
  };
};

module.exports = { BUNKER_UNITS, BUNKER_STATUS, cleanName, nameKey, SEED_LIST, seedRows, planSeed };
