'use strict';

// The one rule that splits live work (Operations) from History (sprint operations-history-split-2026-11-25). No DB.
// Every record is on exactly one side. `lifecycle` is optional on the endpoints: without it nothing is filtered.
//   Round   current = status Planned/Active AND not financially Closed; everything else is history.
//   Voyage  current = status Scheduled/Departed/In Transit/Arrived AND its round is current; else history.
//   Booking (both layers) current = not Cancelled AND its voyage is current; else history.
// The Mongo "history" filters are the $nor of the "current" ones, so the two sides cannot overlap or leave a gap.

const AppError = require('./AppError');

const LIFECYCLES = Object.freeze(['current', 'history']);
const OPEN_ROUND_STATUSES = Object.freeze(['Planned', 'Active']);
const OPEN_VOYAGE_STATUSES = Object.freeze(['Scheduled', 'Departed', 'In Transit', 'Arrived']);

/** '' / missing -> null (no filter). 'current' | 'history' pass. Anything else (arrays too) is a 400. */
const parseLifecycle = (raw) => {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!LIFECYCLES.includes(raw)) throw new AppError(400, `lifecycle must be one of: ${LIFECYCLES.join(', ')}`, 'INVALID_LIFECYCLE');
  return raw;
};

// A round without closeStatus (old documents) reads as Open. ReadyToClose alone does not move a round.
const isCurrentRound = (round) => !!round && OPEN_ROUND_STATUSES.includes(round.status) && round.closeStatus !== 'Closed';

const isCurrentVoyage = (voyage, round) => OPEN_VOYAGE_STATUSES.includes(voyage?.status) && isCurrentRound(round);

const currentRoundMatch = () => ({ status: { $in: [...OPEN_ROUND_STATUSES] }, closeStatus: { $ne: 'Closed' } });

/** Mongo condition on rounds. Put it in `$and` so a status filter can only narrow inside the side. */
const roundLifecycleQuery = (lifecycle) => (lifecycle === 'current' ? currentRoundMatch() : { $nor: [currentRoundMatch()] });

/** Mongo condition on voyages; `currentRoundIds` = the ids of the rounds matching roundLifecycleQuery('current'). */
const voyageLifecycleQuery = (lifecycle, currentRoundIds) => {
  const current = { status: { $in: [...OPEN_VOYAGE_STATUSES] }, roundId: { $in: currentRoundIds } };
  return lifecycle === 'current' ? current : { $nor: [current] };
};

const isCurrentBooking = (booking, voyage, round) => booking?.status !== 'Cancelled' && isCurrentVoyage(voyage, round);

/** Mongo condition on either booking collection; `currentVoyageIds` = ids of the current voyages (ObjectIds for aggregate). */
const bookingLifecycleQuery = (lifecycle, currentVoyageIds) => {
  const current = { status: { $ne: 'Cancelled' }, voyageId: { $in: currentVoyageIds } };
  return lifecycle === 'current' ? current : { $nor: [current] };
};

module.exports = {
  isCurrentBooking, bookingLifecycleQuery,
  LIFECYCLES, OPEN_ROUND_STATUSES, OPEN_VOYAGE_STATUSES,
  parseLifecycle, isCurrentRound, isCurrentVoyage, roundLifecycleQuery, voyageLifecycleQuery,
};
