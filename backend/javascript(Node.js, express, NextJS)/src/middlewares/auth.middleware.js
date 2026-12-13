const { verifyAuthToken } = require('../utils/token.utils');
const ApiError = require('../utils/ApiError');
const authRepository = require('../repositories/auth.repository');

async function authenticate(request, response, next) {
  const authorization = request.headers.authorization;

  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    return next(new ApiError(401, 'Authentication required'));
  }

  const token = authorization.slice(7).trim();
  let claims;
  try {
    claims = verifyAuthToken(token);
  } catch (error) {
    if (error instanceof ApiError) {
      return next(error);
    }
    return next(new ApiError(401, 'Invalid or expired authentication token'));
  }

  const account = await authRepository.findPrincipalById(claims.memberId);
  if (!account || !account.is_active || account.account_role !== claims.role) {
    return next(new ApiError(401, 'Invalid or expired authentication token'));
  }

  const memberId = Number(account.member_id);
  request.user = {
    id: memberId,
    member_id: memberId,
    memberId,
    role: account.account_role,
    sub: String(memberId),
  };
  response.locals.authUser = request.user;
  response.locals.isStaff = account.account_role === 'staff';
  response.locals.memberId = memberId;

  return next();
}

module.exports = { authenticate };
