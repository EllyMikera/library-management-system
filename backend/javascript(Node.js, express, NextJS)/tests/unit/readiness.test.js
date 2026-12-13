const { REQUIRED_TABLES, hasRequiredDatabaseSchema } = require('../../src/config/readiness');

describe('database readiness schema probe', () => {
  test('reports ready when every required table is present', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue([
        REQUIRED_TABLES.map((table_name) => ({ table_name })),
        [],
      ]),
    };

    await expect(hasRequiredDatabaseSchema(pool)).resolves.toBe(true);
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][1]).toEqual(REQUIRED_TABLES);
    expect(pool.query.mock.calls[0][0]).toContain('information_schema.tables');
  });

  test('reports not ready when a required table is missing', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue([
        REQUIRED_TABLES.filter((table) => table !== 'reservations')
          .map((table_name) => ({ table_name })),
        [],
      ]),
    };

    await expect(hasRequiredDatabaseSchema(pool)).resolves.toBe(false);
  });
});
