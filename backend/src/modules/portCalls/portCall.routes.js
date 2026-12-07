'use strict';

// /api/v1/tracking — port call tracking (docs/tracking/tracking.md, 2026-12-07). Perm module `tracking`.
// Replaces the old append-only tracking entries API (removed 2026-12-07). Every write needs tracking:update (adding or removing an
// off-hire / delay event is an edit of the port call record); the bunker price is a tracking input, so it needs the same.
const express = require('express');
const router  = express.Router();
const ctrl    = require('./portCall.controller');
const auth    = require('../../middleware/auth');
const rbac    = require('../../middleware/rbac');
const audit   = require('../../middleware/auditLogger');

router.use(auth);
router.get   ('/vessel/:vesselId',                    rbac('tracking'), ctrl.vessel);
router.put   ('/vessel/:vesselId/bunker-price',       rbac('tracking', 'update'), audit('tracking'), ctrl.bunkerPrice);
router.put   ('/voyage/:voyageId/calls/:callIndex',   rbac('tracking', 'update'), audit('tracking'), ctrl.save);
router.post  ('/voyage/:voyageId/calls/:callIndex/off-hire',           rbac('tracking', 'update'), audit('tracking'), ctrl.offHire.add);
router.delete('/voyage/:voyageId/calls/:callIndex/off-hire/:spanId',   rbac('tracking', 'update'), audit('tracking'), ctrl.offHire.remove);
router.post  ('/voyage/:voyageId/calls/:callIndex/delays',             rbac('tracking', 'update'), audit('tracking'), ctrl.delays.add);
router.delete('/voyage/:voyageId/calls/:callIndex/delays/:spanId',     rbac('tracking', 'update'), audit('tracking'), ctrl.delays.remove);

module.exports = router;
