const Joi = require('joi');

// Joi validation for the members module. JSON properties use snake_case.
// The shared validate middleware strips unknown body fields, so a caller can never
// set id, is_active or a role: those values are simply dropped.

const PHONE_PATTERN = /^(\+?254|0)[17][0-9]{8}$/;

const memberIdParams = Joi.object({
  member_id: Joi.number().integer().min(1).required(),
});

const listMembersQuery = Joi.object({
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
});

const registerMemberBody = Joi.object({
  reg_no: Joi.string().trim().max(30).required(),
  full_name: Joi.string().trim().min(2).max(150).required(),
  email: Joi.string().trim().email().max(255).required(),
  phone: Joi.string().pattern(PHONE_PATTERN),
  member_type: Joi.string().valid('student', 'staff'),
  password: Joi.string().min(8).max(72),
});

const updateMemberBody = Joi.object({
  full_name: Joi.string().trim().min(2).max(150),
  email: Joi.string().trim().email().max(255),
  phone: Joi.string().pattern(PHONE_PATTERN),
}).min(1);

module.exports = { memberIdParams, listMembersQuery, registerMemberBody, updateMemberBody };
