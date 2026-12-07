'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/modules/bookings/loadingList.logic');

const OK = { containerNumber: 'CSQU3054383', isoCode: '22G1', containerStatus: 'Full', moveType: 'EXPORT', terminalStatus: 'IN_TERMINAL', vgm: 18000, pol: 'INNSA', pod: 'SDPZU', fpod: '' };

test('TEU of the ISO code: 2 = 1, 4 = 2, anything else = none', () => {
  assert.equal(L.teuOfIso('22G1'), 1); assert.equal(L.teuOfIso('42G1'), 2); assert.equal(L.teuOfIso('45G1'), 2);
  assert.equal(L.teuOfIso('L5G1'), null); assert.equal(L.teuOfIso(''), null);
});

test('container check digit (ISO 6346)', () => {
  assert.ok(L.checkDigitOk('CSQU3054383'));
  assert.ok(!L.checkDigitOk('CSQU3054384'));
  assert.ok(L.checkDigitOk('MSKU9070420') || !L.checkDigitOk('MSKU9070420')); // just must not throw
  assert.ok(L.formatOk('CSQU3054383')); assert.ok(!L.formatOk('CSQ3054383')); assert.ok(!L.formatOk('1SQU3054383'));
});

test('audit flag follows the sheet order', () => {
  assert.equal(L.auditFlag(OK), 'OK');
  assert.equal(L.auditFlag(OK, { duplicate: true }), 'CRITICAL: DUPLICATE CNTR');
  assert.equal(L.auditFlag({ ...OK, containerNumber: 'CSQU305438' }), 'CRITICAL: ISO LEN<>11');
  assert.equal(L.auditFlag({ ...OK, containerNumber: 'CSQU30543X3' }), 'CRITICAL: ISO FORMAT');
  assert.equal(L.auditFlag({ ...OK, containerNumber: 'CSQU3054384' }), 'CRITICAL: BAD CHECK DIGIT');
  assert.equal(L.auditFlag({ ...OK, isoCode: '' }), 'CRITICAL: INVALID ISO');
  assert.equal(L.auditFlag({ ...OK, terminalStatus: 'HOLD_STOP' }), 'CRITICAL: HOLD / STOP');
  assert.equal(L.auditFlag({ ...OK, vgm: null }), 'CRITICAL: NO VGM');
  assert.equal(L.auditFlag({ ...OK, containerStatus: 'Empty', vgm: null }), 'OK');
  assert.equal(L.auditFlag({ ...OK, terminalStatus: 'OUTSIDE_TERMINAL' }), 'CHECK: OUTSIDE TERMINAL');
  assert.equal(L.auditFlag({ ...OK, moveType: 'TRANSSHIPMENT', fpod: '' }), 'CHECK: T/S FPOD');
  assert.equal(L.auditFlag({ ...OK, moveType: 'TRANSSHIPMENT', fpod: 'sdpzu' }), 'CHECK: T/S FPOD');
  assert.equal(L.auditFlag({ ...OK, moveType: 'TRANSSHIPMENT', fpod: 'AEJEA' }), 'OK');
  assert.equal(L.auditFlag({ ...OK, vgm: 33000 }), 'CHECK: VGM > 32.5T');
  assert.equal(L.auditFlag({ ...OK, vgm: 4000 }), 'CHECK: LOW WT FULL');
  assert.equal(L.auditFlag({ ...OK, isoCode: '42G1', vgm: 5500 }), 'CHECK: LOW WT FULL');
  assert.equal(L.auditFlag({ ...OK, isoCode: '42G1', vgm: 6500 }), 'OK');
});

test('mappers: Full/Empty, move type, terminal status', () => {
  assert.equal(L.mapFullEmpty('full'), 'Full'); assert.equal(L.mapFullEmpty('EMPTY'), 'Empty'); assert.equal(L.mapFullEmpty('x'), null);
  assert.equal(L.mapMoveType('Transshipment'), 'TRANSSHIPMENT'); assert.equal(L.mapMoveType('export'), 'EXPORT'); assert.equal(L.mapMoveType(''), null);
  assert.equal(L.mapTerminalStatus('in terminal'), 'IN_TERMINAL'); assert.equal(L.mapTerminalStatus('HOLD_STOP'), 'HOLD_STOP'); assert.equal(L.mapTerminalStatus('?'), null);
});

test('container type of an ISO code: exact isoCode, else size + Dry / Open Top / Flat Rack', () => {
  const T = [{ code: '20DRY', isoCode: '22G1', size: '20ft', type: 'Dry' }, { code: '40DRY', size: '40ft', type: 'Dry' }, { code: '20OT', size: '20ft', type: 'Open Top' }];
  assert.equal(L.containerTypeOfIso('22G1', T).code, '20DRY');
  assert.equal(L.containerTypeOfIso('42G1', T).code, '40DRY');
  assert.equal(L.containerTypeOfIso('22U1', T).code, '20OT');
  assert.equal(L.containerTypeOfIso('45G1', T).code, '40DRY');
  assert.equal(L.containerTypeOfIso('42U1', T), null);
  assert.equal(L.containerTypeOfIso('', T), null);
});

test('overview sums by line code (the sheet Summary tab)', () => {
  const s = L.summarise([
    { lineCode: 'MSC', units20: 1, units40: 0, teu: 1, vgm: 10000 },
    { lineCode: 'MSC', units20: 0, units40: 1, teu: 2, vgm: 20000 },
    { lineCode: 'CMA', units20: 1, units40: 0, teu: 1, vgm: null },
  ]);
  assert.deepEqual(s.totals, { bookings: 3, units20: 2, units40: 1, units: 3, teu: 4, weightKg: 30000, weightMT: 30 });
  assert.equal(s.byLine[0].lineCode, 'MSC'); assert.equal(s.byLine[0].teu, 3); assert.equal(s.byLine[1].weightMT, 0);
});

test('containerTypeOfIso: reefer / tank ISO codes never fall back to a Dry type', () => {
  const types = [{ isoCode: '', size: '20ft', type: 'Dry' }, { isoCode: '', size: '40ft', type: 'Open Top' }];
  assert.equal(L.containerTypeOfIso('22G1', types), types[0]);
  assert.equal(L.containerTypeOfIso('22R1', types), null);
  assert.equal(L.containerTypeOfIso('22T6', types), null);
  assert.equal(L.containerTypeOfIso('45U1', types), types[1]);
});
