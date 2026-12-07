'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/modules/portCalls/portCall.logic');

const T = (iso) => new Date(`2026-12-01T${iso}:00Z`);
const at = (h) => new Date(Date.UTC(2026, 11, 1) + h * 3600000); // h hours after 2026-12-01 00:00 UTC

test('14 timestamps in the doc order', () => {
  assert.equal(L.EVENT_KEYS.length, 14);
  assert.equal(L.EVENT_KEYS[0], 'etdLastPort');
  assert.equal(L.EVENT_KEYS[13], 'cosp');
});

test('orderErrors: actual events must not go backwards; estimates are not ordered', () => {
  assert.deepEqual(L.orderErrors({ eosp: at(10), atb: at(20), opsCommenced: at(22), opsCompleted: at(40), atdLastLine: at(44) }), []);
  assert.deepEqual(L.orderErrors({ eosp: at(10), atb: at(5) }), ['ATB (all fast) must not be before ATA / EOSP']);
  assert.equal(L.orderErrors({ eosp: at(10), atb: at(20), opsCommenced: at(15) }).length, 1);
  // an ETB before the ETA is a plan, not an error
  assert.deepEqual(L.orderErrors({ etaNextPort: at(10), etb: at(2) }), []);
  assert.deepEqual(L.orderErrors({}), []);
});

test('stageOf', () => {
  assert.equal(L.stageOf({}), 'Not arrived');
  assert.equal(L.stageOf({ atdLastPort: at(1) }), 'At Sea');
  assert.equal(L.stageOf({ atdLastPort: at(1), eosp: at(5) }), 'At Anchorage');
  assert.equal(L.stageOf({ eosp: at(5), atb: at(9) }), 'Alongside');
  assert.equal(L.stageOf({ eosp: at(5), atb: at(9), atdLastLine: at(30) }), 'Departed');
  assert.equal(L.stageOf({ cosp: at(31) }), 'Departed');
});

test('waitingOf: EOSP to ATB; live ticker until ATB; none before EOSP; never negative', () => {
  assert.equal(L.waitingOf({}, at(5)), null);
  assert.deepEqual(L.waitingOf({ eosp: at(0), atb: at(36) }, at(99)), { hours: 36, ongoing: false });
  assert.deepEqual(L.waitingOf({ eosp: at(0) }, at(12.5)), { hours: 12.5, ongoing: true });
  assert.equal(L.waitingOf({ eosp: at(10) }, at(5)).hours, 0);
});

test('waitingCost: the doc example, 36 h at USD 15,000 / day, 2.5 MT / day idle at USD 650 / MT (integer cents)', () => {
  const c = L.waitingCost({ hours: 36, hireMinor: 1500000, idleMtDay: 2.5, priceMinorPerMt: 65000 });
  assert.equal(c.hireMinor, 2250000);   // 22,500.00
  assert.equal(c.fuelMinor, 243750);    // 2,437.50
  assert.equal(c.totalMinor, 2493750);  // 24,937.50
  assert.deepEqual(c.missing, []);
  assert.ok(Number.isSafeInteger(c.totalMinor));
});

test('waitingCost: a missing input is named; no hire = no total', () => {
  const noPrice = L.waitingCost({ hours: 24, hireMinor: 1500000, idleMtDay: 2.5, priceMinorPerMt: null });
  assert.equal(noPrice.hireMinor, 1500000);
  assert.equal(noPrice.fuelMinor, null);
  assert.equal(noPrice.totalMinor, 1500000);
  assert.deepEqual(noPrice.missing, ['bunker price']);
  const noHire = L.waitingCost({ hours: 24, hireMinor: null, idleMtDay: 2.5, priceMinorPerMt: 65000 });
  assert.equal(noHire.totalMinor, null);
  assert.deepEqual(noHire.missing, ['daily hire']);
  assert.equal(L.waitingCost({ hours: 0, hireMinor: 1500000, idleMtDay: 2, priceMinorPerMt: 1 }).totalMinor, 0);
});

test('waitingAlert: red when waiting more than 12 h, amber when ETB is more than 12 h after the ETA', () => {
  const w = (hours, ongoing = true) => ({ hours, ongoing });
  assert.equal(L.waitingAlert({ waiting: w(11.9), events: {} }), null);
  assert.deepEqual(L.waitingAlert({ waiting: w(36), events: {} }), { level: 'red', kind: 'waiting', hours: 36, limitHours: 12 });
  assert.equal(L.waitingAlert({ waiting: w(36, false), events: {} }), null); // already berthed: no live alert
  const a = L.waitingAlert({ waiting: null, events: { etaNextPort: at(0), etb: at(48) } });
  assert.equal(a.level, 'amber');
  assert.equal(a.hours, 48);
  assert.equal(L.waitingAlert({ waiting: null, events: { etaNextPort: at(0), etb: at(6) } }), null);
});

test('berthStats: gross, net, BMPH', () => {
  const b = L.berthStats({
    events: { atb: at(0), opsCommenced: at(2), opsCompleted: at(22), atdLastLine: at(25) },
    moves: { discharge: 200, load: 250, shift: 50 }, deductibleDelayHours: 2,
  });
  assert.equal(b.grossBerthHours, 25);
  assert.equal(b.netOperatingHours, 18);
  assert.equal(b.moves.total, 500);
  assert.equal(b.bmph, 20);
  assert.equal(b.terminalDelayHours, null); // no SLA given
});

