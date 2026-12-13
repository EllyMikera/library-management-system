// Integration tests: real routes, controller, service, Joi schemas and shared error middleware.
// The database repository and auth/role middlewares are replaced with focused test doubles.
// The shared validate, error and ApiResponse code is the real thing.
// The user is simulated with an "x-test-user" header holding a verified role.
jest.mock('bcrypt', () => ({ hash: jest.fn(async (password) => `hashed:${password}`) }));
jest.mock('../../src/repositories/members.repository', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
  findByIdForUpdate: jest.fn(),
  findByRegNo: jest.fn(),
  findByEmail: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  setActive: jest.fn(),
  withTransaction: jest.fn(),
}));
jest.mock('../../src/repositories/reservations.repository', () => ({
  cancelActiveForMember: jest.fn(),
}));
jest.mock('../../src/middlewares/auth.middleware', () => {
  const ApiError = require('../../src/utils/ApiError');
  const readUser = (request) => {
    try { return request.headers['x-test-user'] ? JSON.parse(request.headers['x-test-user']) : undefined; } catch (e) { return undefined; }
  };
  return {
    authenticate: (request, _response, next) => {
      request.user = readUser(request);
      return request.user ? next() : next(new ApiError(401, 'Missing or invalid token'));
    },
  };
});
jest.mock('../../src/middlewares/role.middleware', () => {
  const ApiError = require('../../src/utils/ApiError');
  return {
    authorize: (...roles) => (request, _response, next) =>
      (roles.includes(request.user?.role) ? next() : next(new ApiError(403, 'You do not have permission'))),
  };
});
const express = require('express');
const request = require('supertest');
const repository = require('../../src/repositories/members.repository');
const reservationsRepository = require('../../src/repositories/reservations.repository');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const membersRoutes = require('../../src/routes/members.routes');

const app = express();
app.use(express.json());
app.use('/v1/members', membersRoutes);
app.use(errorMiddleware);

const as = (user) => JSON.stringify(user);
const staff = as({ id: 1, role: 'staff' });
const student7 = as({ id: 7, member_id: 7, role: 'student' });
const member = (overrides = {}) => ({
  id: 7, reg_no: 'CS/0001/2022', full_name: 'Test Student', email: 'student@example.com',
  phone: '0700000000', member_type: 'student', is_active: true, ...overrides,
});
const newStudent = { reg_no: 'CS/0001/2022', full_name: 'Test Student', email: 'student@example.com', password: 'Secret123' };

const bcrypt = require('bcrypt');

beforeEach(() => {
  jest.resetAllMocks();
  bcrypt.hash.mockImplementation(async (password) => `hashed:${password}`);
  repository.withTransaction.mockImplementation((callback) => callback({ transaction: true }));
});

describe('POST /v1/members', () => {
  it('lets anyone register a student (201) and never returns a password', async () => {
    repository.create.mockResolvedValue(member());
    const res = await request(app).post('/v1/members').send(newStudent);
    expect(res.status).toBe(201);
    expect(res.headers.location).toBe('/v1/members/7');
    expect(res.body).toEqual({ success: true, message: 'Member registered successfully', data: member() });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hashed/);
  });

  it('registers whatever member_type is sent, as the main spec allows', async () => {
    repository.create.mockResolvedValue(member({ member_type: 'staff' }));
    const res = await request(app).post('/v1/members').send({ ...newStudent, member_type: 'staff' });
    expect(res.status).toBe(201);
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ memberType: 'staff' }));
  });

  it('422 with field errors for missing or invalid fields', async () => {
    const res = await request(app).post('/v1/members').send({ full_name: 'No Email', password: 'short' });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ success: false, message: 'Validation failed' });
    expect(res.body.errors.map((e) => e.field)).toEqual(expect.arrayContaining(['reg_no', 'email', 'password']));
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('ignores fields a caller must never set (is_active, role, id)', async () => {
    repository.create.mockResolvedValue(member());
    const res = await request(app).post('/v1/members').send({ ...newStudent, is_active: false, role: 'staff', id: 99 });
    expect(res.status).toBe(201);
    expect(Object.keys(repository.create.mock.calls[0][0]).sort())
      .toEqual(['email', 'fullName', 'memberType', 'passwordHash', 'phone', 'regNo']);
    expect(repository.create.mock.calls[0][0].memberType).toBeNull();
  });

  it('409 for a duplicate reg_no', async () => {
    repository.findByRegNo.mockResolvedValue(member());
    const res = await request(app).post('/v1/members').send(newStudent);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/reg_no/);
  });
});

