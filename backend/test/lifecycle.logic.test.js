'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/utils/lifecycle.logic');
const V = require('../src/modules/voyages/vesselOverview.logic');
const S = require('../src/modules/bookings/bookingSummary.logic');
const { ROUND_STATUS, VOYAGE_STATUS, BOOKING_STATUS } = require('../src/config/constants');

const CLOSE = [undefined, null, 'Open', 'ReadyToClose', 'Closed'];

// Tiny evaluator for the operators these queries use, so the Mongo filters are tested against the pure predicates.
const matches = (doc, q) => Object.entries(q).every(([k, cond]) => {
  if (k === '$nor') return cond.every((c) => !matches(doc, c));
  if ('$in' in cond) return cond.$in.includes(doc[k]);
  if ('$ne' in cond) return doc[k] !== cond.$ne;
  throw new Error(`unsupported condition on ${k}`);
});

const allRounds = ROUND_STATUS.flatMap((status) => CLOSE.map((closeStatus, i) => ({ id: `${status}-${i}`, status, closeStatus })));

test('parseLifecycle: missing = no filter, two values pass, anything else is a 400', () => {
  for (const v of [undefined, null, '']) assert.equal(L.parseLifecycle(v), null);
  assert.equal(L.parseLifecycle('current'), 'current');
  assert.equal(L.parseLifecycle('history'), 'history');
  for (const v of ['all', 'Current', ' history', ['current'], ['current', 'history'], 1]) {
    assert.throws(() => L.parseLifecycle(v), (e) => e.statusCode === 400 && e.code === 'INVALID_LIFECYCLE', String(v));
  }
});

test('round rule: only Planned/Active rounds that are not financially Closed are current', () => {
  for (const r of allRounds) {
    const want = ['Planned', 'Active'].includes(r.status) && r.closeStatus !== 'Closed';
    assert.equal(L.isCurrentRound(r), want, r.id);
  }
  assert.equal(L.isCurrentRound({ status: 'Active', closeStatus: 'Closed' }), false);
  assert.equal(L.isCurrentRound({ status: 'Active', closeStatus: 'ReadyToClose' }), true);
  assert.equal(L.isCurrentRound(null), false);
});

test('round queries: each round is on exactly one side and agrees with the predicate', () => {
  for (const r of allRounds) {
    const cur = matches(r, L.roundLifecycleQuery('current'));
    const his = matches(r, L.roundLifecycleQuery('history'));
    assert.equal(cur, L.isCurrentRound(r), r.id);
    assert.equal(his, !cur, r.id);
  }
});

test('voyage rule and queries: every voyage status x round combination is on exactly one side', () => {
  const currentIds = allRounds.filter(L.isCurrentRound).map((r) => r.id);
  let current = 0;
  for (const status of VOYAGE_STATUS) {
    for (const round of allRounds) {
      const doc = { status, roundId: round.id };
      const want = !['Completed', 'Cancelled'].includes(status) && L.isCurrentRound(round);
      assert.equal(L.isCurrentVoyage(doc, round), want, `${status} / ${round.id}`);
      assert.equal(matches(doc, L.voyageLifecycleQuery('current', currentIds)), want, `${status} / ${round.id}`);
      assert.equal(matches(doc, L.voyageLifecycleQuery('history', currentIds)), !want, `${status} / ${round.id}`);
      if (want) current += 1;
    }
  }
  assert.ok(current > 0);
  assert.equal(L.isCurrentVoyage({ status: 'Scheduled' }, null), false); // no round -> history
});

test('current queries are fresh objects (a caller cannot change the rule)', () => {
  L.roundLifecycleQuery('current').status.$in.push('Completed');
  assert.deepEqual(L.roundLifecycleQuery('current').status.$in, ['Planned', 'Active']);
});

