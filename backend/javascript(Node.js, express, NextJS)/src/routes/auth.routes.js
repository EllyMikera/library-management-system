const express = require('express');
const authController = require('../controllers/auth.controller');
const validate = require('../middlewares/validate.middleware');
const { createLoginRateLimiter } = require('../middlewares/login-rate-limit.middleware');
const { loginBody } = require('../schemas/auth.schema');

// Defines authentication API routes and connects them to controllers.
const router = express.Router();
const loginRateLimiter = createLoginRateLimiter();

router.post('/login', loginRateLimiter, validate(loginBody), authController.login);

module.exports = router;
