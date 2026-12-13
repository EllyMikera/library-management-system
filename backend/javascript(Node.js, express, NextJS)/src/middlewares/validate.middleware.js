const ApiError = require('../utils/ApiError');

// Validates request input against a Joi schema before controllers execute.
module.exports = (schema, statusCode = 422) => (request, _response, next) => {
  const { error, value } = schema.validate(request.body, {
    abortEarly: false,
    stripUnknown: true,
  });

  if (error) {
    const errors = error.details.map((detail) => ({
      field: detail.path.join('.') || 'body',
      message: detail.message.replace(/^"[^"]+" /, ''),
    }));

    return next(new ApiError(statusCode, 'Validation failed', errors));
  }

  request.body = value;
  return next();
};