test('historyCounts: a live-status voyage of a closed round counts as a voyage only', () => {
  assert.deepEqual(V.historyCounts([{ status: 'Completed' }, { status: 'Cancelled' }, { status: 'Scheduled' }]), { voyages: 3, completed: 1, cancelled: 1 });
  assert.deepEqual(V.historyCounts([]), { voyages: 0, completed: 0, cancelled: 0 });
});

test('orderHistoryRounds: newest start first, no date last', () => {
  const out = V.orderHistoryRounds([
    { _id: 'a', startDate: '2026-01-01', roundNumber: 'R1' }, { _id: 'b', startDate: null, roundNumber: 'R9' }, { _id: 'c', startDate: '2026-05-01', roundNumber: 'R2' },
  ]);
  assert.deepEqual(out.map((r) => r._id), ['c', 'a', 'b']);
});

test('historyBlock: closeStatus is carried, a Cancelled voyage has null numbers and adds nothing to the totals', () => {
  const rows = new Map([['1', { loadedTEU: 40, onboardTEU: 40, remainingTEU: 60, utilisationPct: 40 }]]);
  const b = V.historyBlock({ _id: 'r', roundNumber: 'R1', status: 'Active', closeStatus: 'Closed' },
    [{ _id: '1', status: 'Completed', sequence: 1 }, { _id: '2', status: 'Cancelled', sequence: 2 }], rows);
  assert.equal(b.round.closeStatus, 'Closed');
  assert.equal(b.voyages[0].loadedTEU, 40);
  assert.equal(b.voyages[1].loadedTEU, null);
  assert.equal(b.voyages[1].utilisationPct, null);
  assert.deepEqual(b.totals, { bookedTEU: 40, peakUtilisationPct: 40, overbooked: false });
  assert.equal(V.historyBlock({ _id: 'r', status: 'Completed' }, [], new Map()).round.closeStatus, 'Open');
});

test('booking rule and queries: every booking status x voyage status x round combination is on exactly one side', () => {
  let n = 0;
  for (const bStatus of BOOKING_STATUS) {
    for (const vStatus of VOYAGE_STATUS) {
      for (const round of allRounds) {
        const voyage = { id: 'v1', status: vStatus, roundId: round.id };
        const booking = { status: bStatus, voyageId: 'v1' };
        const want = bStatus !== 'Cancelled' && !['Completed', 'Cancelled'].includes(vStatus) && L.isCurrentRound(round);
        const currentIds = L.isCurrentVoyage(voyage, round) ? ['v1'] : [];
        assert.equal(L.isCurrentBooking(booking, voyage, round), want, `${bStatus} / ${vStatus} / ${round.id}`);
        assert.equal(matches(booking, L.bookingLifecycleQuery('current', currentIds)), want);
        assert.equal(matches(booking, L.bookingLifecycleQuery('history', currentIds)), !want);
        if (want) n += 1;
      }
    }
  }
  assert.ok(n > 0);
});

test('rollupRounds: on the history side the voyage count is the voyages that have rows (Cancelled ones too)', () => {
  const rounds = [{ _id: 'r', vesselId: 'x', roundNumber: 'R1', status: 'Cancelled' }];
  const voyages = [{ _id: 'a', roundId: 'r', status: 'Cancelled' }, { _id: 'b', roundId: 'r', status: 'Completed' }];
  const totals = new Map([['a', { bookings: 2, totalFreight: 10, totalTEU: 2 }]]);
  const [h] = S.rollupRounds({ rounds, voyages, totals, zeroRows: false, countOnlyWithRows: true });
  assert.equal(h.voyages, 1);
  assert.equal(h.bookings, 2);
  const [d] = S.rollupRounds({ rounds, voyages, totals, zeroRows: false });
  assert.equal(d.voyages, 1); // unchanged default: non-Cancelled voyages
  assert.deepEqual(S.rollupRounds({ rounds, voyages, totals: new Map(), zeroRows: false, countOnlyWithRows: true }), []);
});
