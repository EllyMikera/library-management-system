process.env.JWT_SECRET = 'test-secret-not-real';
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const service = require('../src/services/books.service');

const token = (role) => 'Bearer ' + jwt.sign({ memberId: 1, role }, process.env.JWT_SECRET);
const lib = token('librarian');
const member = token('member');

beforeEach(() => service.reset());

describe('auth', () => {
  test('401 without token', async () => {
    const res = await request(app).get('/v1/books');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });
  test('401 with bad token', async () => {
    expect((await request(app).get('/v1/books').set('Authorization', 'Bearer nope')).status).toBe(401);
  });
  test('403 when a member writes', async () => {
    const res = await request(app).post('/v1/books').set('Authorization', member).send({ title: 'X' });
    expect(res.status).toBe(403);
  });
});

describe('listBooks', () => {
  test('returns data and meta', async () => {
    const res = await request(app).get('/v1/books').set('Authorization', member);
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2 });
  });
  test('search, sort and pagination', async () => {
    const q = await request(app).get('/v1/books?q=weep').set('Authorization', member);
    expect(q.body.data).toHaveLength(1);
    const s = await request(app).get('/v1/books?sort=-title&limit=1').set('Authorization', member);
    expect(s.body.data[0].title).toBe('Weep Not, Child');
    expect(s.body.meta.total).toBe(2);
  });
});

describe('createBook', () => {
  test('201 and defaults', async () => {
    const res = await request(app).post('/v1/books').set('Authorization', lib).send({ title: 'New Book' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'New Book', totalCopies: 1, availableCopies: 1 });
    expect(res.body.id).toBeDefined();
  });
  test('400 without title', async () => {
    const res = await request(app).post('/v1/books').set('Authorization', lib).send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });
  test('400 on wrong types', async () => {
    const res = await request(app).post('/v1/books').set('Authorization', lib).send({ title: 'A', totalCopies: -1 });
    expect(res.status).toBe(400);
  });
  test('409 on duplicate ISBN', async () => {
    const res = await request(app).post('/v1/books').set('Authorization', lib).send({ title: 'Dup', isbn: '9780000000001' });
    expect(res.status).toBe(409);
  });
});

describe('getBook', () => {
  test('200', async () => {
    expect((await request(app).get('/v1/books/1').set('Authorization', member)).status).toBe(200);
  });
  test('404 missing', async () => {
    const res = await request(app).get('/v1/books/99').set('Authorization', member);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Book 99 was not found');
  });
});

describe('replace, update, delete', () => {
  test('PUT replaces', async () => {
    const res = await request(app).put('/v1/books/1').set('Authorization', lib).send({ title: 'Replaced', totalCopies: 5 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 1, title: 'Replaced', totalCopies: 5 });
    expect(res.body.publisher).toBeUndefined();
  });
  test('PUT 400 on invalid body, 404 on missing', async () => {
    expect((await request(app).put('/v1/books/1').set('Authorization', lib).send({})).status).toBe(400);
    expect((await request(app).put('/v1/books/99').set('Authorization', lib).send({ title: 'A' })).status).toBe(404);
  });
  test('PATCH changes only given fields', async () => {
    const res = await request(app).patch('/v1/books/1').set('Authorization', lib).send({ publisher: 'Penguin' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'Things Fall Apart', publisher: 'Penguin' });
  });
  test('PATCH 400 on empty body, and when copies drop below those on loan', async () => {
    expect((await request(app).patch('/v1/books/1').set('Authorization', lib).send({})).status).toBe(400);
    expect((await request(app).patch('/v1/books/2').set('Authorization', lib).send({ totalCopies: 0 })).status).toBe(400);
  });
  test('DELETE 204, then 404', async () => {
    expect((await request(app).delete('/v1/books/1').set('Authorization', lib)).status).toBe(204);
    expect((await request(app).get('/v1/books/1').set('Authorization', lib)).status).toBe(404);
  });
  test('DELETE 409 when copies are on loan', async () => {
    expect((await request(app).delete('/v1/books/2').set('Authorization', lib)).status).toBe(409);
  });
});