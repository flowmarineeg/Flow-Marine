'use strict';

// Custom voyage port calls (sprint voyage-port-calls-2026-12-03): round legs only, each once, ends fixed.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/modules/voyages/voyageRun.logic');
const { matchRun } = require('../src/modules/bookings/voyageMatch.logic');

// round legs 1..5: SHA, SIN, COL, JED, SHA (a repeated port, as on a loop)
const legs = [['k1', 'SHA'], ['k2', 'SIN'], ['k3', 'COL'], ['k4', 'JED'], ['k5', 'SHA']]
  .map(([legKey, portId], i) => ({ legKey, sequence: i + 1, portId, portName: portId, portCode: portId }));
const keysOf = (calls) => calls.map((c) => c.legKey);
// the rules throw plain { status, message } objects (project convention): match the message
const refuses = (fn, rx) => assert.throws(fn, (e) => e.status === 400 && rx.test(e.message));

test('buildCustomPortCalls: skip, reorder and add round legs between fixed ends', () => {
  assert.deepEqual(keysOf(L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k4'])), ['k1', 'k4']);             // skip
  assert.deepEqual(keysOf(L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k3', 'k2', 'k4'])), ['k1', 'k3', 'k2', 'k4']); // reorder
  assert.deepEqual(keysOf(L.buildCustomPortCalls(legs, 'k1', 'k3', ['k1', 'k4', 'k3'])), ['k1', 'k4', 'k3']);  // a leg outside the range
  const c = L.buildCustomPortCalls(legs, 'k4', 'k1', ['k4', 'k2', 'k1']);
  assert.deepEqual(c[1], { legKey: 'k2', portId: 'SIN', portName: 'SIN', portCode: 'SIN', eta: null, etd: null });
});

test('buildCustomPortCalls: refused lists', () => {
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1']), /at least 2/);
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'kX', 'k4']), /not a leg of this round/);
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k2', 'k2', 'k4']), /only once/);
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k2', 'k1', 'k4']), /first port call must be the start/);
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k4', 'k2']), /last port call must be the end/);
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k5', 'k4']), /same port/); // SHA then SHA
  refuses(() => L.buildCustomPortCalls(legs, 'k1', 'k9', ['k1', 'k9']), /End leg/);
});

test('isCustomRun: false for the plain run, true otherwise', () => {
  assert.equal(L.isCustomRun(legs, 'k1', 'k4', ['k1', 'k2', 'k3', 'k4']), false);
  assert.equal(L.isCustomRun(legs, 'k4', 'k1', ['k4', 'k3', 'k2', 'k1']), false);
  assert.equal(L.isCustomRun(legs, 'k1', 'k4', ['k1', 'k3', 'k4']), true);
  assert.equal(L.isCustomRun(legs, 'k1', 'k4', ['k1', 'k3', 'k2', 'k4']), true);
});

test('bookingsOffCalls: a booking keeps its POL before its POD, else it is listed', () => {
  const calls = L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k3', 'k2', 'k4']); // SHA COL SIN JED
  const b = (ref, polId, podId, extra = {}) => ({ ref, polId, podId, ...extra });
  const off = L.bookingsOffCalls(calls, [
    b('ok-1', 'SHA', 'JED'),
    b('ok-2', 'COL', 'SIN'),
    b('order', 'SIN', 'COL'),                 // now in the wrong order
    b('gone', 'SHA', 'SIN', { podLegKey: 'k5' }), // pinned to a call that is not on the list
  ], matchRun);
  assert.deepEqual(off.map((x) => x.ref), ['order', 'gone']);
});

test('carryCallDates: kept calls keep their dates, new calls start empty', () => {
  const calls = L.buildCustomPortCalls(legs, 'k1', 'k4', ['k1', 'k3', 'k4']);
  const out = L.carryCallDates(calls, [{ legKey: 'k1', eta: 'a', etd: 'b' }, { legKey: 'k2', eta: 'x', etd: 'y' }]);
  assert.deepEqual(out.map((c) => [c.legKey, c.eta, c.etd]), [['k1', 'a', 'b'], ['k3', null, null], ['k4', null, null]]);
});
