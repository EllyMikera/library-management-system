const logger = require('../config/logger');

const SENSITIVE_QUERY_PARAMETER_PATTERN =
  /(authorization|password|passwd|secret|token|credential|api[_-]?key|jwt)/i;

// Callback tokens are carried in the URL path, so they must be redacted separately
// from query parameters before the request URL is written to application logs.
const SENSITIVE_PATH_SEGMENT_PATTERN = /\/callback\/[^/?#]+/gi;

function getSafeRequestUrl(originalUrl) {
  const queryStart = originalUrl.indexOf('?');
  const path = queryStart === -1 ? originalUrl : originalUrl.slice(0, queryStart);
  const safePath = path.replace(SENSITIVE_PATH_SEGMENT_PATTERN, '/callback/[REDACTED]');

  if (queryStart === -1) {
    return safePath;
  }

  const query = new URLSearchParams(originalUrl.slice(queryStart + 1));

  query.forEach((_value, key) => {
    if (SENSITIVE_QUERY_PARAMETER_PATTERN.test(key)) {
      query.set(key, '[REDACTED]');
    }
  });

  return `${safePath}?${query.toString()}`;
}

function logRequest(request, response) {
  const responseTime = Number(process.hrtime.bigint() - request.requestStartedAt) / 1e6;
  const requestUrl = getSafeRequestUrl(request.originalUrl);
  const message = `${request.method} ${requestUrl} ${response.statusCode} - ${responseTime.toFixed(2)}ms`;

  if (response.statusCode >= 500) {
    logger.error(message);
  } else if (response.statusCode >= 400) {
    logger.warn(message);
  } else {
    logger.info(message);
  }
}

module.exports = (request, response, next) => {
  request.requestStartedAt = process.hrtime.bigint();
  response.once('finish', () => logRequest(request, response));
  next();
};
