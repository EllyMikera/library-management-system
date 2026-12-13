const bcrypt = require('bcrypt');
const ApiError = require('../utils/ApiError');
const authRepository = require('../repositories/auth.repository');
const { ACCOUNT_ROLES, createAuthToken } = require('../utils/token.utils');

// Used only when the email is unknown so login always performs a bcrypt
// comparison. This keeps the response timing close to a wrong-password login.
const DUMMY_PASSWORD_HASH =
  '$2b$10$hDhSa7k3SXl4w3g4z7PGZ.GBcyok2yw/4HC6rRt8WHQoyjz2kOcNC';

// Contains authentication business rules and coordinates repositories and utilities.
async function login({ email, password }) {
  const account = await authRepository.findCredentialsByEmail(email);
  const passwordMatches = await bcrypt.compare(
    password,
    account ? account.password_hash : DUMMY_PASSWORD_HASH
  );

  if (!account || !passwordMatches || !account.is_active) {
    throw new ApiError(401, 'Invalid email or password');
  }

  const role = account.account_role;
  if (!ACCOUNT_ROLES.includes(role)) {
    throw new ApiError(500, 'The account has an invalid role');
  }

  const memberId = Number(account.member_id);
  const token = createAuthToken(memberId, role);

  return { token, memberId, role };
}

module.exports = { login };
