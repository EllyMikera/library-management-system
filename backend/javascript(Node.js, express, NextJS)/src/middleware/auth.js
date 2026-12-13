const jwt = require('jsonwebtoken');
const { unauthorized, forbidden } = require('../errors');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized());
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { memberId: payload.memberId, role: payload.role };
    next();
  } catch {
    next(unauthorized());
  }
}

function requireLibrarian(req, res, next) {
  if (req.user.role !== 'librarian') return next(forbidden());
  next();
}

module.exports = { requireAuth, requireLibrarian };