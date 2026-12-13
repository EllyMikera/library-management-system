// Builds consistent API response payloads.
class ApiResponse {
  constructor(_statusCode, data, message = 'Success') {
    this.success = true;
    this.message = message;
    this.data = data;
  }

  static success(data, message = 'Success') {
    return new ApiResponse(undefined, data, message);
  }

  static paginated(data, meta, message = 'Success') {
    const response = ApiResponse.success(data, message);

    if (meta !== undefined) {
      response.meta = meta;
    }

    return response;
  }

  static error(message = 'Error', errors, code) {
    const response = {
      success: false,
      message,
      ...(code && { code }),
    };

    if (Array.isArray(errors) && errors.length > 0) {
      response.errors = errors;
    }

    return response;
  }
}

module.exports = ApiResponse;
