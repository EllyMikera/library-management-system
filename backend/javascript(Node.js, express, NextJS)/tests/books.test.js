process.env.JWT_SECRET = 'books-test-secret-with-more-than-32-bytes';

jest.mock('../src/repositories/auth.repository', () => ({
  findPrincipalById: jest.fn(),
}));

jest.mock('../src/repositories/books.repository', () => ({
  list: jest.fn(),
  findById: jest.fn(),
  findByIsbn: jest.fn(),
  categoryExists: jest.fn(),
  countMissingAuthors: jest.fn(),
  countActiveLoans: jest.fn(),
  countAllLoans: jest.fn(),
  countReservations: jest.fn(),
  create: jest.fn(),
  replace: jest.fn(),
  update: jest.fn(),
  remove: jest.fn(),
}));

const request = require('supertest');
const app = require('../src/app');
const authRepository = require('../src/repositories/auth.repository');
const booksRepository = require('../src/repositories/books.repository');
const environment = require('../src/config/environment');
const { createAuthToken } = require('../src/utils/token.utils');

const staffToken = createAuthToken(1, 'staff');
const studentToken = createAuthToken(2, 'student');

beforeEach(() => {
  jest.resetAllMocks();
  authRepository.findPrincipalById.mockImplementation(async (memberId) => ({
    member_id: memberId,
    is_active: true,
    account_role: memberId === 1 ? 'staff' : 'student',
  }));
  booksRepository.list.mockResolvedValue({
    rows: [{ id: 1, title: 'Things Fall Apart' }],
    total: 1,
  });
});

afterAll(() => {
  environment.jwt.secret = process.env.JWT_SECRET;
});

describe('Books API contract', () => {
  test('uses current JWT claims and returns the standard list envelope', async () => {
    const response = await request(app)
      .get('/v1/books')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      data: [{ id: 1, title: 'Things Fall Apart' }],
      meta: { page: 1, limit: 20, total: 1 },
    });
  });

  test('rejects a student write with the current authorization middleware', async () => {
    const response = await request(app)
      .post('/v1/books')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ title: 'New Book' });

    expect(response.status).toBe(403);
    expect(booksRepository.create).not.toHaveBeenCalled();
  });

  test('uses the shared 422 validation response for an invalid page', async () => {
    const response = await request(app)
      .get('/v1/books?page=0')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({
      success: false,
      code: 'VALIDATION_FAILED',
    });
    expect(booksRepository.list).not.toHaveBeenCalled();
  });

  test('returns an enveloped book detail for a valid positive ID', async () => {
    booksRepository.findById.mockResolvedValue({
      id: 1,
      title: 'Things Fall Apart',
    });

    const response = await request(app)
      .get('/v1/books/1')
      .set('Authorization', `Bearer ${studentToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      success: true,
      data: { id: 1, title: 'Things Fall Apart' },
    });
    expect(booksRepository.findById).toHaveBeenCalledWith(1);
  });
});
