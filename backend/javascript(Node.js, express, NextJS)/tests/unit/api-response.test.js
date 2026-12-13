const ApiResponse = require('../../src/utils/ApiResponse');

describe('ApiResponse', () => {
  it('creates a standard successful response', () => {
    const response = new ApiResponse(200, { id: 1 }, 'Book retrieved successfully');

    expect(response).toEqual({
      success: true,
      message: 'Book retrieved successfully',
      data: { id: 1 },
    });
  });

  it('creates a paginated successful response', () => {
    const meta = {
      page: 1,
      limit: 10,
      total: 45,
      total_pages: 5,
    };
    const response = ApiResponse.paginated([], meta, 'Books retrieved successfully');

    expect(response).toEqual({
      success: true,
      message: 'Books retrieved successfully',
      data: [],
      meta,
    });
  });

  it('creates an error response with validation errors', () => {
    const errors = [{ field: 'isbn', message: 'ISBN is required' }];
    const response = ApiResponse.error('Validation failed', errors, 'VALIDATION_FAILED');

    expect(response).toEqual({
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_FAILED',
      errors,
    });
  });

  it('creates an error response without validation errors', () => {
    expect(ApiResponse.error('Not found')).toEqual({
      success: false,
      message: 'Not found',
    });
  });

  it('omits meta from non-paginated responses', () => {
    const response = ApiResponse.success({ id: 1 });

    expect(response).not.toHaveProperty('meta');
  });

  it('omits errors when validation errors are absent', () => {
    const response = ApiResponse.error('Unauthorized', []);

    expect(response).not.toHaveProperty('errors');
  });
});