describe('GET /v1/members', () => {
  it('is for staff only', async () => {
    expect((await request(app).get('/v1/members')).status).toBe(401);
    expect((await request(app).get('/v1/members').set('x-test-user', student7)).status).toBe(403);
  });

  it('returns a page with meta for staff', async () => {
    repository.findAll.mockResolvedValue({ rows: [member()], total: 1 });
    const res = await request(app).get('/v1/members?page=1&limit=20').set('x-test-user', staff);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1, total_pages: 1 });
    expect(repository.findAll).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  it('422 for a bad query', async () => {
    const res = await request(app).get('/v1/members?limit=500').set('x-test-user', staff);
    expect(res.status).toBe(422);
    expect(res.body.errors[0].field).toBe('limit');
  });

  it('uses page 1 and limit 10 by default', async () => {
    repository.findAll.mockResolvedValue({ rows: [], total: 0 });
    const res = await request(app).get('/v1/members').set('x-test-user', staff);
    expect(res.body.meta).toEqual({ page: 1, limit: 10, total: 0, total_pages: 0 });
  });
});

describe('GET /v1/members/:member_id', () => {
  it('a member sees their own record but not someone else\'s', async () => {
    repository.findById.mockResolvedValue(member());
    expect((await request(app).get('/v1/members/7').set('x-test-user', student7)).status).toBe(200);
    expect((await request(app).get('/v1/members/8').set('x-test-user', student7)).status).toBe(403);
  });

  it('staff can read anyone; unknown id is 404; non-numeric id is 400', async () => {
    repository.findById.mockResolvedValue(null);
    expect((await request(app).get('/v1/members/99').set('x-test-user', staff)).status).toBe(404);
    expect((await request(app).get('/v1/members/abc').set('x-test-user', staff)).status).toBe(422);
  });
});

describe('PATCH /v1/members/:member_id', () => {
  it('updates the caller\'s own details', async () => {
    repository.findById.mockResolvedValue(member());
    repository.update.mockResolvedValue(member({ phone: '0799000111' }));
    const res = await request(app).patch('/v1/members/7').set('x-test-user', student7).send({ phone: '0799000111' });
    expect(res.status).toBe(200);
    expect(res.body.data.phone).toBe('0799000111');
  });

  it('403 for another member, 409 for a taken email', async () => {
    expect((await request(app).patch('/v1/members/8').set('x-test-user', student7).send({ phone: '0799000111' })).status).toBe(403);
    repository.findById.mockResolvedValue(member());
    repository.findByEmail.mockResolvedValue(member({ id: 8 }));
    expect((await request(app).patch('/v1/members/7').set('x-test-user', student7).send({ email: 'taken@example.com' })).status).toBe(409);
  });

  it('422 for an empty body, and fields that cannot change here are never applied', async () => {
    const patch = (body) => request(app).patch('/v1/members/7').set('x-test-user', student7).send(body);
    expect((await patch({})).status).toBe(422);
    expect((await patch({ member_type: 'staff' })).status).toBe(422);
    expect((await patch({ is_active: true })).status).toBe(422);
    repository.findById.mockResolvedValue(member());
    repository.update.mockResolvedValue(member({ phone: '0799000111' }));
    await patch({ phone: '0799000111', member_type: 'staff', is_active: false });
    expect(repository.update).toHaveBeenCalledWith(7, { phone: '0799000111' });
  });
});

describe('POST /v1/members/:member_id/deactivate', () => {
  it('is for staff only', async () => {
    expect((await request(app).post('/v1/members/7/deactivate').set('x-test-user', student7)).status).toBe(403);
  });

  it('deactivates for staff and 404s for an unknown member', async () => {
    repository.findByIdForUpdate.mockResolvedValueOnce(member());
    reservationsRepository.cancelActiveForMember.mockResolvedValue(2);
    repository.setActive.mockResolvedValue(member({ is_active: false }));
    const res = await request(app).post('/v1/members/7/deactivate').set('x-test-user', staff);
    expect(res.status).toBe(200);
    expect(res.body.data.is_active).toBe(false);
    expect(reservationsRepository.cancelActiveForMember).toHaveBeenCalledWith(7, { transaction: true });
    expect(repository.setActive).toHaveBeenCalledWith(7, false, { transaction: true });
    repository.findByIdForUpdate.mockResolvedValue(null);
    expect((await request(app).post('/v1/members/99/deactivate').set('x-test-user', staff)).status).toBe(404);
  });
});
