class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const badRequest = (m) => new ApiError(400, 'BAD_REQUEST', m);
const unauthorized = (m = 'Missing or invalid token') => new ApiError(401, 'UNAUTHORIZED', m);
const forbidden = (m = 'You are not allowed to do this') => new ApiError(403, 'FORBIDDEN', m);
const notFound = (m) => new ApiError(404, 'NOT_FOUND', m);
const conflict = (m) => new ApiError(409, 'CONFLICT', m);
module.exports = { ApiError, badRequest, unauthorized, forbidden, notFound, conflict };