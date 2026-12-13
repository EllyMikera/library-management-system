const express = require('express');
const controller = require('../controllers/integrations.controller');
const schema = require('../schemas/integrations.schema');
const ApiError = require('../utils/ApiError');
const validateBody = require('../middlewares/validate.middleware');

// JWT authentication middleware. Source: src/middlewares/auth.middleware.js. Task: B6 (Kelvin).
// ASSUMPTION: exports { authenticate } and sets req.user. The name came from your routes skeleton and was not verified.
const { authenticate } = require('../middlewares/auth.middleware');

// Role middleware. Source: src/middlewares/role.middleware.js. Task: B6 (Kelvin).
// ASSUMPTION: exports { authorize } taking role names as separate arguments, authorize('admin', 'librarian').
// The "authorize is not a function" crash in books.routes.js suggests this name may differ. Check it before running.
const { authorize } = require('../middlewares/role.middleware');

// Defines integration API routes and connects them to controllers.
const router = express.Router();

// LOCAL HELPER: the shared validateBody only handles request.body, but these routes also validate
// params, query and headers. It copies the shared middleware's format (422, "Validation failed",
// { field, message }). Delete it once the shared middleware accepts a source argument.
// Validated values are stored on req.validated[part].
function validateParts(parts) {
  return (req, _res, next) => {
    req.validated = req.validated || {};
    for (const [part, joiSchema] of Object.entries(parts)) {
      const { error, value } = joiSchema.validate(req[part], { abortEarly: false, stripUnknown: true });
      if (error) {
        const errors = error.details.map((detail) => ({
          field: detail.path.join('.') || part,
          message: detail.message.replace(/^"[^"]+" /, '')
        }));
        return next(new ApiError(422, 'Validation failed', errors));
      }
      req.validated[part] = value;
    }
    return next();
  };
}

// LOCAL HELPER: in-memory rate limiter, per process. Only the student verification route uses it.
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 10000) {
      for (const [ip, entry] of hits) {
        if (now > entry.resetAt) hits.delete(ip);
      }
    }
    const entry = hits.get(req.ip);
    if (!entry || now > entry.resetAt) {
      hits.set(req.ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return next(new ApiError(429, 'Rate limit exceeded'));
    }
    return next();
  };
}

// Public: used before a member has a token. Rate limited against registry enumeration.
router.get(
  '/external/students/verify',
  rateLimit({ windowMs: 60000, max: 20 }),
  validateParts({ query: schema.verifyStudentQuery }),
  controller.verifyStudentEnrollment
);

router.get(
  '/external/isbn/:isbn',
  authenticate,
  authorize('admin', 'librarian'),
  validateParts({ params: schema.isbnParams }),
  controller.lookupBookByIsbn
);

router.post(
  '/payments/mpesa/initiate',
  authenticate,
  validateParts({ headers: schema.initiateHeaders }),
  validateBody(schema.initiatePaymentBody),
  controller.initiateMpesaPayment
);

// Public by design (OpenAPI security: []). Protected by the secret token in the path.
router.post(
  '/payments/mpesa/callback/:callbackToken',
  validateParts({ params: schema.callbackParams }),
  validateBody(schema.callbackBody),
  controller.receiveMpesaCallback
);

router.get(
  '/payments/mpesa/status/:checkoutRequestId',
  authenticate,
  validateParts({ params: schema.statusParams, query: schema.statusQuery }),
  controller.getMpesaPaymentStatus
);

module.exports = router;
