const Joi = require('joi');

// Joi validation rules for the reservations module (request body, URL params, query values).
// Property names use snake_case, as required by the team standards.

const RESERVATION_STATUSES = ['waiting', 'ready', 'fulfilled', 'cancelled', 'expired'];

// POST /reservations - the member comes from the JWT, so only the book is sent.
const createReservationBody = Joi.object({
  book_id: Joi.number().integer().positive().required().messages({
    'any.required': 'book_id is required',
    'number.base': 'book_id must be a number',
    'number.positive': 'book_id must be a positive whole number',
  }),
});

// GET /reservations - optional filter and paging.
const listReservationsQuery = Joi.object({
  status: Joi.string()
    .valid(...RESERVATION_STATUSES)
    .messages({ 'any.only': `status must be one of: ${RESERVATION_STATUSES.join(', ')}` }),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
});

// GET and DELETE /reservations/{reservation_id}
const reservationIdParams = Joi.object({
  reservation_id: Joi.number().integer().positive().required().messages({
    'number.base': 'reservation_id must be a number',
    'number.positive': 'reservation_id must be a positive whole number',
  }),
});

module.exports = {
  RESERVATION_STATUSES,
  createReservationBody,
  listReservationsQuery,
  reservationIdParams,
};