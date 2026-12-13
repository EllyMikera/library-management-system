const express = require('express');
const request = require('supertest');

const ApiError = require('../../src/utils/ApiError');
const errorMiddleware = require('../../src/middlewares/error.middleware');
const integrationsService = require('../../src/services/integrations.service');
const integrationsRoutes = require('../../src/routes/integrations.routes');
const actualIntegrationsService = jest.requireActual(
  '../../src/services/integrations.service'
);
const environment = require('../../src/config/environment');

// The service is replaced with a fake, so these tests never touch the database
// or the external providers.
jest.mock('../../src/services/integrations.service', () => ({
  verifyStudentEnrollment: jest.fn(),
  lookupBookByIsbn: jest.fn(),
  initiateMpesaPayment: jest.fn(),
  handleMpesaCallback: jest.fn(),
  getMpesaPaymentStatus: jest.fn(),
}));

// Pretend authentication has already run; require a user only where the route
// itself uses authenticate.
jest.mock('../../src/middlewares/auth.middleware', () => {
  const LocalApiError = require('../../src/utils/ApiError');
  return {
    authenticate: (req, _res, next) =>
      req.user ? next() : next(new LocalApiError(401, 'Authentication required')),
  };
});

const student = { memberId: 7, role: 'student' };
const staff = { memberId: 1, role: 'staff' };

function buildApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (user) req.user = user;
    next();
  });
  app.use('/v1/integrations', integrationsRoutes);
  app.use(errorMiddleware);
  return app;
}

const studentVerification = {
  reg_no: 'KU/ST/2024/001',
  enrolled: true,
  full_name: 'Amina N. W.',
  member_type: 'student',
  enrollment_status: 'active',
  is_eligible_to_borrow: true,
  ineligibility_reason: null,
};

const payment = {
  checkout_request_id: 'ws_CO_1',
  merchant_request_id: '29115-1',
  fine_id: 12,
  amount: 30,
  status: 'pending',
  customer_message: 'Success. Request accepted for processing',
};

