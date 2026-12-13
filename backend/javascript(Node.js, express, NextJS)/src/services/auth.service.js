const bcrypt = require('bcrypt');
const ApiError = require('../utils/ApiError');
const authRepository = require('../repositories/auth.repository');
const { ACCOUNT_ROLES, createAuthToken } = require('../utils/token.utils');

// Contains authentication business rules and coordinates repositories and utilities.
async function login({ email, password }) {
  const account = await authRepository.findCredentialsByEmail(email);
  const passwordMatches = account
    ? await bcrypt.compare(password, account.password_hash)
    : false;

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
