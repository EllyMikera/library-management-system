const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const environment = require('../../src/config/environment');

jest.mock('../../src/repositories/auth.repository', () => ({
  findPrincipalById: jest.fn(),
}));

const authRepository = require('../../src/repositories/auth.repository');
const { authenticate } = require('../../src/middlewares/auth.middleware');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const { createAuthToken } = require('../../src/utils/token.utils');

const originalSecret = environment.jwt.secret;
const testSecret = 'test-secret-with-at-least-thirty-two-bytes';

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
  jest.resetAllMocks();
  environment.jwt.secret = testSecret;
});

afterAll(() => {
  environment.jwt.secret = originalSecret;
});

const signedToken = (claims, options = {}) => jwt.sign(claims, testSecret, {
  algorithm: 'HS256',
  subject: '7',
  expiresIn: '1h',
  ...options,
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

  it('rejects malformed, expired, wrong-algorithm, and invalid-claim tokens', async () => {
    const tokenWithoutExpiry = jwt.sign(
      { member_id: 7, role: 'student' },
      testSecret,
      { algorithm: 'HS256', subject: '7' },
    );
    const tokens = [
      'not-a-jwt',
      signedToken({ member_id: 7, role: 'student' }, { expiresIn: -1 }),
      signedToken({ member_id: 7, role: 'student' }, { algorithm: 'HS384' }),
      tokenWithoutExpiry,
      // Retired role included only to verify that authentication fails closed.
      signedToken({ member_id: 7, role: 'librarian' }),
      signedToken({ member_id: '7', role: 'student' }),
      signedToken({ member_id: 7, role: 'student' }, { subject: '8' }),
    ];

    for (const token of tokens) {
      const response = await request(app).get('/private').set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
      expect(response.body.message).toBe('Invalid or expired authentication token');
    }

    expect(authRepository.findPrincipalById).not.toHaveBeenCalled();
  });

  it('validates the database account and exposes a standard student/staff principal', async () => {
    authRepository.findPrincipalById.mockResolvedValue({
      member_id: 7,
      is_active: 1,
      account_role: 'staff',
    });
    const token = createAuthToken(7, 'staff');

    const response = await request(app).get('/private').set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(authRepository.findPrincipalById).toHaveBeenCalledWith(7);
    expect(response.body).toEqual({
      user: { id: 7, member_id: 7, memberId: 7, role: 'staff', sub: '7' },
      isStaff: true,
      memberId: 7,
    });
  });

  it('rejects deactivated accounts and tokens whose role no longer matches the database', async () => {
    authRepository.findPrincipalById.mockResolvedValue({
      member_id: 7,
      is_active: 0,
      account_role: 'student',
    });
    const studentToken = createAuthToken(7, 'student');

    let response = await request(app)
      .get('/private')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(response.status).toBe(401);

    authRepository.findPrincipalById.mockResolvedValue({
      member_id: 7,
      is_active: 1,
      account_role: 'staff',
    });
    response = await request(app)
      .get('/private')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('UNAUTHORIZED');
  });

  it('fails closed when the JWT secret is missing or too short', async () => {
    for (const secret of [undefined, 'too-short', 'replace_with_a_long_random_secret']) {
      environment.jwt.secret = secret;
      const response = await request(app).get('/private').set('Authorization', 'Bearer any-token');
      expect(response.status).toBe(500);
      expect(response.body.code).toBe('INTERNAL_SERVER_ERROR');
    }
  });
});