describe('integrations routes', () => {
  const originalPublicBaseUrl = environment.publicBaseUrl;
  const originalCallbackToken = environment.mpesa.callbackToken;

  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterAll(() => {
    environment.publicBaseUrl = originalPublicBaseUrl;
    environment.mpesa.callbackToken = originalCallbackToken;
  });

  it('generates a callback URL that reaches the mounted callback route', async () => {
    environment.publicBaseUrl = 'https://library.example.ac.ke/';
    environment.mpesa.callbackToken = 'test-callback-token-that-is-long-enough';

    const callbackUrl = new URL(actualIntegrationsService.buildCallbackUrl());
    const expectedPath =
      `/v1/integrations/payments/mpesa/callback/` +
      environment.mpesa.callbackToken;

    expect(callbackUrl.pathname).toBe(expectedPath);

    integrationsService.handleMpesaCallback.mockResolvedValue(undefined);
    const response = await request(buildApp())
      .post(callbackUrl.pathname)
      .send({
        Body: {
          stkCallback: {
            MerchantRequestID: '29115-1',
            CheckoutRequestID: 'ws_CO_1',
            ResultCode: 1032,
            ResultDesc: 'Request cancelled by user',
          },
        },
      });

    expect(response.status).toBe(200);
    expect(integrationsService.handleMpesaCallback).toHaveBeenCalledWith(
      environment.mpesa.callbackToken,
      expect.any(Object)
    );
  });

  describe('GET /v1/integrations/external/students/verify', () => {
    it('accepts the snake_case reg_no query and returns snake_case data', async () => {
      integrationsService.verifyStudentEnrollment.mockResolvedValue(
        studentVerification
      );

      const response = await request(buildApp()).get(
        '/v1/integrations/external/students/verify?reg_no=KU%2FST%2F2024%2F001'
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        message: 'Student verification completed successfully',
        data: studentVerification,
      });
      expect(integrationsService.verifyStudentEnrollment).toHaveBeenCalledWith(
        'KU/ST/2024/001'
      );
    });

    it('rejects the retired camelCase regNo query with 422', async () => {
      const response = await request(buildApp()).get(
        '/v1/integrations/external/students/verify?regNo=KU%2FST%2F2024%2F001'
      );

      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('reg_no');
      expect(integrationsService.verifyStudentEnrollment).not.toHaveBeenCalled();
    });
  });

  describe('GET /v1/integrations/external/isbn/:isbn', () => {
    it('requires the staff role', async () => {
      integrationsService.lookupBookByIsbn.mockResolvedValue({
        isbn: '9780136042594',
        title: 'Artificial Intelligence',
      });

      const response = await request(buildApp(staff)).get(
        '/v1/integrations/external/isbn/9780136042594'
      );

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Book details retrieved successfully');
    });

    it('forbids students from using the lookup', async () => {
      const response = await request(buildApp(student)).get(
        '/v1/integrations/external/isbn/9780136042594'
      );

      expect(response.status).toBe(403);
      expect(integrationsService.lookupBookByIsbn).not.toHaveBeenCalled();
    });
  });

  describe('POST /v1/integrations/payments/mpesa/initiate', () => {
    it('accepts fine_id and passes the idempotency key to the service', async () => {
      integrationsService.initiateMpesaPayment.mockResolvedValue(payment);

      const response = await request(buildApp(student))
        .post('/v1/integrations/payments/mpesa/initiate')
        .set('Idempotency-Key', 'abcdefgh')
        .send({ fine_id: 12, phone: '254700000101' });

      expect(response.status).toBe(202);
      expect(response.body.data).toEqual(payment);
      expect(integrationsService.initiateMpesaPayment).toHaveBeenCalledWith(
        { fine_id: 12, phone: '254700000101' },
        student,
        'abcdefgh'
      );
    });

    it('rejects the retired camelCase fineId with 422', async () => {
      const response = await request(buildApp(student))
        .post('/v1/integrations/payments/mpesa/initiate')
        .send({ fineId: 12 });

      expect(response.status).toBe(422);
      expect(response.body.errors[0].field).toBe('fine_id');
      expect(integrationsService.initiateMpesaPayment).not.toHaveBeenCalled();
    });
  });

  describe('GET /v1/integrations/payments/mpesa/status/:checkout_request_id', () => {
    it('returns the payment status keyed by checkout_request_id', async () => {
      const status = {
        checkout_request_id: 'ws_CO_1',
        fine_id: 12,
        amount: 30,
        status: 'paid',
        mpesa_receipt: 'QJK1ABC234',
        result_code: 0,
        result_desc: 'Success',
        initiated_at: '2026-12-13T10:00:00.000Z',
        completed_at: '2026-12-13T10:01:00.000Z',
      };
      integrationsService.getMpesaPaymentStatus.mockResolvedValue(status);

      const response = await request(buildApp(student)).get(
        '/v1/integrations/payments/mpesa/status/ws_CO_1'
      );

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual(status);
      expect(integrationsService.getMpesaPaymentStatus).toHaveBeenCalledWith(
        'ws_CO_1',
        false,
        student
      );
    });
  });

  describe('POST /v1/integrations/payments/mpesa/callback/:callbackToken', () => {
    const token = 'a'.repeat(40);

    it('acknowledges a valid Daraja callback', async () => {
      integrationsService.handleMpesaCallback.mockResolvedValue(undefined);

      const response = await request(buildApp())
        .post(`/v1/integrations/payments/mpesa/callback/${token}`)
        .send({
          Body: {
            stkCallback: {
              MerchantRequestID: '29115-1',
              CheckoutRequestID: 'ws_CO_1',
              ResultCode: 0,
              ResultDesc: 'Accepted',
              CallbackMetadata: {
                Item: [{ Name: 'MpesaReceiptNumber', Value: 'QJK1ABC234' }],
              },
            },
          },
        });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });
      expect(integrationsService.handleMpesaCallback).toHaveBeenCalledWith(
        token,
        expect.objectContaining({ Body: expect.any(Object) })
      );
    });

    it('rejects a malformed callback token before calling the service', async () => {
      const response = await request(buildApp())
        .post('/v1/integrations/payments/mpesa/callback/short')
        .send({ Body: { stkCallback: {} } });

      expect(response.status).toBe(422);
      expect(integrationsService.handleMpesaCallback).not.toHaveBeenCalled();
    });
  });

  it('passes gateway errors through in the standard error envelope', async () => {
    integrationsService.verifyStudentEnrollment.mockRejectedValue(
      new ApiError(502, 'ISBN provider returned an invalid response')
    );

    const response = await request(buildApp()).get(
      '/v1/integrations/external/students/verify?reg_no=KU%2FST%2F2024%2F001'
    );

    expect(response.status).toBe(502);
    expect(response.body).toEqual({
      success: false,
      message: 'ISBN provider returned an invalid response',
      code: 'BAD_GATEWAY',
    });
  });
});
