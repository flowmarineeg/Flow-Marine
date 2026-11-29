'use strict';

// The database side of lifecycle.logic.js: turns ?lifecycle=current|history into a Mongo condition for one collection.
// Used by the list endpoints and the Excel export, so a file matches the screen.

const mongoose = require('mongoose');
const logic = require('./lifecycle.logic');

const currentRoundIds = () => mongoose.model('Round').find(logic.roundLifecycleQuery('current')).distinct('_id');

const currentVoyageIds = async () => mongoose.model('Voyage')
  .find(logic.voyageLifecycleQuery('current', await currentRoundIds())).distinct('_id');

/** kind = 'rounds' | 'voyages' | 'bookings' (both layers). Returns null without a lifecycle; a bad value is a 400. */
const lifecycleCondition = async (kind, raw) => {
  const side = logic.parseLifecycle(raw);
  if (!side) return null;
  if (kind === 'rounds') return logic.roundLifecycleQuery(side);
  if (kind === 'voyages') return logic.voyageLifecycleQuery(side, await currentRoundIds());
  return logic.bookingLifecycleQuery(side, await currentVoyageIds());
};

module.exports = { lifecycleCondition };
