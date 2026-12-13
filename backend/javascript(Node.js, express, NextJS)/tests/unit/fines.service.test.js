jest.mock('../../src/repositories/fines.repository');

const repo = require('../../src/repositories/fines.repository');
const service = require('../../src/services/fines.service');

describe('Fines service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('lists fines with pagination metadata', async () => {
    repo.list.mockResolvedValue({
      rows: [{ id: 1, amount: 250 }],
      total: 1,
    });

    const result = await service.list({ page: 1, limit: 20 });

    expect(result.rows).toHaveLength(1);
    expect(result.meta).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      total_pages: 1,
    });
  });

  test('uses the authenticated member ID when listing fines', async () => {
    repo.list.mockResolvedValue({ rows: [], total: 0 });

    await service.list({ page: 1, limit: 20, member_id: 99 }, 2);

    expect(repo.list).toHaveBeenCalledWith(
      expect.objectContaining({
        member_id: 2,
        limit: 20,
        offset: 0,
      })
    );
  });

  test('returns a fine by ID', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 2,
      amount: 250,
    });

    const result = await service.get(5, 2);

    expect(result.id).toBe(5);
  });

  test('prevents members from viewing another member fine', async () => {
    repo.findById.mockResolvedValue({
      id: 5,
      member_id: 99,
    });

    await expect(service.get(5, 2)).rejects.toThrow('Fine not found');
  });

  test('returns 404 when a fine does not exist', async () => {
    repo.findById.mockResolvedValue(null);

    await expect(service.get(999)).rejects.toThrow('Fine not found');
  });

  test('retrieves a member outstanding fine balance', async () => {
    repo.getBalance.mockResolvedValue({
      outstanding_balance: 500,
      unpaid_fines_count: 2,
    });

    const result = await service.getBalance(2);

    expect(repo.getBalance).toHaveBeenCalledWith(2);
    expect(result.outstanding_balance).toBe(500);
    expect(result.unpaid_fines_count).toBe(2);
  });

  test('rejects balance requests without a member ID', async () => {
    await expect(service.getBalance(null)).rejects.toThrow(
      'Your token does not identify a library member'
    );

    expect(repo.getBalance).not.toHaveBeenCalled();
  });
});
