// Joi validation schemas for the Integrations module (B8).
// Source: npm package "joi". Task: shared dependency, must already be in package.json. Not a team module.
const Joi = require('joi');

const verifyStudentQuery = Joi.object({
  reg_no: Joi.string().trim().pattern(/^[A-Za-z0-9/-]{3,30}$/).required()
});

const isbnParams = Joi.object({
  isbn: Joi.string()
    .trim()
    .pattern(/^(?:\d[- ]?){9}[\dXx]$|^(?:\d[- ]?){12}\d$/)
    .required()
});

const initiateHeaders = Joi.object({
  'idempotency-key': Joi.string().trim().pattern(/^[A-Za-z0-9_-]{8,64}$/)
}).unknown(true);

const initiatePaymentBody = Joi.object({
  fine_id: Joi.number().integer().min(1).required(),
  phone: Joi.string().pattern(/^(\+?254|0)?[71]\d{8}$/)
});

const callbackParams = Joi.object({
  callbackToken: Joi.string().pattern(/^[A-Za-z0-9_-]{32,128}$/).required()
});

const callbackItem = Joi.object({
  Name: Joi.string().required(),
  Value: Joi.alternatives(Joi.string(), Joi.number())
}).unknown(true);

const stkCallback = Joi.object({
  MerchantRequestID: Joi.string().max(64).required(),
  CheckoutRequestID: Joi.string().max(64).required(),
  ResultCode: Joi.number().integer().required(),
  ResultDesc: Joi.string().allow('').required(),
  CallbackMetadata: Joi.when('ResultCode', {
    is: 0,
    then: Joi.object({ Item: Joi.array().items(callbackItem).min(1).required() }).unknown(true).required(),
    otherwise: Joi.object({ Item: Joi.array().items(callbackItem) }).unknown(true)
  })
}).unknown(true);

const callbackBody = Joi.object({
  Body: Joi.object({ stkCallback: stkCallback.required() }).unknown(true).required()
}).unknown(true);

const statusParams = Joi.object({
  checkout_request_id: Joi.string().max(64).required()
});

const statusQuery = Joi.object({
  refresh: Joi.boolean().default(false)
});

module.exports = {
  verifyStudentQuery,
  isbnParams,
  initiateHeaders,
  initiatePaymentBody,
  callbackParams,
  callbackBody,
  statusParams,
  statusQuery
};