const express = require('express');
const request = require('supertest');
const authService = require('../../src/services/auth.service');
const authRoutes = require('../../src/routes/auth.routes');
const errorMiddleware = require('../../src/middlewares/error.middleware');

jest.mock('../../src/services/auth.service', () => ({
  login: jest.fn(),
}));

const app = express();
app.use(express.json());
app.use('/v1/auth', authRoutes);
app.use(errorMiddleware);

beforeEach(() => {
  jest.resetAllMocks();
});

describe('POST /v1/auth/login', () => {
  it('returns the contract response for valid credentials', async () => {
    authService.login.mockResolvedValue({
      token: 'access-token',
      memberId: 7,
      role: 'member',
    });

    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'student@example.com', password: 'Secret123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      token: 'access-token',
      memberId: 7,
      role: 'member',
    });
  });

  it('rejects invalid input using the documented bad-request status', async () => {
    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'not-an-email' });

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ success: false, message: 'Validation failed' });
    expect(authService.login).not.toHaveBeenCalled();
  });
});
