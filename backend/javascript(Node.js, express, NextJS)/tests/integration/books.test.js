jest.mock('../../src/repositories/books.repository', () => ({
  list: jest.fn(), findById: jest.fn(), findByIsbn: jest.fn(), categoryExists: jest.fn(),
  countMissingAuthors: jest.fn(), countActiveLoans: jest.fn(), countAllLoans: jest.fn(),
  countReservations: jest.fn(),
  create: jest.fn(), replace: jest.fn(), update: jest.fn(), remove: jest.fn(),
}));
// auth and role middlewares are still empty stubs, so use test doubles.
jest.mock('../../src/middlewares/auth.middleware', () => ({
  authenticate: (req, res, next) => { req.user = { role: 'staff' }; next(); },
}));
jest.mock('../../src/middlewares/role.middleware', () => ({
  authorize: () => (req, res, next) => next(),
}));

const request = require('supertest');
const express = require('express');
const repo = require('../../src/repositories/books.repository');
const router = require('../../src/routes/books.routes');

const app = express();
app.use(express.json());
app.use('/v1/books', router);
app.use(require('../../src/middlewares/error.middleware'));

beforeEach(() => jest.resetAllMocks());

test('GET /v1/books returns the standard envelope with meta', async () => {
  repo.list.mockResolvedValue({ rows: [{ id: 1, title: 'T' }], total: 1 });
  const res = await request(app).get('/v1/books');
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ success: true, data: [{ id: 1 }], meta: { page: 1, total: 1 } });
});

test('GET /v1/books with an invalid page returns 422', async () => {
  const res = await request(app).get('/v1/books?page=0');
  expect(res.status).toBe(422);
  expect(res.body.success).toBe(false);
});

test('POST /v1/books returns 201', async () => {
  repo.findByIsbn.mockResolvedValue(null);
  repo.create.mockResolvedValue({ id: 5, title: 'New' });
  const res = await request(app).post('/v1/books').send({ title: 'New', total_copies: 2 });
  expect(res.status).toBe(201);
  expect(res.body.success).toBe(true);
});

test('POST /v1/books without a title returns 422', async () => {
  const res = await request(app).post('/v1/books').send({ total_copies: 2 });
  expect(res.status).toBe(422);
  expect(res.body.success).toBe(false);
});

test('POST /v1/books with a duplicate ISBN returns 409', async () => {
  repo.findByIsbn.mockResolvedValue({ id: 2 });
  const res = await request(app).post('/v1/books').send({ title: 'X', isbn: '111' });
  expect(res.status).toBe(409);
});

test('GET /v1/books/:id returns 404 for an unknown book', async () => {
  repo.findById.mockResolvedValue(null);
  expect((await request(app).get('/v1/books/99')).status).toBe(404);
});

test('GET /v1/books/:id rejects a non-positive id with 422', async () => {
  const res = await request(app).get('/v1/books/0');
  expect(res.status).toBe(422);
  expect(res.body.errors[0].field).toBe('bookId');
});

test('DELETE /v1/books/:id returns 204 with no body', async () => {
  repo.findById.mockResolvedValue({ id: 1, total_copies: 2, available_copies: 2 });
  repo.countAllLoans.mockResolvedValue(0);
  repo.countReservations.mockResolvedValue(0);
  const res = await request(app).delete('/v1/books/1');
  expect(res.status).toBe(204);
});

test('DELETE /v1/books/:id returns 409 when reservations exist', async () => {
  repo.findById.mockResolvedValue({ id: 1, total_copies: 2, available_copies: 2 });
  repo.countAllLoans.mockResolvedValue(0);
  repo.countReservations.mockResolvedValue(1);
  const res = await request(app).delete('/v1/books/1');
  expect(res.status).toBe(409);
  expect(res.body.message).toBe('Book has reservation records and cannot be removed');
  expect(repo.remove).not.toHaveBeenCalled();
});