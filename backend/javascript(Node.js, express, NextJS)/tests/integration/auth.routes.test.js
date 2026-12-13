const express = require('express');
const request = require('supertest');
const ApiError = require('../../src/utils/ApiError');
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
      role: 'student',
    });

    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'student@example.com', password: 'Secret123' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Login successful',
      data: {
        token: 'access-token',
        member_id: 7,
        role: 'student',
      },
    });
  });

  it('rejects invalid input with the shared validation status', async () => {
    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'not-an-email' });

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      success: false,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
    });
    expect(response.body.errors).toEqual(
      expect.arrayContaining([
        { field: 'email', message: 'must be a valid email' },
        { field: 'password', message: 'is required' },
      ])
    );
    expect(authService.login).not.toHaveBeenCalled();
  });

  it('returns a spec-shaped unauthorized error for invalid credentials', async () => {
    authService.login.mockRejectedValue(new ApiError(401, 'Invalid email or password'));

    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'student@example.com', password: 'wrong-password' });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Invalid email or password',
    });
  });
});
