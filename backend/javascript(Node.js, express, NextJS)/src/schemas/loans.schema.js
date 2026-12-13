const Joi = require('joi');

const loanIdParam = Joi.object({
  loanId: Joi.number().integer().positive().required(),
});

const createLoan = Joi.object({
  book_id: Joi.number().integer().positive().required(),
  member_id: Joi.number().integer().positive(),
});

const listQuery = Joi.object({
  member_id: Joi.number().integer().positive(),
  status: Joi.string().valid('active', 'overdue', 'returned'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

module.exports = { loanIdParam, createLoan, listQuery };
