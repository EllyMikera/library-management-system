const express = require('express');
const controller = require('../controllers/loans.controller');
const schemas = require('../schemas/loans.schema');
const ApiError = require('../utils/ApiError');
const { authenticate } = require('../middlewares/auth.middleware');

const router = express.Router();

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
        field: item.path.join('.'),
        message: item.message,
      }))
    ));
  }

  res.locals[source] = result.value;
  next();
};

const requireMemberOrStaff = (req, res, next) => {
  if (!res.locals.isStaff && !res.locals.memberId) {
    return next(new ApiError(
      403,
      'Your token must identify a library member'
    ));
  }
  next();
};

router.use(authenticate);

router.get(
  '/',
  requireMemberOrStaff,
  validate(schemas.listQuery, 'query'),
  controller.listLoans
);

router.post(
  '/',
  validate(schemas.createLoan, 'body'),
  controller.createLoan
);

router.get(
  '/:loanId',
  validate(schemas.loanIdParam, 'params'),
  controller.getLoan
);

router.post(
  '/:loanId/return',
  validate(schemas.loanIdParam, 'params'),
  controller.returnLoan
);

router.post(
  '/:loanId/renew',
  validate(schemas.loanIdParam, 'params'),
  controller.renewLoan
);

module.exports = router;
