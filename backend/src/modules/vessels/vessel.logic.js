'use strict';

// Pure vessel helpers (unit-tested): required-field rules, redelivery alert, hire-rate conversion.
const { toMinor, fromMinor } = require('../../utils/money');

const CHARTER_TYPES = ['Time Charter', 'Voyage Charter'];
const ALERT_DAYS = 30;
const DAY_MS = 86400000;

const blank = (v) => v === null || v === undefined || v === '';

/** Fields the master data requires on every vessel (11.2). Returns the missing ones. */
const missingRequired = (v) => {
  const missing = [];
  if (blank(v.vesselName)) missing.push('vesselName');
  if (blank(v.imoNumber)) missing.push('imoNumber');
  if (blank(v.callSign)) missing.push('callSign');
  if (blank(v.capacity)) missing.push('capacity');
  if (blank(v.ownershipType)) missing.push('ownershipType');
  if (blank(v.defaultDailyHireRateMinor)) missing.push('defaultDailyHireRate');
  // 2026-12-03 (owner D2): the delivery date (= charterStartDate) is optional; the redelivery date stays required
  if (CHARTER_TYPES.includes(v.ownershipType) && blank(v.charterEndDate)) missing.push('charterEndDate');
  return missing;
};

/**
 * Red management alert: a chartered vessel whose redelivery date is within 30 days (or already past).
 * Computed on read - no job. `daysLeft` is negative once overdue.
 */
const redeliveryAlert = (v, now = new Date()) => {
  if (!CHARTER_TYPES.includes(v.ownershipType) || !v.charterEndDate) return null;
  const daysLeft = Math.ceil((new Date(v.charterEndDate).getTime() - now.getTime()) / DAY_MS);
  if (daysLeft > ALERT_DAYS) return null;
  return { level: 'red', daysLeft, message: daysLeft < 0 ? `Redelivery date passed ${-daysLeft} day(s) ago` : `Redelivery in ${daysLeft} day(s)` };
};

/** Decimal USD (string|number) -> integer minor units; null/'' -> null. Throws TypeError on garbage. */
const hireRateToMinor = (amount) => (blank(amount) ? null : toMinor(amount, 'USD'));
const hireRateFromMinor = (minor) => (blank(minor) ? null : fromMinor(minor, 'USD'));

/** Charter dates, when both present, must be ordered. Returns an error message or null. */
const charterDateError = (start, end) => {
  if (start && end && new Date(start) >= new Date(end)) return 'Redelivery date must be after delivery date';
  return null;
};

const text = (v, max) => (blank(v) ? null : String(v).trim().slice(0, max) || null);

/** Owner contacts from the API -> stored shape; a contact needs a name. Throws TypeError with `label` in the message. */
const cleanContacts = (list, label) => {
  if (!Array.isArray(list)) return [];
  return list.map((c, j) => {
    if (blank(c?.name) || !String(c.name).trim()) throw new TypeError(`${label}: contact ${j + 1} needs a name`);
    return { ...(c._id ? { _id: c._id } : {}), name: String(c.name).trim().slice(0, 100), title: text(c.title, 100), phone: text(c.phone, 40), email: text(c.email, 200) };
  });
};

/**
 * Charter-party history (owner 2026-10-27; contract fields + optional delivery 2026-12-03). API entries carry decimal
 * USD amounts; storage is integer minor units.
 * [{charterPartyDate, deliveryDate?, deliveryPrice, redeliveryDate, ownerName, dailyHireRate, ownerContacts[],
 *   ownershipDescription}] -> storable entries. The C/P PDF fields are server-owned (upload routes) and never read here.
 * Throws TypeError('...') with a user message on bad data.
 */
const prepareCharterHistory = (entries) => {
  if (!Array.isArray(entries)) return [];
  return entries.map((e, i) => {
    const n = i + 1;
    const label = `Charter entry ${n}`;
    if (blank(e.redeliveryDate)) throw new TypeError(`${label}: redelivery date is required`);
    const err = charterDateError(e.deliveryDate, e.redeliveryDate); // only when both dates exist
    if (err) throw new TypeError(`${label}: ${err}`);
    let deliveryPriceMinor = null;
    try { deliveryPriceMinor = hireRateToMinor(e.deliveryPrice); } catch (_) {
      throw new TypeError(`${label}: price must be a valid amount`);
    }
    if ((deliveryPriceMinor ?? 0) < 0) throw new TypeError(`${label}: price cannot be negative`);
    let dailyHireRateMinor = null;
    try { dailyHireRateMinor = hireRateToMinor(e.dailyHireRate); } catch (_) {
      throw new TypeError(`${label}: daily hire rate must be a valid amount`);
    }
    if ((dailyHireRateMinor ?? 0) < 0) throw new TypeError(`${label}: daily hire rate cannot be negative`);
    return {
      ...(e._id ? { _id: e._id } : {}),
      charterPartyDate: blank(e.charterPartyDate) ? null : e.charterPartyDate,
      deliveryDate: blank(e.deliveryDate) ? null : e.deliveryDate, deliveryPriceMinor,
      redeliveryDate: e.redeliveryDate,
      ownerName: text(e.ownerName, 200),
      dailyHireRateMinor,
      ownerContacts: cleanContacts(e.ownerContacts, label),
      ownershipDescription: text(e.ownershipDescription, 500),
    };
  });
};

/** The newest entry (last appended) drives the vessel's current delivery/redelivery dates and contract. */
const latestCharter = (history) => (Array.isArray(history) && history.length ? history[history.length - 1] : null);

/**
 * Vessel fields the newest C/P entry sets (owner D1, 2026-12-03): owner, hire rate, contacts, description.
 * A field the entry leaves empty is not returned, so the vessel keeps its current value (entries saved before
 * 2026-12-03 have none of them).
 */
const contractFromEntry = (e) => {
  const out = {};
  if (!e) return out;
  if (!blank(e.ownerName)) out.ownerName = e.ownerName;
  if (!blank(e.dailyHireRateMinor)) out.defaultDailyHireRateMinor = e.dailyHireRateMinor;
  if (Array.isArray(e.ownerContacts) && e.ownerContacts.length) out.ownerContacts = e.ownerContacts;
  if (!blank(e.ownershipDescription)) out.ownershipDescription = e.ownershipDescription;
  return out;
};

/** Stored history entry -> API entry (decimal amounts, has-file flag). */
const presentCharterEntry = (e) => ({
  ...e,
  deliveryPrice: hireRateFromMinor(e.deliveryPriceMinor),
  dailyHireRate: hireRateFromMinor(e.dailyHireRateMinor),
  hasContractFile: !!e.contractFileUrl,
});

/** Decorates a vessel (lean doc) for API responses. */
const present = (v, now = new Date()) => {
  if (!v) return v;
  return {
    ...v,
    defaultDailyHireRate: hireRateFromMinor(v.defaultDailyHireRateMinor),
    charterHistory: (v.charterHistory || []).map(presentCharterEntry),
    redeliveryAlert: redeliveryAlert(v, now),
    incompleteFields: missingRequired(v),
  };
};

module.exports = { CHARTER_TYPES, ALERT_DAYS, missingRequired, redeliveryAlert, hireRateToMinor, hireRateFromMinor, charterDateError, cleanContacts, prepareCharterHistory, latestCharter, contractFromEntry, presentCharterEntry, present };
