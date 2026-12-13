const express = require('express');
const request = require('supertest');

const ApiError = require('../../src/utils/ApiError');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const notFoundMiddleware = require('../../src/middlewares/not-found.middleware');
const validateMiddleware = require('../../src/middlewares/validate.middleware');

function createApp(errorHandler) {
  const app = express();
  app.use(express.json());

  app.get('/known-error', (_request, _response, next) => {
    next(new ApiError(404, 'Book not found'));
  });

  app.get('/unauthorized', (_request, _response, next) => {
    next(new ApiError(401, 'Authentication required'));
  });

  app.get('/validation-error', (_request, _response, next) => {
    next(
      new ApiError(422, 'Validation failed', [
        { field: 'isbn', message: 'ISBN is required' },
      ]),
    );
  });

  app.get('/unexpected-error', () => {
    throw new Error('SELECT * FROM users; password=super-secret');
  });

  app.get('/invalid-status', (_request, _response, next) => {
    next(new ApiError('invalid', 'Invalid status'));
  });

  app.get('/bad-gateway', (_request, _response, next) => {
    next(new ApiError(502, 'External provider failed'));
  });

  app.get('/gateway-timeout', (_request, _response, next) => {
    next(new ApiError(504, 'External provider timed out'));
  });

  app.use(errorHandler);
  return app;
}

describe('errorMiddleware', () => {
  it('returns a known ApiError with its status and message', async () => {
    const response = await request(createApp(errorMiddleware)).get('/known-error');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      message: 'Book not found',
      code: 'NOT_FOUND',
    });
  });

  it('returns an unauthorized error', async () => {
    const response = await request(createApp(errorMiddleware)).get('/unauthorized');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      success: false,
      message: 'Authentication required',
      code: 'UNAUTHORIZED',
    });
  });

  it('returns field-level validation errors', async () => {
    const response = await request(createApp(errorMiddleware)).get('/validation-error');

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'isbn', message: 'ISBN is required' }],
    });
  });

  it('hides unexpected error details', async () => {
    const response = await request(createApp(errorMiddleware)).get('/unexpected-error');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });
    expect(JSON.stringify(response.body)).not.toMatch(/SELECT|password|super-secret|stack/);
  });

  it('falls back to 500 for an invalid status code', async () => {
    const response = await request(createApp(errorMiddleware)).get('/invalid-status');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      message: 'Internal server error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  it('returns the standard contract for missing routes', async () => {
    const app = express();
    app.use(notFoundMiddleware);
    app.use(errorMiddleware);

    const response = await request(app).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      message: 'Route not found: GET /missing',
      code: 'NOT_FOUND',
    });
  });

  it('maps provider failures to specific gateway codes', async () => {
    const app = createApp(errorMiddleware);

    const badGateway = await request(app).get('/bad-gateway');
    expect(badGateway.status).toBe(502);
    expect(badGateway.body).toEqual({
      success: false,
      message: 'External provider failed',
      code: 'BAD_GATEWAY',
    });

    const gatewayTimeout = await request(app).get('/gateway-timeout');
    expect(gatewayTimeout.status).toBe(504);
    expect(gatewayTimeout.body).toEqual({
      success: false,
      message: 'External provider timed out',
      code: 'GATEWAY_TIMEOUT',
    });
  });

  it('does not expose statusCode or stack traces', async () => {
    const response = await request(createApp(errorMiddleware)).get('/known-error');

    expect(response.body).not.toHaveProperty('statusCode');
    expect(response.body).not.toHaveProperty('stack');
  });

  it('maps Joi validation details to field-level errors', async () => {
    const schema = {
      validate: () => ({
        error: {
          details: [
            {
              path: ['isbn'],
              message: '"isbn" is required',
            },
          ],
        },
      }),
    };
    const app = express();
    app.use(express.json());
    app.post('/books', validateMiddleware(schema), (_request, response) => {
      response.status(200).json({ success: true });
    });
    app.use(errorMiddleware);

    const response = await request(app).post('/books').send({});

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'isbn', message: 'is required' }],
    });
  });
});
