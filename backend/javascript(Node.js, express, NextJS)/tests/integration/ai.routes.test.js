const express = require('express');
const request = require('supertest');

const aiService = require('../../src/services/ai.service');
const ApiError = require('../../src/utils/ApiError');
const errorMiddleware = require('../../src/middlewares/error.middleware');

jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
  end: jest.fn(),
}));

jest.mock('../../src/services/ai.service', () => ({
  getRecommendations: jest.fn(),
  searchBooks: jest.fn(),
  forecastDemand: jest.fn(),
  categorizeBook: jest.fn(),
  chatWithLibrary: jest.fn(),
}));

jest.mock('../../src/middlewares/auth.middleware', () => ({
  authenticate: (request, _response, next) => {
    const role = request.headers['x-test-role'] || 'staff';
    const memberId = Number(request.headers['x-test-member'] || 1);
    request.user = { id: memberId, member_id: memberId, memberId, role };
    next();
  },
}));

const aiRoutes = require('../../src/routes/ai.routes');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/v1/ai', aiRoutes);
  app.use(errorMiddleware);
  return app;
}

describe('AI routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns recommendations with the standard success envelope', async () => {
    aiService.getRecommendations.mockResolvedValue({
      member_id: 1,
      recommendations: [{ book_id: 10, title: 'A Book' }],
    });

    const response = await request(createApp())
      .get('/v1/ai/recommendations/1')
      .query({ limit: 2 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Book recommendations retrieved successfully',
      data: {
        member_id: 1,
        recommendations: [{ book_id: 10, title: 'A Book' }],
      },
    });
    expect(aiService.getRecommendations).toHaveBeenCalledWith(1, 2);
  });

  it('returns a standard 404 for a nonexistent member', async () => {
    aiService.getRecommendations.mockRejectedValue(
      new ApiError(404, 'Member not found')
    );

    const response = await request(createApp()).get(
      '/v1/ai/recommendations/999'
    );

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      message: 'Member not found',
      code: 'NOT_FOUND',
    });
  });

  it('allows a student to read their own recommendations', async () => {
    aiService.getRecommendations.mockResolvedValue({
      member_id: 1,
      recommendations: [],
    });

    const response = await request(createApp())
      .get('/v1/ai/recommendations/1')
      .set('x-test-role', 'student')
      .set('x-test-member', '1');

    expect(response.status).toBe(200);
    expect(aiService.getRecommendations).toHaveBeenCalledWith(1, 10);
  });

  it("forbids a student from reading another member's recommendations", async () => {
    const response = await request(createApp())
      .get('/v1/ai/recommendations/2')
      .set('x-test-role', 'student')
      .set('x-test-member', '1');

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('You can only view your own recommendations');
    expect(aiService.getRecommendations).not.toHaveBeenCalled();
  });

  it('requires the staff role for demand forecasting', async () => {
    const response = await request(createApp())
      .get('/v1/ai/forecast/demand')
      .set('x-test-role', 'student');

    expect(response.status).toBe(403);
    expect(aiService.forecastDemand).not.toHaveBeenCalled();
  });

  it('requires the staff role for book categorization', async () => {
    const response = await request(createApp())
      .post('/v1/ai/categorize')
      .set('x-test-role', 'student')
      .send({
        title: 'Programming Basics',
        description: 'An introduction to programming fundamentals.',
      });

    expect(response.status).toBe(403);
    expect(aiService.categorizeBook).not.toHaveBeenCalled();
  });

  it('returns paginated search results', async () => {
    aiService.searchBooks.mockResolvedValue({
      books: [{ book_id: 10, title: 'A Book' }],
      meta: { page: 2, limit: 1, total: 2, total_pages: 2 },
    });

    const response = await request(createApp())
      .get('/v1/ai/search')
      .query({ query: 'A Book', page: 2, limit: 1 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Books retrieved successfully',
      data: [{ book_id: 10, title: 'A Book' }],
      meta: { page: 2, limit: 1, total: 2, total_pages: 2 },
    });
    expect(aiService.searchBooks).toHaveBeenCalledWith({
      query: 'A Book',
      categoryId: undefined,
      page: 2,
      limit: 1,
    });
  });

  it('returns a demand forecast', async () => {
    aiService.forecastDemand.mockResolvedValue({
      category_id: null,
      forecast_days: 30,
      forecasted_borrowings: 12,
      average_daily_borrowings: 0.4,
      trend: 'stable',
      historical_data: [],
    });

    const response = await request(createApp()).get(
      '/v1/ai/forecast/demand'
    );

    expect(response.status).toBe(200);
    expect(response.body.data.forecast_days).toBe(30);
  });

  it('returns a category suggestion', async () => {
    aiService.categorizeBook.mockResolvedValue({
      category_id: 1,
      category_name: 'Computer Science',
      confidence: 0.95,
      reason: 'The book covers programming.',
    });

    const response = await request(createApp())
      .post('/v1/ai/categorize')
      .send({
        title: 'Programming Basics',
        description: 'An introduction to programming fundamentals.',
      });

    expect(response.status).toBe(200);
    expect(response.body.data.category_id).toBe(1);
  });

  it('returns a chatbot response', async () => {
    aiService.chatWithLibrary.mockResolvedValue({
      conversation_id: null,
      message: 'Hello from the library assistant.',
    });

    const response = await request(createApp())
      .post('/v1/ai/chat')
      .send({ message: 'Hello' });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      conversation_id: null,
      message: 'Hello from the library assistant.',
    });
  });

  it('returns validation errors for missing search parameters', async () => {
    const response = await request(createApp()).get('/v1/ai/search');

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      success: false,
      message: 'Validation failed',
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'query', message: 'is required' }],
    });
  });

  it('rejects invalid recommendation IDs', async () => {
    const response = await request(createApp()).get(
      '/v1/ai/recommendations/not-a-number'
    );

    expect(response.status).toBe(422);
    expect(response.body.errors[0].field).toBe('member_id');
  });

  it('rejects unexpected request properties', async () => {
    const response = await request(createApp())
      .post('/v1/ai/chat')
      .send({ message: 'Hello', unexpected: true });

    expect(response.status).toBe(422);
    expect(response.body.errors[0].field).toBe('unexpected');
  });

  it('rejects invalid forecast periods', async () => {
    const response = await request(createApp())
      .get('/v1/ai/forecast/demand')
      .query({ forecast_days: 2 });

    expect(response.status).toBe(422);
    expect(response.body.errors[0].field).toBe('forecast_days');
  });

  it('rejects invalid categorization requests', async () => {
    const response = await request(createApp())
      .post('/v1/ai/categorize')
      .send({ title: 'A title', description: 'short' });

    expect(response.status).toBe(422);
    expect(response.body.errors).toEqual([
      {
        field: 'description',
        message: 'length must be at least 10 characters long',
      },
    ]);
  });
});
