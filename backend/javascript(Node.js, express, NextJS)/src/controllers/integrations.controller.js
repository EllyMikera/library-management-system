const ApiResponse = require('../utils/ApiResponse');

// Shared async wrapper that forwards rejected promises to the error middleware.
// Source: src/utils/asyncHandler.js. Task: shared utility (group leader).
// ASSUMPTION: `module.exports = asyncHandler`, where asyncHandler(fn) returns (req, res, next) => ... If it exports { asyncHandler }, change this line only.
const asyncHandler = require('../utils/asyncHandler');

const integrationsService = require('../services/integrations.service');

// Query, params and headers come from req.validated (local validateParts).
// Bodies come from req.body, which the shared validate.middleware replaces with the cleaned value.

exports.verifyStudentEnrollment = asyncHandler(async (req, res) => {
  const result = await integrationsService.verifyStudentEnrollment(req.validated.query.reg_no);
  res.status(200).json(ApiResponse.success(result, 'Student verification completed successfully'));
});

exports.lookupBookByIsbn = asyncHandler(async (req, res) => {
  const result = await integrationsService.lookupBookByIsbn(req.validated.params.isbn);
  res.status(200).json(ApiResponse.success(result, 'Book details retrieved successfully'));
});

// req.user is set by B6's authenticate middleware (ASSUMPTION: see routes file).
exports.initiateMpesaPayment = asyncHandler(async (req, res) => {
  const result = await integrationsService.initiateMpesaPayment(
    req.body,
    req.user,
    req.validated.headers['idempotency-key']
  );
  res.status(202).json(ApiResponse.success(result, 'M-Pesa payment request sent'));
});

exports.receiveMpesaCallback = asyncHandler(async (req, res) => {
  await integrationsService.handleMpesaCallback(req.validated.params.callbackToken, req.body);
  res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });
});

exports.getMpesaPaymentStatus = asyncHandler(async (req, res) => {
  const result = await integrationsService.getMpesaPaymentStatus(
    req.validated.params.checkout_request_id,
    req.validated.query.refresh,
    req.user
  );
  res.status(200).json(ApiResponse.success(result, 'Payment status retrieved successfully'));
});