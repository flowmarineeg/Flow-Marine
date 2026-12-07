'use strict';

const voyageService = require('./voyage.service');
const voyageSummary = require('./voyageSummary.service');
const vesselOverviewService = require('./vesselOverview.service');
const rbac = require('../../middleware/rbac');
const { success, created, error, paginate } = require('../../utils/responseHelper');

// GET /voyages
const list = async (req, res, next) => {
  try {
    const { page = 1, limit = 20, roundId = '', serviceId = '', status = '', polId = '', podId = '', lifecycle = '' } = req.query;
    const { data, total } = await voyageService.list({ page, limit, roundId, serviceId, status, polId, podId, lifecycle });
    return success(res, data, 'Voyages retrieved', 200, paginate(total, page, limit));
  } catch (err) { next(err); }
};

// GET /voyages/:id  (Voyage Details: also the vessel, round dates and named port calls)
const getById = async (req, res, next) => {
  try {
    return success(res, await voyageService.getDetail(req.params.id));
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// GET /voyages/:id/summary  — cards for the Voyage Details page (revenue only with invoices:read or reports:read)
const summary = async (req, res, next) => {
  try {
    const canSeeRevenue = (await rbac.hasPermission(req, 'invoices', 'read')) || (await rbac.hasPermission(req, 'reports', 'read'));
    return success(res, await voyageSummary.getSummary(req.params.id, { canSeeRevenue }), 'Voyage summary retrieved');
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// The vessel hub is open to rounds / voyages / tracking readers: booking counts are shown only to those who can read bookings.
const stripBookingCounts = (v) => {
  if (Array.isArray(v)) return v.map(stripBookingCounts);
  if (v && typeof v === 'object' && !(v instanceof Date) && typeof v.toObject !== 'function') {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'estimatedBookings' && k !== 'finalBookings') o[k] = stripBookingCounts(x);
    return o;
  }
  return v;
};
const withBookingScope = async (req, data) => ((await rbac.hasPermission(req, 'bookings', 'read')) ? data : stripBookingCounts(data));

// GET /voyages/vessel-overview?lifecycle=  — level 1: vessels with open voyages (default) or with history voyages
const vesselOverview = async (req, res, next) => {
  try {
    const { data, total, page, limit, summary } = await vesselOverviewService.vesselList(req.query);
    return success(res, await withBookingScope(req, JSON.parse(JSON.stringify(data))), 'Vessels retrieved', 200, { ...paginate(total, page, limit), summary: await withBookingScope(req, summary) });
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// GET /voyages/vessel-overview/:vesselId?lifecycle=  — level 2: that vessel's rounds and voyages (history: paged by round)
const vesselOverviewDetail = async (req, res, next) => {
  try {
    const { paging, ...data } = await vesselOverviewService.vesselDetail(req.params.vesselId, req.query);
    return success(res, await withBookingScope(req, JSON.parse(JSON.stringify(data))), 'Vessel voyages retrieved', 200, paging ? paginate(paging.total, paging.page, paging.limit) : null);
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// GET /voyages/round-ports/:roundId  — ports available for manual voyage creation
const getRoundRoutePorts = async (req, res, next) => {
  try {
    const ports = await voyageService.getRoundRoutePorts(req.params.roundId);
    return success(res, ports, 'Route ports retrieved');
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// POST /voyages  — manual voyage creation
const create = async (req, res, next) => {
  try {
    const { roundId, ...rest } = req.body;
    const voyage = await voyageService.createVoyage(roundId, rest, req.user._id);
    return created(res, voyage, 'Voyage created');
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// POST /voyages/:id/refresh-port-calls — rebuild port calls from the round's current legs
const refreshPortCalls = async (req, res, next) => {
  try {
    return success(res, await voyageService.refreshPortCalls(req.params.id, req.user._id), 'Port calls refreshed');
  } catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) }); next(err); }
};

// PUT /voyages/:id/port-calls  { portCallKeys: [legKey...], portCalls?: [{legKey, eta, etd}] }  (2026-12-03)
const setPortCalls = async (req, res, next) => {
  try {
    req.auditOldDoc = await voyageService.getById(req.params.id);
    return success(res, await voyageService.setPortCalls(req.params.id, req.body.portCallKeys, req.body.portCalls, req.user._id), 'Port calls saved');
  } catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) }); next(err); }
};

// PUT /voyages/:id
const update = async (req, res, next) => {
  try {
    req.auditOldDoc = await voyageService.getById(req.params.id);
    // An additive capability on top of the base rbac('voyages') gate already
    // applied at the route level, not a replacement for it — same pattern as
    // invoice.controller.js's invoices:override (Sprint 046).
    const canOverride = await rbac.hasPermission(req, 'voyages', 'override');
    return success(res, await voyageService.update(req.params.id, req.body, req.user._id, canOverride), 'Voyage updated');
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

// DELETE /voyages/:id
const remove = async (req, res, next) => {
  try {
    await voyageService.deleteVoyage(req.params.id);
    return success(res, null, 'Voyage deleted');
  } catch (err) { if (err.status) return error(res, err.message, err.status); next(err); }
};

module.exports = { list, vesselOverview, vesselOverviewDetail, getById, summary, getRoundRoutePorts, create, refreshPortCalls, setPortCalls, update, remove };
