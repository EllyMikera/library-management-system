const jwt = require('jsonwebtoken');
const environment = require('../config/environment');
const ApiError = require('./ApiError');

// Provides shared JSON Web Token helpers for authentication.
function requireSecret() {
  if (!environment.jwt.secret) {
    throw new ApiError(500, 'JWT authentication is not configured');
  }
  return environment.jwt.secret;
}

function createAuthToken(user) {
  return jwt.sign({ user }, requireSecret(), {
    algorithm: 'HS256',
    expiresIn: environment.jwt.expiresIn,
  });
}

function verifyAuthToken(token) {
  return jwt.verify(token, requireSecret(), { algorithms: ['HS256'] });
}

module.exports = { createAuthToken, verifyAuthToken };
