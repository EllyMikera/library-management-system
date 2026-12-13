const Joi = require('joi');

const fineIdParam = Joi.object({
  fineId: Joi.number().integer().positive().required(),
});

const listQuery = Joi.object({
  member_id: Joi.number().integer().positive(),
  status: Joi.string().valid('unpaid', 'paid'),
  reason: Joi.string().valid('overdue', 'damage'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

module.exports = {
  fineIdParam,
  listQuery,
};
