'use strict';

// /api/v1/bunkers — master data: vessel bunker categories and items (sprint bunkers-masterdata-2026-12-03). Perm module `bunkers`.
const express = require('express');
const router  = express.Router();
const ctrl    = require('./bunker.controller');
const auth    = require('../../middleware/auth');
const rbac    = require('../../middleware/rbac');
const audit   = require('../../middleware/auditLogger');
const v       = require('./bunker.validation');

router.use(auth);
router.get   ('/categories',     rbac('bunkers'), v.validateList, ctrl.listCategories);
router.get   ('/categories/:id', rbac('bunkers'), ctrl.getCategory);
router.post  ('/categories',     rbac('bunkers'), audit('bunkers'), v.validateCategoryCreate, ctrl.createCategory);
router.put   ('/categories/:id', rbac('bunkers'), audit('bunkers'), v.validateCategoryUpdate, ctrl.updateCategory);
router.delete('/categories/:id', rbac('bunkers'), audit('bunkers'), ctrl.deleteCategory);

router.get   ('/types',     rbac('bunkers'), v.validateList, ctrl.listTypes);
router.get   ('/types/:id', rbac('bunkers'), ctrl.getType);
router.post  ('/types',     rbac('bunkers'), audit('bunkers'), v.validateTypeCreate, ctrl.createType);
router.put   ('/types/:id', rbac('bunkers'), audit('bunkers'), v.validateTypeUpdate, ctrl.updateType);
router.delete('/types/:id', rbac('bunkers'), audit('bunkers'), ctrl.deleteType);

module.exports = router;
