const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const environment = require('../../src/config/environment');
const { authenticate } = require('../../src/middlewares/auth.middleware');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const { createAuthToken } = require('../../src/utils/token.utils');

const originalSecret = environment.jwt.secret;
environment.jwt.secret = 'test-only-jwt-secret';

const app = express();
app.get('/private', authenticate, (request, response) => {
  response.json({
    user: request.user,
    isStaff: response.locals.isStaff,
    memberId: response.locals.memberId,
  });
});
app.use(errorMiddleware);

beforeEach(() => {
  environment.jwt.secret = 'test-only-jwt-secret';
});

afterAll(() => {
  environment.jwt.secret = originalSecret;
});

describe('authenticate middleware', () => {
  it('rejects requests without a bearer token', async () => {
    const response = await request(app).get('/private');
    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
  });

  it('rejects malformed, expired, and non-HS256 tokens', async () => {
    const expiredToken = jwt.sign({ user: { id: 7, role: 'member' } }, environment.jwt.secret, {
      algorithm: 'HS256',
      expiresIn: -1,
    });
    const wrongAlgorithmToken = jwt.sign(
      { user: { id: 7, role: 'member' } },
      environment.jwt.secret,
      { algorithm: 'HS384' },
    );

    for (const token of ['not-a-jwt', expiredToken, wrongAlgorithmToken]) {
      const response = await request(app).get('/private').set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
      expect(response.body.message).toBe('Invalid or expired authentication token');
    }
  });

  it('verifies the token and exposes a consistent principal for downstream authorization', async () => {
    const token = createAuthToken({
      id: 7,
      member_id: 7,
      memberId: 7,
      role: 'librarian',
    });

    const response = await request(app).get('/private').set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: { id: 7, member_id: 7, memberId: 7, role: 'librarian' },
      isStaff: true,
      memberId: 7,
    });
  });

  it('returns a server error when token verification is not configured', async () => {
    environment.jwt.secret = undefined;

    const response = await request(app).get('/private').set('Authorization', 'Bearer any-token');

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Internal server error');
  });
});
