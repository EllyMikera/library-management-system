const pool = require('../../src/config/database');
const aiRepository = require('../../src/repositories/ai.repository');

jest.mock('../../src/config/database', () => ({
  execute: jest.fn(),
}));

describe('AI repository', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('looks up a member with a parameterized query', async () => {
    pool.execute.mockResolvedValue([[{ id: 5 }]]);

    await expect(aiRepository.getMemberById(5)).resolves.toEqual({ id: 5 });
    expect(pool.execute).toHaveBeenCalledWith(
      expect.stringContaining('WHERE id = ?'),
      [5]
    );
  });

  it('searches multiple terms and filters unavailable books', async () => {
    pool.execute.mockResolvedValue([[]]);

    await aiRepository.getBooks({
      categoryId: 2,
      searchTerms: ['network', 'security'],
      availableOnly: true,
      limit: 10,
      offset: 20,
    });

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('b.category_id = ?');
    expect(sql).toContain('OR b.description LIKE ?');
    expect(sql).toContain('HAVING');
    expect(sql).toContain("r.status = 'ready'");
    expect(sql).toContain('r.expires_at > UTC_TIMESTAMP(3)');
    expect(params).toEqual([
      2,
      '%network%',
      '%network%',
      '%network%',
      '%security%',
      '%security%',
      '%security%',
      10,
      20,
    ]);
  });

  it('counts unique matches with the same filters', async () => {
    pool.execute.mockResolvedValue([[{ total: 55 }]]);

    await expect(
      aiRepository.getBookCount({
        categoryId: 1,
        searchTerms: ['computer', 'programming'],
      })
    ).resolves.toBe(55);

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('COUNT(DISTINCT b.id)');
    expect(params).toEqual([
      1,
      '%computer%',
      '%computer%',
      '%computer%',
      '%programming%',
      '%programming%',
      '%programming%',
    ]);
  });

  it('counts available books with outstanding-loan and ready-hold subqueries', async () => {
    pool.execute.mockResolvedValue([[{ total: 2 }]]);

    await expect(
      aiRepository.getBookCount({ availableOnly: true })
    ).resolves.toBe(2);

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('b.total_copies - (');
    expect(sql).toContain('SELECT COUNT(*)');
    expect(sql).toContain('FROM loans l');
    expect(sql).toContain('l.book_id = b.id');
    expect(sql).toContain('l.returned_at IS NULL');
    expect(sql).toContain("FROM reservations r");
    expect(sql).toContain("r.status = 'ready'");
    expect(sql).toContain('r.expires_at > UTC_TIMESTAMP(3)');
    expect(sql).toContain(')) > 0');
    expect(sql).toContain('COUNT(DISTINCT b.id)');
    expect(params).toEqual([]);
  });

  it('excludes fully borrowed books and counts unloaned books', async () => {
    const books = [
      { book_id: 1, title: 'Available', available_copies: 1 },
      { book_id: 2, title: 'Unloaned', available_copies: 3 },
      { book_id: 3, title: 'Fully Borrowed', available_copies: 0 },
    ];
    const availableBooks = books.filter(
      ({ available_copies }) => available_copies > 0
    );

    pool.execute
      .mockResolvedValueOnce([availableBooks])
      .mockResolvedValueOnce([[{ total: availableBooks.length }]]);

    const [getBooksResult, count] = await Promise.all([
      aiRepository.getBooks({ availableOnly: true, limit: 50, offset: 0 }),
      aiRepository.getBookCount({ availableOnly: true }),
    ]);

    expect(getBooksResult.map(({ book_id }) => book_id)).toEqual([1, 2]);
    expect(count).toBe(getBooksResult.length);
  });

  it('preserves category and search filters with availableOnly', async () => {
    pool.execute.mockResolvedValue([[{ total: 1 }]]);

    await aiRepository.getBookCount({
      categoryId: 2,
      searchTerm: 'network',
      availableOnly: true,
    });

    const [sql, params] = pool.execute.mock.calls[0];
    expect(sql).toContain('b.category_id = ?');
    expect(sql).toContain('b.title LIKE ?');
    expect(sql).toContain('b.description LIKE ?');
    expect(sql).toContain('a.name LIKE ?');
    expect(sql).toContain('l.returned_at IS NULL');
    expect(params).toEqual([
      2,
      '%network%',
      '%network%',
      '%network%',
    ]);
  });

  it('matches getBooks() count when availableOnly is enabled', async () => {
    const availableBooks = [
      { book_id: 1, available_copies: 2 },
      { book_id: 4, available_copies: 1 },
    ];

    pool.execute
      .mockResolvedValueOnce([availableBooks])
      .mockResolvedValueOnce([[{ total: availableBooks.length }]]);

    const [books, count] = await Promise.all([
      aiRepository.getBooks({
        searchTerms: ['computer'],
        availableOnly: true,
        limit: 50,
        offset: 0,
      }),
      aiRepository.getBookCount({
        searchTerms: ['computer'],
        availableOnly: true,
      }),
    ]);

    expect(count).toBe(books.length);
    expect(count).toBe(2);
  });
});
