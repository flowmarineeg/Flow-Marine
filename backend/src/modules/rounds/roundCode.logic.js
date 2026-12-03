'use strict';

// Round code from the vessel (owner 2026-12-03, sprint round-auto-number): <PREFIX>R<NNNN>, e.g. SENATOR -> SENR0001.
// PREFIX = the first 3 letters / digits of the vessel name, upper-case, spaces and punctuation skipped.
// NNNN = a running number per prefix (one counter per prefix, so a code is never used twice), 4 digits, more after 9999.
// Pure helpers (unit-tested); the counter itself is utils/autoNumber.nextRoundCode.

const FALLBACK_PREFIX = 'VSL'; // a vessel name without any A-Z / 0-9 character

const roundPrefix = (vesselName) => {
  const chars = String(vesselName ?? '').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return chars.slice(0, 3) || FALLBACK_PREFIX;
};

const formatRoundCode = (prefix, seq) => {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new TypeError('Round sequence must be a positive integer');
  return `${prefix}R${String(seq).padStart(4, '0')}`;
};

/** Counter id in the `counters` collection for one prefix. */
const roundCounterKey = (prefix) => `round:${prefix}`;

module.exports = { FALLBACK_PREFIX, roundPrefix, formatRoundCode, roundCounterKey };
