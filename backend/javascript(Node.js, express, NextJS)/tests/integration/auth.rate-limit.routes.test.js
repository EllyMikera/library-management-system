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

describe('POST /v1/auth/login rate limiting', () => {
  it('returns a standard 429 after repeated attempts', async () => {
    authService.login.mockRejectedValue(
      new ApiError(401, 'Invalid email or password')
    );

    let response;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      response = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', `198.51.100.${attempt + 1}`)
        .send({ email: 'student@example.com', password: 'wrong-password' });
    }

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBeDefined();
    expect(response.body).toEqual({
      success: false,
      message: 'Too many login attempts. Please try again later.',
      code: 'TOO_MANY_REQUESTS',
    });
    expect(authService.login).toHaveBeenCalledTimes(10);
  });
});
