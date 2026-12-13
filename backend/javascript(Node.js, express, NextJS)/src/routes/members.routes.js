const express = require('express');
const membersController = require('../controllers/members.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorize } = require('../middlewares/role.middleware');
const validate = require('../middlewares/validate.middleware');
const { registerMemberBody, updateMemberBody } = require('../schemas/members.schema');

// Defines members API routes and connects them to controllers. Mounted by app.js at /v1/members.
const router = express.Router();

// Staff only.
router.get('/', authenticate, authorize('staff'), membersController.list);

// Public registration, as in the main spec.
router.post('/', validate(registerMemberBody), membersController.register);

// The student themselves or staff (checked in the service).
router.get('/:member_id', authenticate, membersController.getOne);
router.patch('/:member_id', authenticate, validate(updateMemberBody), membersController.update);

// Staff only.
router.post('/:member_id/deactivate', authenticate, authorize('staff'), membersController.deactivate);

module.exports = router;
