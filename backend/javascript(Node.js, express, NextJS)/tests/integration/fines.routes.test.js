const express = require('express');
const request = require('supertest');

const ApiError = require('../../src/utils/ApiError');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const finesService = require('../../src/services/fines.service');
const finesRoutes = require('../../src/routes/fines.routes');

// The service is replaced with a fake, so these tests never touch the database.
jest.mock('../../src/services/fines.service', () => ({
  list: jest.fn(),
  get: jest.fn(),
  getBalance: jest.fn(),
}));

jest.mock('../../src/middlewares/auth.middleware', () => {
  const LocalApiError = require('../../src/utils/ApiError');
  return {
    authenticate: (req, _res, next) =>
      req.user ? next() : next(new LocalApiError(401, 'Authentication required')),
  };
});

const student = { role: 'student', member_id: 7 };
const staff = { role: 'staff', member_id: 1 };

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (user) req.user = user;
    next();
  });
  app.use('/v1/fines', finesRoutes);
  app.use(errorMiddleware);
  return app;
}

const fine = {
  id: 42,
  loan_id: 5,
  member_id: 7,
  amount: 30,
  reason: 'overdue',
  status: 'unpaid',
};

describe('fines routes', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('GET /v1/fines', () => {
    it('scopes a student to their own fines and returns pagination metadata', async () => {
      const meta = { page: 1, limit: 20, total: 1, total_pages: 1 };
      finesService.list.mockResolvedValue({ rows: [fine], meta });

      const response = await request(buildApp(student)).get('/v1/fines');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Fines retrieved successfully',
        data: [fine],
        meta,
      });
      expect(finesService.list).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, limit: 20 }),
        7
      );
    });

    it('lets staff list fines across members', async () => {
      finesService.list.mockResolvedValue({
        rows: [fine],
        meta: { page: 1, limit: 20, total: 1, total_pages: 1 },
      });

      const response = await request(buildApp(staff)).get('/v1/fines');

      expect(response.status).toBe(200);
      expect(finesService.list).toHaveBeenCalledWith(expect.any(Object), null);
    });

    it('returns 422 for an invalid status filter', async () => {
      const response = await request(buildApp(student)).get(
        '/v1/fines?status=banana'
      );

      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('status');
      expect(finesService.list).not.toHaveBeenCalled();
    });

    it('returns 401 when nobody is logged in', async () => {
      const response = await request(buildApp()).get('/v1/fines');

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('UNAUTHORIZED');
    });
  });

  describe('GET /v1/fines/balance', () => {
    it('returns the authenticated member balance', async () => {
      const balance = { outstanding_balance: 30, unpaid_fines_count: 1 };
      finesService.getBalance.mockResolvedValue(balance);

      const response = await request(buildApp(student)).get('/v1/fines/balance');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Outstanding fine balance retrieved successfully',
        data: balance,
      });
      expect(finesService.getBalance).toHaveBeenCalledWith(7);
    });

    it('lets staff view their own balance and ignores a cross-member override', async () => {
      const balance = { outstanding_balance: 10, unpaid_fines_count: 1 };
      finesService.getBalance.mockResolvedValue(balance);

      const response = await request(buildApp(staff))
        .get('/v1/fines/balance?member_id=7');

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual(balance);
      expect(finesService.getBalance).toHaveBeenCalledWith(1);
    });

    it('keeps a student on their own balance when a different member ID is supplied', async () => {
      finesService.getBalance.mockResolvedValue({ outstanding_balance: 0, unpaid_fines_count: 0 });

      const response = await request(buildApp(student))
        .get('/v1/fines/balance?member_id=99');

      expect(response.status).toBe(200);
      expect(finesService.getBalance).toHaveBeenCalledWith(7);
    });
  });

  describe('GET /v1/fines/:fineId', () => {
    it('returns one fine scoped to the authenticated member', async () => {
      finesService.get.mockResolvedValue(fine);

      const response = await request(buildApp(student)).get('/v1/fines/42');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Fine retrieved successfully',
        data: fine,
      });
      expect(finesService.get).toHaveBeenCalledWith(42, 7);
    });

    it('returns 422 when the id is not a positive integer', async () => {
      const response = await request(buildApp(student)).get('/v1/fines/abc');

      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('fineId');
      expect(finesService.get).not.toHaveBeenCalled();
    });

    it('passes a service 404 through in the standard error envelope', async () => {
      finesService.get.mockRejectedValue(new ApiError(404, 'Fine not found'));

      const response = await request(buildApp(student)).get('/v1/fines/99');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        success: false,
        message: 'Fine not found',
        code: 'NOT_FOUND',
      });
    });
  });
});
