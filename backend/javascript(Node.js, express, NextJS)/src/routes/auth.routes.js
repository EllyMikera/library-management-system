const express = require('express');
const authController = require('../controllers/auth.controller');
const validate = require('../middlewares/validate.middleware');
const { loginBody } = require('../schemas/auth.schema');

// Defines authentication API routes and connects them to controllers.
const router = express.Router();

router.post('/login', validate(loginBody, 400), authController.login);

module.exports = router;
