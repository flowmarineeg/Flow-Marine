'use strict';

// Round code from the vessel name (sprint round-auto-number-2026-12-03).
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/modules/rounds/roundCode.logic');

test('roundPrefix: first 3 letters / digits, upper-case, spaces and punctuation skipped', () => {
  assert.equal(L.roundPrefix('SENATOR'), 'SEN');
  assert.equal(L.roundPrefix('Msc Anna'), 'MSC');
  assert.equal(L.roundPrefix('M.V. Al-Noor'), 'MVA');
  assert.equal(L.roundPrefix('  e2e Probe'), 'E2E');
  assert.equal(L.roundPrefix('Óscar'), 'OSC'); // accents dropped
  assert.equal(L.roundPrefix('AB'), 'AB');     // shorter names keep what they have
  assert.equal(L.roundPrefix(''), L.FALLBACK_PREFIX);
  assert.equal(L.roundPrefix(null), L.FALLBACK_PREFIX);
  assert.equal(L.roundPrefix('---'), L.FALLBACK_PREFIX);
});

test('formatRoundCode: <PREFIX>R + 4 digits, more digits after 9999', () => {
  assert.equal(L.formatRoundCode('SEN', 1), 'SENR0001');
  assert.equal(L.formatRoundCode('SEN', 42), 'SENR0042');
  assert.equal(L.formatRoundCode('SEN', 9999), 'SENR9999');
  assert.equal(L.formatRoundCode('SEN', 10000), 'SENR10000');
  assert.throws(() => L.formatRoundCode('SEN', 0), /positive integer/);
  assert.throws(() => L.formatRoundCode('SEN', 1.5), /positive integer/);
});

test('roundCounterKey: one counter per prefix, apart from the old global "round" counter', () => {
  assert.equal(L.roundCounterKey('SEN'), 'round:SEN');
  assert.notEqual(L.roundCounterKey('SEN'), 'round');
});
