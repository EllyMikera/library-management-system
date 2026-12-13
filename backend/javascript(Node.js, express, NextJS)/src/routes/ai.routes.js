
const express = require('express');

const aiController = require('../controllers/ai.controller');
const aiSchema = require('../schemas/ai.schema');
const validate = require('../middlewares/validate.middleware');
const ApiError = require('../utils/ApiError');
const { authenticate } = require('../middlewares/auth.middleware');
const { authorize } = require('../middlewares/role.middleware');

const router = express.Router();
router.use(authenticate);

// Validates query parameters and route parameters.
// The shared validation middleware currently handles request bodies only.
function validateRequest(schema, property) {
  return (request, response, next) => {
    const { error, value } = schema.validate(request[property], {
      abortEarly: false,
      stripUnknown: true,
    });

    if (error) {
      const errors = error.details.map((detail) => ({
        field: detail.path.join('.') || property,
        message: detail.message.replace(/^"[^"]+" /, ''),
      }));

      return next(new ApiError(422, 'Validation failed', errors));
    }

    // Express 5 exposes request.query as a getter, so validated query and
    // params values are kept on res.locals instead of being assigned back.
    if (property === 'query') {
      response.locals.query = value;
    } else {
      response.locals.params = value;
    }
    return next();
  };
}

// 1. GET /ai/recommendations/:member_id
router.get(
  '/recommendations/:member_id',
  validateRequest(aiSchema.recommendationsParams, 'params'),
  validateRequest(aiSchema.recommendationsQuery, 'query'),
  aiController.getRecommendations
);

// 2. GET /ai/search
router.get(
  '/search',
  validateRequest(aiSchema.searchQuery, 'query'),
  aiController.searchBooks
);
 
// 3. GET /ai/forecast/demand
router.get(
  '/forecast/demand',
  authorize('staff'),
  validateRequest(aiSchema.forecastQuery, 'query'),
  aiController.forecastDemand
);

// 4. POST /ai/categorize
router.post(
  '/categorize',
  authorize('staff'),
  validate(aiSchema.categorizeRequest),
  aiController.categorizeBook
);

// 5. POST /ai/chat
router.post(
  '/chat',
  validate(aiSchema.chatRequest),
  aiController.chatWithLibrary
);

module.exports = router;