test('berthStats: the doc terminal example, 500 moves at an SLA of 25 / h vs 15 / h achieved = 13.33 h late', () => {
  const b = L.berthStats({
    events: { atb: at(0), atdLastLine: at(100 / 3) }, // 33.33 h
    moves: { load: 500 }, slaMph: 25, hireMinor: 1500000, portMtDay: 2.5, priceMinorPerMt: 65000,
  });
  assert.equal(b.bmph, 15);
  assert.equal(b.terminalDelayHours, 13.33);
  // 13.333.. / 24 x (1,500,000 + 2.5 x 65,000) = 0.5555 x 1,662,500
  assert.equal(b.terminalDelayCostMinor, Math.round((40 / 3 / 24) * 1662500));
});

test('berthStats: terminal faster than the SLA = no delay; no moves / no ATD = nothing computed', () => {
  assert.equal(L.berthStats({ events: { atb: at(0), atdLastLine: at(10) }, moves: { load: 500 }, slaMph: 25, hireMinor: 1 }).terminalDelayHours, 0);
  const none = L.berthStats({ events: { atb: at(0) }, moves: {} });
  assert.equal(none.grossBerthHours, null);
  assert.equal(none.bmph, null);
  assert.equal(none.netOperatingHours, null);
});

test('offHireOf: hours and the amount deducted from the hire statement', () => {
  const o = L.offHireOf({ events: [{ from: at(0), to: at(12) }, { from: at(30), to: at(36), reason: 'generator' }], hireMinor: 1500000, idleMtDay: 2.5, priceMinorPerMt: 65000 });
  assert.equal(o.hours, 18);
  assert.equal(o.deductionHireMinor, 1125000);          // 18 / 24 x 15,000.00
  assert.equal(o.deductionFuelMinor, Math.round(0.75 * 2.5 * 65000));
  assert.equal(o.deductionMinor, o.deductionHireMinor + o.deductionFuelMinor);
  assert.equal(L.offHireOf({ events: [] , hireMinor: 100}).deductionMinor, 0);
  assert.equal(L.offHireOf({ events: [{ from: at(0), to: at(1) }], hireMinor: null }).deductionMinor, null);
});

test('computeCall puts it together; profileOf reads the vessel master data', () => {
  const profile = L.profileOf({ defaultDailyHireRateMinor: 1500000, consumptionPortIdleMtDay: 2.5, consumptionPortWorkingMtDay: 4, bunkerPriceMinorPerMt: 65000 });
  assert.deepEqual(profile, { hireMinor: 1500000, idleMtDay: 2.5, portMtDay: 4, seaMtDay: null, priceMinorPerMt: 65000 });
  const out = L.computeCall({ events: { eosp: at(0) } }, profile, at(36));
  assert.equal(out.stage, 'At Anchorage');
  assert.equal(out.waiting.cost.totalMinor, 2493750);
  assert.equal(out.alert.level, 'red');
  assert.equal(L.computeCall({}, profile, at(1)).waiting, null);
  assert.equal(L.profileOf({}).hireMinor, null);
});

test('cleanPatch: dates, numbers, unknown keys dropped, garbage rejected', () => {
  const p = L.cleanPatch({ events: { eosp: '2026-12-01T10:00:00Z', atb: '', bogus: 'x' }, moves: { load: '12', shift: 3.4 }, terminalSlaMph: '25', remarks: ' hi ', other: 1 });
  assert.ok(p.events.eosp instanceof Date);
  assert.equal(p.events.atb, null);
  assert.ok(!('bogus' in p.events));
  assert.deepEqual(p.moves, { load: 12, shift: 3 });
  assert.equal(p.terminalSlaMph, 25);
  assert.equal(p.remarks, 'hi');
  assert.ok(!('other' in p));
  assert.throws(() => L.cleanPatch({ events: { eosp: 'not a date' } }), TypeError);
  assert.throws(() => L.cleanPatch({ moves: { load: -1 } }), TypeError);
  assert.throws(() => L.cleanPatch({ terminalSlaMph: 'abc' }), TypeError);
});

test('cleanSpan and priceToMinor', () => {
  assert.throws(() => L.cleanSpan({ from: at(5), to: at(5) }), TypeError);
  assert.throws(() => L.cleanSpan({ from: at(5) }), TypeError);
  assert.equal(L.cleanSpan({ from: at(1), to: at(2), reason: ' x ' }).reason, 'x');
  assert.equal(L.priceToMinor('650'), 65000);
  assert.equal(L.priceToMinor('650.55'), 65055);
  assert.equal(L.priceToMinor(''), null);
  assert.throws(() => L.priceToMinor('-1'), TypeError);
  assert.throws(() => L.priceToMinor('abc'), TypeError);
});

test('waitingOf: the wait stops at ATD last line / COSP when there is no ATB', () => {
  const L = require('../src/modules/portCalls/portCall.logic');
  const w = L.waitingOf({ eosp: new Date('2026-12-01T00:00:00Z'), atdLastLine: new Date('2026-12-02T00:00:00Z') }, new Date('2026-12-30T00:00:00Z'));
  assert.equal(w.hours, 24);
  assert.equal(w.ongoing, false);
});

test('cleanSpan: null / empty dates and absurd spans are refused', () => {
  const L = require('../src/modules/portCalls/portCall.logic');
  assert.throws(() => L.cleanSpan({ from: null, to: '2026-12-01T00:00:00Z' }), TypeError);
  assert.throws(() => L.cleanSpan({ from: '2024-01-01T00:00:00Z', to: '2026-12-01T00:00:00Z' }), TypeError);
  assert.ok(L.cleanSpan({ from: '2026-12-01T00:00:00Z', to: '2026-12-01T10:00:00Z' }).to);
});
