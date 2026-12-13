const asyncHandler = require('../utils/asyncHandler');
const authService = require('../services/auth.service');

// Handles HTTP requests for authentication and delegates work to its service.
const login = asyncHandler(async (request, response) => {
  const credentials = await authService.login(request.body);
  response.status(200).json(credentials);
});

module.exports = { login };
