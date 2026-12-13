const express = require('express');
const controller = require('../controllers/books.controller');
const schemas = require('../schemas/books.schema');
const ApiError = require('../utils/ApiError');
const validate = require('../middlewares/validate.middleware'); // body only
const { authenticate } = require('../middlewares/auth.middleware');
const { authorize } = require('../middlewares/role.middleware');

const router = express.Router();

// The shared validate only checks the body, and Express 5's req.query is
// read-only, so params and query are validated here and stored in res.locals.
const validateParts = (schema, source) => (req, res, next) => {
  const { error, value } = schema.validate(req[source], { abortEarly: false, stripUnknown: true });
  if (error) {
    const errors = error.details.map((d) => ({
      field: d.path.join('.') || source,
      message: d.message.replace(/^"[^"]+" /, ''),
    }));
    return next(new ApiError(422, 'Validation failed', errors));
  }
  res.locals[source] = value;
  return next();
};

// Signed-in users can read; staff can create, update, and remove books.
const staff = [authenticate, authorize('staff')];
const idParam = validateParts(schemas.bookIdParam, 'params');

router.get('/', authenticate, validateParts(schemas.listQuery, 'query'), controller.listBooks);
router.post('/', ...staff, validate(schemas.bookInput), controller.createBook);
router.get('/:bookId', authenticate, idParam, controller.getBook);
router.put('/:bookId', ...staff, idParam, validate(schemas.bookInput), controller.replaceBook);
router.patch('/:bookId', ...staff, idParam, validate(schemas.bookPatch), controller.updateBook);
router.delete('/:bookId', ...staff, idParam, controller.deleteBook);

module.exports = router;