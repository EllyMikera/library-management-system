jest.mock('../../src/repositories/loans.repository');

const repo = require('../../src/repositories/loans.repository');
const service = require('../../src/services/loans.service');

describe('Loans service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('lists loans with pagination metadata', async () => {
    repo.list.mockResolvedValue({ rows: [{ id: 1 }], total: 1 });

    const result = await service.list({ page: 1, limit: 20 });

    expect(result.rows).toHaveLength(1);
    expect(result.meta.total).toBe(1);
    expect(result.meta.total_pages).toBe(1);
  });

  test('returns a loan by ID', async () => {
    repo.findById.mockResolvedValue({ id: 5, member_id: 2 });

    const result = await service.get(5, 2);

    expect(result.id).toBe(5);
  });

  test('prevents members from viewing another member loan', async () => {
    repo.findById.mockResolvedValue({ id: 5, member_id: 99 });

    await expect(service.get(5, 2)).rejects.toThrow('Loan not found');
  });

  test('returns 404 when a loan does not exist', async () => {
    repo.findById.mockResolvedValue(null);

    await expect(service.get(999)).rejects.toThrow('Loan not found');
  });

  test('creates a loan with a due date', async () => {
    repo.create.mockResolvedValue({ id: 10, book_id: 3, member_id: 2 });

    const result = await service.borrow({ book_id: 3, member_id: 2 });

    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: 3,
        memberId: 2,
        dueDate: expect.any(String),
      })
    );
    expect(result.id).toBe(10);
  });

  test('rejects borrowing without a member ID', async () => {
    await expect(service.borrow({ book_id: 3 })).rejects.toThrow(
      'book_id and member_id are required'
    );
  });

  test('returns an active loan', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 2,
      returned_at: null,
    });
    repo.returnLoan.mockResolvedValue({ id: 5, returned_at: new Date() });

    const result = await service.returnLoan(5, 2);

    expect(repo.returnLoan).toHaveBeenCalledWith(5);
    expect(result.id).toBe(5);
  });

  test('rejects returning an already returned loan', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 2,
      returned_at: new Date(),
    });

    await expect(service.returnLoan(5, 2)).rejects.toThrow(
      'This loan has already been returned'
    );
  });

  test('renews an eligible loan', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 2,
      returned_at: null,
      renewal_count: 0,
    });
    repo.renew.mockResolvedValue({ id: 5, renewal_count: 1 });

    const result = await service.renew(5, 2);

    expect(repo.renew).toHaveBeenCalledWith({
      loanId: 5,
      maxRenewals: 2,
      loanPeriodDays: 14,
    });
    expect(result.renewal_count).toBe(1);
  });

  test('rejects renewal after the maximum renewal count', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 2,
      returned_at: null,
      renewal_count: 2,
    });

    await expect(service.renew(5, 2)).rejects.toThrow(
      'Maximum loan renewal count reached'
    );
    expect(repo.renew).not.toHaveBeenCalled();
  });
});
