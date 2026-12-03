'use strict';

const svc = require('./bunker.service');
const { success, created, paginate } = require('../../utils/responseHelper');

// Errors are AppError (statusCode + code) and go to errorHandler through next().
const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };

// GET /bunkers/categories?search=&status=&withItems=1 — every category in list order (+ itemCount, + items when asked)
const listCategories = wrap(async (req, res) => {
  const { search = '', status = '', withItems = '' } = req.query;
  const data = await svc.listCategories({ search: String(search), status: String(status), withItems: ['1', 'true'].includes(String(withItems)) });
  return success(res, data, 'Bunker categories retrieved');
});
const getCategory    = wrap(async (req, res) => success(res, await svc.getCategory(req.params.id)));
const createCategory = wrap(async (req, res) => created(res, await svc.createCategory(req.body, req.user._id), 'Bunker category created'));
const updateCategory = wrap(async (req, res) => {
  req.auditOldDoc = await svc.getCategory(req.params.id);
  return success(res, await svc.updateCategory(req.params.id, req.body, req.user._id), 'Bunker category updated');
});
const deleteCategory = wrap(async (req, res) => { await svc.deleteCategory(req.params.id); return success(res, null, 'Bunker category deleted'); });

// GET /bunkers/types?categoryId=&search=&status=&page=&limit=
const listTypes = wrap(async (req, res) => {
  const { categoryId = '', search = '', status = '', page, limit } = req.query;
  const r = await svc.listTypes({ categoryId: String(categoryId), search: String(search), status: String(status), page, limit });
  return success(res, r.data, 'Bunker items retrieved', 200, paginate(r.total, r.page, r.limit));
});
const getType    = wrap(async (req, res) => success(res, await svc.getType(req.params.id)));
const createType = wrap(async (req, res) => created(res, await svc.createType(req.body, req.user._id), 'Bunker item created'));
const updateType = wrap(async (req, res) => {
  req.auditOldDoc = await svc.getType(req.params.id);
  return success(res, await svc.updateType(req.params.id, req.body, req.user._id), 'Bunker item updated');
});
const deleteType = wrap(async (req, res) => { await svc.deleteType(req.params.id); return success(res, null, 'Bunker item deleted'); });

module.exports = { listCategories, getCategory, createCategory, updateCategory, deleteCategory, listTypes, getType, createType, updateType, deleteType };
