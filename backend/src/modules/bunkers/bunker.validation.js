'use strict';

const { body, query, validationResult } = require('express-validator');
const { badRequest } = require('../../utils/responseHelper');
const { BUNKER_UNITS, BUNKER_STATUS } = require('./bunker.logic');

const handle = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return badRequest(res, 'Validation failed', errors.array().map((e) => ({ field: e.path, message: e.msg })));
  next();
};

const name = (required) => (required ? body('name').exists() : body('name').optional())
  .isString().withMessage('Name must be text').bail().trim().notEmpty().withMessage('Name is required').isLength({ max: 80 }).withMessage('Name is at most 80 characters');
const status = body('status').optional().isIn(BUNKER_STATUS).withMessage(`Status must be one of: ${BUNKER_STATUS.join(', ')}`);
const sortOrder = body('sortOrder').optional({ nullable: true, checkFalsy: true }).isInt({ min: 0, max: 100000 }).withMessage('Order must be a whole number');
const unit = (required) => (required ? body('unit').exists().withMessage('Unit is required') : body('unit').optional())
  .isIn(BUNKER_UNITS).withMessage(`Unit must be one of: ${BUNKER_UNITS.join(', ')}`);
const categoryId = (required) => (required ? body('categoryId').exists().withMessage('Category is required') : body('categoryId').optional())
  .isMongoId().withMessage('Invalid category');
const listQuery = [
  query('status').optional({ checkFalsy: true }).isIn(BUNKER_STATUS).withMessage(`Status must be one of: ${BUNKER_STATUS.join(', ')}`),
  query('search').optional().isString(),
  query('categoryId').optional({ checkFalsy: true }).isMongoId().withMessage('Invalid category'),
];

module.exports = {
  validateList:           [...listQuery, handle],
  validateCategoryCreate: [name(true), status, sortOrder, handle],
  validateCategoryUpdate: [name(false), status, sortOrder, handle],
  validateTypeCreate:     [categoryId(true), name(true), unit(true), status, sortOrder, handle],
  validateTypeUpdate:     [categoryId(false), name(false), unit(false), status, sortOrder, handle],
};
