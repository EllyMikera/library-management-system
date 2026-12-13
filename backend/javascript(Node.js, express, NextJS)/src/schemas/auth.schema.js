const Joi = require('joi');

// Defines Joi validation schemas for authentication requests.
const loginBody = Joi.object({
  email: Joi.string().trim().email().max(255).required(),
  password: Joi.string().min(1).max(72).required(),
});

module.exports = { loginBody };
