const asyncHandler = require('../utils/asyncHandler');
const service = require('../services/books.service');

// Builds the Section 7 response shape directly, because the shared ApiResponse
// class currently returns a different format. Switch to it if Kevin updates it.
const ok = (res, status, message, data, meta) =>
  res.status(status).json({ success: true, message, data, ...(meta && { meta }) });

const validatedBookId = (req, res) =>
  Number((res.locals.params || req.params).bookId);

module.exports = {
  listBooks: asyncHandler(async (req, res) => {
    const { rows, meta } = await service.list(res.locals.query);
    ok(res, 200, 'Books retrieved successfully', rows, meta);
  }),
  createBook: asyncHandler(async (req, res) =>
    ok(res, 201, 'Book created successfully', await service.create(req.body))),
  getBook: asyncHandler(async (req, res) =>
    ok(res, 200, 'Book retrieved successfully', await service.get(validatedBookId(req, res)))),
  replaceBook: asyncHandler(async (req, res) =>
    ok(res, 200, 'Book updated successfully', await service.replace(validatedBookId(req, res), req.body))),
  updateBook: asyncHandler(async (req, res) =>
    ok(res, 200, 'Book updated successfully', await service.update(validatedBookId(req, res), req.body))),
  deleteBook: asyncHandler(async (req, res) => {
    await service.remove(validatedBookId(req, res));
    res.status(204).send();
  }),
};
