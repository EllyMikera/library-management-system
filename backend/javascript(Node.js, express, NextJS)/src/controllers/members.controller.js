const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');
const membersService = require('../services/members.service');
const { memberIdParams, listMembersQuery } = require('../schemas/members.schema');

// Handles HTTP requests for the members module and delegates work to its service.

// The shared validate middleware only checks the request body, so path and query values are
// checked here with the same Joi schemas and the same 422 error shape.
function validateInput(schema, input) {
  const { error, value } = schema.validate(input, { abortEarly: false, stripUnknown: true });
  if (error) {
    const errors = error.details.map((detail) => ({
      field: detail.path.join('.') || 'input',
      message: detail.message.replace(/^"[^"]+" /, ''),
    }));
    throw new ApiError(422, 'Validation failed', errors);
  }
  return value;
}

const memberIdOf = (request) => validateInput(memberIdParams, request.params).member_id;

const list = asyncHandler(async (request, response) => {
  const query = validateInput(listMembersQuery, request.query);
  const { members, meta } = await membersService.listMembers({ page: query.page, limit: query.limit });
  response.status(200).json(ApiResponse.paginated(members, meta, 'Members retrieved successfully'));
});

const getOne = asyncHandler(async (request, response) => {
  const member = await membersService.getMember(request.user, memberIdOf(request));
  response.status(200).json(ApiResponse.success(member, 'Member retrieved successfully'));
});

const register = asyncHandler(async (request, response) => {
  const member = await membersService.registerMember(request.body);
  response.location(`/v1/members/${member.id}`);
  response.status(201).json(ApiResponse.success(member, 'Member registered successfully'));
});

const update = asyncHandler(async (request, response) => {
  const member = await membersService.updateMember(request.user, memberIdOf(request), request.body);
  response.status(200).json(ApiResponse.success(member, 'Member updated successfully'));
});

const deactivate = asyncHandler(async (request, response) => {
  const member = await membersService.deactivateMember(memberIdOf(request));
  response.status(200).json(ApiResponse.success(member, 'Member deactivated successfully'));
});

module.exports = { list, getOne, register, update, deactivate };
