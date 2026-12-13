
const aiService = require('../services/ai.service');
const ApiError = require('../utils/ApiError');
const ApiResponse = require('../utils/ApiResponse');

// 1. Book recommendations
async function getRecommendations(request, response, next) {
  try {
    const params = response.locals.params || request.params;
    const query = response.locals.query || request.query;
    const memberId = Number(params.member_id);
    const limit = Number(query.limit || 10);

    const requester = request.user || {};
    const requesterRole = String(requester.role || '').toLowerCase();
    const requesterId = Number(
      requester.member_id !== undefined ? requester.member_id : requester.id
    );

    if (requesterRole !== 'staff' && requesterId !== memberId) {
      throw new ApiError(403, 'You can only view your own recommendations');
    }

    const data = await aiService.getRecommendations(memberId, limit);

    return response.status(200).json(
      ApiResponse.success(data, 'Book recommendations retrieved successfully')
    );
  } catch (error) {
    return next(error);
  }
}
 
// 2. Intelligent book search
async function searchBooks(request, response, next) {
  try {
    const {
      query,
      category_id: categoryId,
      page = 1,
      limit = 10,
    } = response.locals.query || request.query;

    const data = await aiService.searchBooks({
      query,
      categoryId: categoryId ? Number(categoryId) : undefined,
      page: Number(page),
      limit: Number(limit),
    });

    return response.status(200).json(
      ApiResponse.paginated(
        data.books,
        data.meta,
        'Books retrieved successfully'
      )
    );
  } catch (error) {
    return next(error);
  }
}

// 3. Demand forecasting
async function forecastDemand(request, response, next) {
  try {
    const query = response.locals.query || request.query;
    const categoryId = query.category_id
      ? Number(query.category_id)
      : undefined;

    const forecastDays = Number(query.forecast_days || 30);

    const data = await aiService.forecastDemand(
      categoryId,
      forecastDays
    );

    return response.status(200).json(
      ApiResponse.success(data, 'Book demand forecast generated successfully')
    );
  } catch (error) {
    return next(error);
  }
}

// 4. Automatic book categorization
async function categorizeBook(request, response, next) {
  try {
    const data = await aiService.categorizeBook(request.body);

    return response.status(200).json(
      ApiResponse.success(data, 'Book category suggested successfully')
    );
  } catch (error) {
    return next(error);
  }
}

// 5. Library chatbot
async function chatWithLibrary(request, response, next) {
  try {
    const { message, conversation_id: conversationId = null } = request.body;

    const data = await aiService.chatWithLibrary(
      message,
      conversationId
    );

    return response.status(200).json(
      ApiResponse.success(data, 'Library assistant responded successfully')
    );
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getRecommendations,
  searchBooks,
  forecastDemand,
  categorizeBook,
  chatWithLibrary,
};
