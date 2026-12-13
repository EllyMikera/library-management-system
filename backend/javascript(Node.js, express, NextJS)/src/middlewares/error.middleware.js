const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');

const ERROR_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_FAILED',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};

function isValidStatusCode(statusCode) {
  return Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599;
}

function getErrorCode(statusCode) {
  return ERROR_CODES[statusCode] || 'HTTP_ERROR';
}

// Converts application errors into consistent API error responses.
module.exports = (error, _request, response, _next) => {
  const isKnownError = error instanceof ApiError;
  const statusCode = isKnownError && isValidStatusCode(error.statusCode)
    ? error.statusCode
    : 500;
  const message = statusCode === 500 ? 'Internal server error' : error.message;
  const errors = isKnownError ? error.errors : undefined;

  response.status(statusCode).json(ApiResponse.error(message, errors, getErrorCode(statusCode)));
};
