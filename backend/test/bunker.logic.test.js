'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BUNKER_UNITS, cleanName, nameKey, SEED_LIST, seedRows, planSeed } = require('../src/modules/bunkers/bunker.logic');

test('cleanName trims and collapses spaces; nameKey ignores case, spaces and punctuation', () => {
  assert.equal(cleanName('  IFO   380 '), 'IFO 380');
  assert.equal(cleanName(null), '');
  assert.equal(nameKey('IFO 380'), nameKey('ifo-380'));
  assert.equal(nameKey('Urea (AdBlue)'), 'ureaadblue');
  assert.equal(nameKey('  '), '');
});

test('the owner list: 6 categories, 29 items, in the given order, every unit allowed', () => {
  const { categories, items } = seedRows();
  assert.deepEqual(categories.map((c) => c.name), ['Fuel Oil', 'Marine Gas Oil (MGO)', 'Marine Diesel Oil (MDO)', 'Lubricating Oil', 'Fresh Water', 'Other Bunkers']);
  assert.equal(items.length, 29);
  assert.deepEqual(SEED_LIST.map((c) => c.items.length), [6, 3, 2, 8, 3, 7]);
  assert.ok(items.every((i) => BUNKER_UNITS.includes(i.unit)));
  assert.deepEqual(categories.map((c) => c.sortOrder), [10, 20, 30, 40, 50, 60]);
  // no duplicate inside a category, and every category key is unique
  assert.equal(new Set(categories.map((c) => c.key)).size, 6);
  assert.equal(new Set(items.map((i) => `${i.categoryKey}|${i.key}`)).size, 29);
});

test('units (owner D2): fuels / gas oil / diesel / water / gases = MT, lubricating oils + additives + urea = L', () => {
  const unitOf = (name) => seedRows().items.find((i) => i.name === name).unit;
  for (const n of ['VLSFO', 'IFO 180', 'MGO', 'DMB', 'Fresh Water', 'Drinking Water', 'LNG', 'Ammonia', 'Methanol']) assert.equal(unitOf(n), 'MT', n);
  for (const n of ['Cylinder Oil', 'Stern Tube Oil', 'Marine Gas Oil Additives', 'Urea (AdBlue)']) assert.equal(unitOf(n), 'L', n);
});

test('planSeed: empty DB -> everything; full DB -> nothing; a renamed-in-case / partial DB -> only the missing rows', () => {
  const all = planSeed([], []);
  assert.equal(all.categories.length, 6); assert.equal(all.items.length, 29);
  const { categories, items } = seedRows();
  const cats = categories.map((c, i) => ({ _id: `c${i}`, key: c.key }));
  const idOf = new Map(cats.map((c) => [c.key, c._id]));
  const full = items.map((i) => ({ categoryId: idOf.get(i.categoryKey), key: i.key }));
  assert.deepEqual(planSeed(cats, full), { categories: [], items: [] });
  // one category missing with its items; one item removed from another category
  const partialCats = cats.filter((c) => c.key !== nameKey('Fresh Water'));
  const partialItems = full.filter((i) => i.categoryId !== idOf.get(nameKey('Fresh Water')) && i.key !== nameKey('VLSFO'));
  const p = planSeed(partialCats, partialItems);
  assert.deepEqual(p.categories.map((c) => c.name), ['Fresh Water']);
  assert.deepEqual(p.items.map((i) => i.name).sort(), ['Drinking Water', 'Fresh Water', 'Technical Water', 'VLSFO']);
  // an item a user moved to another category is not added again
  const moved = full.map((i) => (i.key === nameKey('HFO') ? { ...i, categoryId: idOf.get(nameKey('Other Bunkers')) } : i));
  assert.deepEqual(planSeed(cats, moved).items, []);
  // every item name of the list is unique across the whole list (what makes the rule above safe)
  assert.equal(new Set(items.map((i) => i.key)).size, 29);
});
