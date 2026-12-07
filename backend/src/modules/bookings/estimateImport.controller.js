'use strict';

const svc = require('./estimateImport.service');
const { scopeOf } = require('./partnerScope');
const { success, created, error } = require('../../utils/responseHelper');

const fail = (res, next, err) => (err && err.status ? error(res, err.message, err.status, err.errors || []) : next(err));

// POST /bookings/manual/import/preview  { matrix | rows, roundId }
const preview = async (req, res, next) => {
  try {
    const { matrix, rows, roundId, agentId } = req.body;
    return success(res, await svc.preview({ matrix, rows, roundId, agentId, scope: scopeOf(req.user) }), 'Preview generated');
  } catch (err) { fail(res, next, err); }
};

// POST /bookings/manual/import/save  { matrix | rows, roundId, partnerId? }
const save = async (req, res, next) => {
  try {
    const { matrix, rows, roundId, agentId, partnerId } = req.body;
    const result = await svc.save({ matrix, rows, roundId, agentId, partnerId, createdBy: req.user._id, scope: scopeOf(req.user) });
    return created(res, result, `Import complete - ${result.createdCount} estimates created, ${result.failed.length} rows skipped`);
  } catch (err) { fail(res, next, err); }
};

// GET /bookings/manual/import/template[?roundId=]  -> .xlsx in the example sheet's layout (read-only)
const template = async (req, res, next) => {
  try {
    const roundId = typeof req.query.roundId === 'string' && req.query.roundId ? req.query.roundId : null;
    if (roundId && !/^[0-9a-fA-F]{24}$/.test(roundId)) return error(res, 'Invalid roundId', 400);
    const { buffer, title } = await svc.template({ roundId });
    const name = `estimate-import-template${title ? `-${title.split(' ')[0]}` : ''}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return res.send(Buffer.from(buffer));
  } catch (err) { fail(res, next, err); }
};

module.exports = { preview, save, template };
