jest.mock('../../src/repositories/books.repository', () => ({
  list: jest.fn(), findById: jest.fn(), findByIsbn: jest.fn(), categoryExists: jest.fn(),
  countMissingAuthors: jest.fn(), countActiveLoans: jest.fn(), countAllLoans: jest.fn(),
  countReservations: jest.fn(),
  create: jest.fn(), replace: jest.fn(), update: jest.fn(), remove: jest.fn(),
}));

const repo = require('../../src/repositories/books.repository');
const service = require('../../src/services/books.service');

const book = { id: 1, isbn: '111', title: 'T', total_copies: 5, available_copies: 3 };

beforeEach(() => jest.resetAllMocks());

test('get throws 404 when the book does not exist', async () => {
  repo.findById.mockResolvedValue(null);
  await expect(service.get(9)).rejects.toMatchObject({ statusCode: 404 });
});

test('create rejects a duplicate ISBN with 409', async () => {
  repo.findByIsbn.mockResolvedValue({ id: 2, isbn: '111' });
  await expect(service.create({ isbn: '111', title: 'T', total_copies: 1 }))
    .rejects.toMatchObject({ statusCode: 409 });
  expect(repo.create).not.toHaveBeenCalled();
});

test('create translates a database ISBN uniqueness race to 409', async () => {
  repo.findByIsbn.mockResolvedValue(null);
  repo.create.mockRejectedValue(Object.assign(
    new Error("Duplicate entry '9780000000001' for key 'books.uq_books_isbn'"),
    { code: 'ER_DUP_ENTRY' }
  ));

  await expect(service.create({ isbn: '9780000000001', title: 'T' }))
    .rejects.toMatchObject({
      statusCode: 409,
      message: 'A book with this ISBN already exists',
    });
});

test('create rejects an unknown category with 422', async () => {
  repo.findByIsbn.mockResolvedValue(null);
  repo.categoryExists.mockResolvedValue(false);
  await expect(service.create({ title: 'T', category_id: 99 }))
    .rejects.toMatchObject({ statusCode: 422 });
});

test('create rejects unknown authors with 422', async () => {
  repo.countMissingAuthors.mockResolvedValue(1);
  await expect(service.create({ title: 'T', author_ids: [1, 2] }))
    .rejects.toMatchObject({ statusCode: 422 });
});

test('update refuses total_copies below active loans (422)', async () => {
  repo.findById.mockResolvedValue(book);
  repo.countActiveLoans.mockResolvedValue(2);
  await expect(service.update(1, { total_copies: 1 }))
    .rejects.toMatchObject({ statusCode: 422 });
  expect(repo.update).not.toHaveBeenCalled();
});

test('update allows total_copies that covers active loans', async () => {
  repo.findById.mockResolvedValue(book);
  repo.countActiveLoans.mockResolvedValue(2);
  repo.update.mockResolvedValue({ ...book, total_copies: 10 });
  await service.update(1, { total_copies: 10 });
  expect(repo.update).toHaveBeenCalledWith(1, { total_copies: 10 });
});

test('remove refuses when the book has loan records (409)', async () => {
  repo.findById.mockResolvedValue(book);
  repo.countAllLoans.mockResolvedValue(1);
  await expect(service.remove(1)).rejects.toMatchObject({ statusCode: 409 });
  expect(repo.remove).not.toHaveBeenCalled();
});

test('remove refuses when the book has reservation records (409)', async () => {
  repo.findById.mockResolvedValue(book);
  repo.countAllLoans.mockResolvedValue(0);
  repo.countReservations.mockResolvedValue(1);
  await expect(service.remove(1)).rejects.toMatchObject({
    statusCode: 409,
    message: 'Book has reservation records and cannot be removed',
  });
  expect(repo.remove).not.toHaveBeenCalled();
});

test('remove deletes a book with no loans or reservations', async () => {
  repo.findById.mockResolvedValue(book);
  repo.countAllLoans.mockResolvedValue(0);
  repo.countReservations.mockResolvedValue(0);
  await service.remove(1);
  expect(repo.remove).toHaveBeenCalledWith(1);
});

test('list applies defaults and builds meta', async () => {
  repo.list.mockResolvedValue({ rows: [book], total: 41 });
  const { meta } = await service.list({});
  expect(meta).toEqual({ page: 1, limit: 20, total: 41, total_pages: 3 });
});
