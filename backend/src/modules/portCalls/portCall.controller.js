'use strict';

const svc = require('./portCall.service');
const { success, created } = require('../../utils/responseHelper');

// Errors are AppError (statusCode + code) and go to errorHandler through next().
const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };

// GET /tracking/vessel/:vesselId?lifecycle=
const vessel = wrap(async (req, res) => success(res, await svc.vesselTracking(req.params.vesselId, req.query), 'Tracking retrieved'));

// PUT /tracking/voyage/:voyageId/calls/:callIndex
const save = wrap(async (req, res) => {
  await svc.saveCall(req.params.voyageId, req.params.callIndex, req.body || {}, req.user._id);
  return success(res, null, 'Port call saved');
});

const span = (kind) => ({
  add: wrap(async (req, res) => {
    await svc.addSpan(kind, req.params.voyageId, req.params.callIndex, req.body || {}, req.user._id);
    return created(res, null, 'Event added');
  }),
  remove: wrap(async (req, res) => {
    await svc.removeSpan(kind, req.params.voyageId, req.params.callIndex, req.params.spanId, req.user._id);
    return success(res, null, 'Event removed');
  }),
});
const offHire = span('offHire');
const delays = span('delays');

// PUT /tracking/vessel/:vesselId/bunker-price
const bunkerPrice = wrap(async (req, res) => success(res, await svc.setBunkerPrice(req.params.vesselId, req.body || {}, req.user._id), 'Bunker price saved'));

module.exports = { vessel, save, offHire, delays, bunkerPrice };
