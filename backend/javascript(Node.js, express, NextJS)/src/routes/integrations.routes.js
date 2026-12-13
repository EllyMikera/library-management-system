const express = require('express');
const controller = require('../controllers/integrations.controller');
const schema = require('../schemas/integrations.schema');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorize } = require('../middlewares/role.middleware');

// Defines integration API routes and connects them to controllers.
const router = express.Router();

function validate(parts) {
  return (req, res, next) => {
    req.validated = {};
    for (const [part, joiSchema] of Object.entries(parts)) {
      const { value, error } = joiSchema.validate(req[part], { abortEarly: false });
      if (error) {
        return res.status(400).json({
          code: 'BAD_REQUEST',
          message: error.details.map((detail) => detail.message).join('; ')
        });
      }
      req.validated[part] = value;
    }
    return next();
  };
}

function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const entry = hits.get(req.ip);
    if (!entry || now > entry.resetAt) {
      hits.set(req.ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ code: 'TOO_MANY_REQUESTS', message: 'Rate limit exceeded' });
    }
    return next();
  };
}

router.get(
  '/external/students/verify',
  rateLimit({ windowMs: 60000, max: 20 }),
  validate({ query: schema.verifyStudentQuery }),
  controller.verifyStudentEnrollment
);

router.get(
  '/external/isbn/:isbn',
  authenticate,
  authorize('staff'),
  validate({ params: schema.isbnParams }),
  controller.lookupBookByIsbn
);

router.post(
  '/payments/mpesa/initiate',
  authenticate,
  validate({ body: schema.initiatePaymentBody }),
  controller.initiateMpesaPayment
);

router.post(
  '/payments/mpesa/callback/:callbackToken',
  validate({ params: schema.callbackParams, body: schema.callbackBody }),
  controller.receiveMpesaCallback
);

router.get(
  '/payments/mpesa/status/:checkoutRequestId',
  authenticate,
  validate({ params: schema.statusParams, query: schema.statusQuery }),
  controller.getMpesaPaymentStatus
);

module.exports = router;
