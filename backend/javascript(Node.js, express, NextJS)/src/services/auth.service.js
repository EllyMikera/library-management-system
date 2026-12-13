const bcrypt = require('bcrypt');
const ApiError = require('../utils/ApiError');
const authRepository = require('../repositories/auth.repository');
const { createAuthToken } = require('../utils/token.utils');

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
  const memberId = Number(account.member_id);
  const token = createAuthToken({
    id: memberId,
    member_id: memberId,
    memberId,
    role,
  });

  return { token, memberId, role };
}

module.exports = { login };
