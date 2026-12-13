const express = require('express');
const request = require('supertest');
const ApiError = require('../../src/utils/ApiError');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const reservationsService = require('../../src/services/reservations.service');
const reservationsRoutes = require('../../src/routes/reservations.routes');

// The service is replaced with a fake, so these tests never touch the database.
jest.mock('../../src/services/reservations.service', () => ({
  listReservations: jest.fn(),
  getReservation: jest.fn(),
  createReservation: jest.fn(),
  cancelReservation: jest.fn(),
}));
jest.mock('../../src/middlewares/auth.middleware', () => {
  const ApiError = require('../../src/utils/ApiError');
  return {
    authenticate: (request, _response, next) =>
      request.user ? next() : next(new ApiError(401, 'Authentication required')),
  };
});

const member = { id: 7, role: 'student' };

const reservation = {
  id: 42,
  book_id: 12,
  member_id: 7,
  status: 'waiting',
  queue_position: 1,
};

// Builds a small app with the reservations router mounted at /v1/reservations, as the group
// leader will do in app.js. Passing a user pretends that the login check has already run.
function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (user) {
      req.user = user;
    }
    next();
  });
  app.use('/v1/reservations', reservationsRoutes);
  app.use(errorMiddleware);
  return app;
}

describe('reservations routes', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('GET /v1/reservations', () => {
    it('returns a paginated list in the team response format', async () => {
      const meta = { page: 1, limit: 10, total: 1, total_pages: 1 };
      reservationsService.listReservations.mockResolvedValue({ data: [reservation], meta });

      const response = await request(buildApp(member)).get('/v1/reservations');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Reservations retrieved successfully',
        data: [reservation],
        meta,
      });
      expect(reservationsService.listReservations).toHaveBeenCalledWith(member, {
        page: 1,
        limit: 10,
      });
    });

    it('accepts ready as a valid status filter', async () => {
      const readyReservation = { ...reservation, status: 'ready' };
      const meta = { page: 1, limit: 10, total: 1, total_pages: 1 };
      reservationsService.listReservations.mockResolvedValue({
        data: [readyReservation],
        meta,
      });

      const response = await request(buildApp(member)).get(
        '/v1/reservations?status=ready'
      );

      expect(response.status).toBe(200);
      expect(reservationsService.listReservations).toHaveBeenCalledWith(member, {
        status: 'ready',
        page: 1,
        limit: 10,
      });
      expect(response.body.data[0].status).toBe('ready');
    });

    it('returns 422 with field details for an invalid status filter', async () => {
      const response = await request(buildApp(member)).get('/v1/reservations?status=banana');

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({
        success: false,
        message: 'Validation failed',
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'status' }],
      });
      expect(reservationsService.listReservations).not.toHaveBeenCalled();
    });

    it('returns 401 when nobody is logged in', async () => {
      const response = await request(buildApp()).get('/v1/reservations');

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        success: false,
        message: 'Authentication required',
        code: 'UNAUTHORIZED',
      });
    });
  });

  describe('GET /v1/reservations/:reservation_id', () => {
    it('returns one reservation', async () => {
      reservationsService.getReservation.mockResolvedValue(reservation);

      const response = await request(buildApp(member)).get('/v1/reservations/42');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Reservation retrieved successfully',
        data: reservation,
      });
      expect(reservationsService.getReservation).toHaveBeenCalledWith(member, 42);
    });

    it('returns 422 when the id is not a number', async () => {
      const response = await request(buildApp(member)).get('/v1/reservations/abc');

      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('reservation_id');
    });

    it('passes a 404 from the service through in the team error format', async () => {
      reservationsService.getReservation.mockRejectedValue(
        new ApiError(404, 'Reservation not found')
      );

      const response = await request(buildApp(member)).get('/v1/reservations/99');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        success: false,
        message: 'Reservation not found',
        code: 'NOT_FOUND',
      });
    });
  });

  describe('POST /v1/reservations', () => {
    it('creates a reservation and returns 201', async () => {
      reservationsService.createReservation.mockResolvedValue(reservation);

      const response = await request(buildApp(member))
        .post('/v1/reservations')
        .send({ book_id: 12 });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        success: true,
        message: 'Reservation created successfully',
        data: reservation,
      });
      expect(reservationsService.createReservation).toHaveBeenCalledWith(member, { book_id: 12 });
    });

    it('returns 422 with field details when book_id is missing', async () => {
      const response = await request(buildApp(member)).post('/v1/reservations').send({});

      expect(response.status).toBe(422);
      expect(response.body).toEqual({
        success: false,
        message: 'Validation failed',
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'book_id', message: 'book_id is required' }],
      });
      expect(reservationsService.createReservation).not.toHaveBeenCalled();
    });

    it('ignores a member_id sent by the client', async () => {
      reservationsService.createReservation.mockResolvedValue(reservation);

      await request(buildApp(member))
        .post('/v1/reservations')
        .send({ book_id: 12, member_id: 999 });

      expect(reservationsService.createReservation).toHaveBeenCalledWith(member, { book_id: 12 });
    });
  });

  describe('DELETE /v1/reservations/:reservation_id', () => {
    it('cancels a reservation and returns 204 with no body', async () => {
      reservationsService.cancelReservation.mockResolvedValue(undefined);

      const response = await request(buildApp(member)).delete('/v1/reservations/42');

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(reservationsService.cancelReservation).toHaveBeenCalledWith(member, 42);
    });

    it('passes a 403 from the service through in the team error format', async () => {
      reservationsService.cancelReservation.mockRejectedValue(
        new ApiError(403, 'You are not allowed to access this reservation')
      );

      const response = await request(buildApp(member)).delete('/v1/reservations/42');

      expect(response.status).toBe(403);
      expect(response.body.success).toBe(false);
    });
  });
});