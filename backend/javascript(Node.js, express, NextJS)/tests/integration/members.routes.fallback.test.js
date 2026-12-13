// While the Auth module (B6) has not written authenticate/authorize, the members router must
// still load, fail closed on protected routes, and keep public registration working.
// This file skips itself once the real middlewares exist.
jest.mock('bcrypt', () => ({ hash: jest.fn(async (password) => `hashed:${password}`) }));
jest.mock('../../src/repositories/members.repository', () => ({
  findAll: jest.fn(), findById: jest.fn(), findByRegNo: jest.fn(), findByEmail: jest.fn(),
  create: jest.fn(), update: jest.fn(), setActive: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const authMiddleware = require('../../src/middlewares/auth.middleware');
const repository = require('../../src/repositories/members.repository');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const membersRoutes = require('../../src/routes/members.routes');

const app = express();
app.use(express.json());
app.use('/v1/members', membersRoutes);
app.use(errorMiddleware);

const authIsReady = typeof authMiddleware.authenticate === 'function';
(authIsReady ? describe.skip : describe)('members routes before the Auth middleware exists', () => {
  const body = { reg_no: 'CS/0001/2022', full_name: 'Test Student', email: 'student@example.com' };

  it('fails closed (503) on protected routes', async () => {
    expect((await request(app).get('/v1/members')).status).toBe(503);
    expect((await request(app).get('/v1/members/7')).status).toBe(503);
    expect((await request(app).patch('/v1/members/7').send({ phone: '0700000000' })).status).toBe(503);
    expect((await request(app).post('/v1/members/7/deactivate')).status).toBe(503);
  });

  it('still registers members, because registration is public', async () => {
    repository.create.mockResolvedValue({ id: 1, ...body, phone: null, member_type: 'student', is_active: true });
    expect((await request(app).post('/v1/members').send(body)).status).toBe(201);
  });
});
