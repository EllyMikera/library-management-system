const { verifyAuthToken } = require('../utils/token.utils');
const ApiError = require('../utils/ApiError');

function authenticate(request, response, next) {
  try {
    const authorization = request.headers.authorization;

    if (!authorization || !authorization.startsWith('Bearer ')) {
      return next(new ApiError(401, 'Authentication required'));
    }

    const token = authorization.slice(7).trim();
    const decoded = verifyAuthToken(token);
    const user = decoded?.user || decoded;

    if (!user || typeof user !== 'object' || Array.isArray(user)) {
      return next(new ApiError(401, 'Invalid or expired authentication token'));
    }

    request.user = user;
    response.locals.authUser = request.user;
    const role = String(user.role || user.user_role || user.role_name || '').toLowerCase();
    response.locals.isStaff = ['admin', 'librarian', 'staff', 'platform_admin'].includes(role);
    const memberId = user.member_id || user.memberId || (role === 'member' ? user.id : null);
    response.locals.memberId = memberId ? Number(memberId) : null;

    return next();
  } catch (error) {
    if (error instanceof ApiError) {
      return next(error);
    }
    return next(new ApiError(401, 'Invalid or expired authentication token'));
  }
}

module.exports = { authenticate };
