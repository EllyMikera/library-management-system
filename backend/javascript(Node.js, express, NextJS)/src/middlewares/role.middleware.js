const ApiError = require('../utils/ApiError');

function authorize(...allowedRoles) {
  return (request, response, next) => {
    const user = request.user || response.locals.authUser;

    if (!user) {
      return next(new ApiError(401, 'Authentication required'));
    }

    const role = String(
      user.role || user.user_role || user.role_name || ''
    ).toLowerCase();

    if (!allowedRoles.map((item) => item.toLowerCase()).includes(role)) {
      return next(new ApiError(403, 'You do not have permission to perform this action'));
    }

    return next();
  };
}

module.exports = { authorize };
