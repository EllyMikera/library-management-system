const jwt = require('jsonwebtoken');
const environment = require('../config/environment');
const ApiError = require('./ApiError');

// Provides shared JSON Web Token helpers for authentication.
const ACCOUNT_ROLES = Object.freeze(['student', 'staff']);
const MIN_SECRET_BYTES = 32;

function requireSecret() {
  const secret = environment.jwt.secret;
  if (
    typeof secret !== 'string'
    || Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES
    || secret.trim() !== secret
    || secret === 'replace_with_a_long_random_secret'
  ) {
    throw new ApiError(500, 'JWT authentication is not securely configured');
  }
  return secret;
}

function createAuthToken(memberId, role) {
  if (!Number.isSafeInteger(memberId) || memberId < 1 || !ACCOUNT_ROLES.includes(role)) {
    throw new ApiError(500, 'Cannot issue a token for an invalid account');
  }

  return jwt.sign({ member_id: memberId, role }, requireSecret(), {
    algorithm: 'HS256',
    subject: String(memberId),
    expiresIn: environment.jwt.expiresIn,
  });
}

function verifyAuthToken(token) {
  const claims = jwt.verify(token, requireSecret(), { algorithms: ['HS256'] });
  if (
    !claims
    || typeof claims !== 'object'
    || Array.isArray(claims)
    || !Number.isSafeInteger(claims.member_id)
    || claims.member_id < 1
    || claims.sub !== String(claims.member_id)
    || !ACCOUNT_ROLES.includes(claims.role)
    || !Number.isSafeInteger(claims.iat)
    || !Number.isSafeInteger(claims.exp)
    || claims.exp <= claims.iat
  ) {
    throw new ApiError(401, 'Invalid or expired authentication token');
  }

  return {
    memberId: claims.member_id,
    role: claims.role,
    issuedAt: claims.iat,
    expiresAt: claims.exp,
  };
}

module.exports = { ACCOUNT_ROLES, createAuthToken, verifyAuthToken };
