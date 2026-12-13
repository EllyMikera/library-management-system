const express = require('express');
const controller = require('../controllers/fines.controller');
const schemas = require('../schemas/fines.schema');
const { authenticate } = require('../middlewares/auth.middleware');
const ApiError = require('../utils/ApiError');

const router = express.Router();

const attachUserContext = (req, res, next) => {
  const user = req.user || res.locals.authUser;

  const role = String(
    user.role || user.user_role || user.role_name || ''
  ).toLowerCase();

  const staffRoles = ['admin', 'librarian', 'staff', 'platform_admin'];

  res.locals.authUser = user;
  res.locals.isStaff = staffRoles.includes(role);

  const memberId = user.member_id || user.memberId;
  res.locals.memberId = memberId ? Number(memberId) : null;

  next();
};

const requireMemberOrStaff = (_req, res, next) => {
  if (!res.locals.isStaff && !res.locals.memberId) {
    return next(new ApiError(
      403,
      'Your token does not identify a library member'
    ));
  }

  next();
};

const validate = (schema, source) => (req, res, next) => {
  const result = schema.validate(req[source], {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
  });

  if (result.error) {
    return next(new ApiError(
      422,
      'Validation failed',
      result.error.details.map((item) => ({
        field: item.path.join('.') || source,
        message: item.message,
      }))
    ));
  }

  res.locals[source] = result.value;
  next();
};

router.use(authenticate, attachUserContext, requireMemberOrStaff);

router.get(
  '/',
  validate(schemas.listQuery, 'query'),
  controller.listFines
);

router.get(
  '/balance',
  controller.getFineBalance
);

router.get(
  '/:fineId',
  validate(schemas.fineIdParam, 'params'),
  controller.getFine
);

module.exports = router;
