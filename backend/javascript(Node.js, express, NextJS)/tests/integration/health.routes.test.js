process.env.JWT_SECRET = 'health-test-secret-with-more-than-32-bytes';

jest.mock('../../src/config/database', () => ({
  query: jest.fn(),
}));

const request = require('supertest');
const app = require('../../src/app');
const pool = require('../../src/config/database');
const { REQUIRED_TABLES } = require('../../src/config/readiness');

describe('health routes', () => {
  beforeEach(() => jest.resetAllMocks());

  it('reports liveness without requiring database availability', async () => {
    pool.query.mockRejectedValue(new Error('database unavailable'));

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('ok');
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('reports readiness when the required database is available', async () => {
    pool.query.mockResolvedValue([REQUIRED_TABLES.map((table_name) => ({ table_name })), []]);

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body.data.database).toBe('connected');
    expect(pool.query.mock.calls[0][0]).toContain('information_schema.tables');
    expect(pool.query.mock.calls[0][1]).toEqual(REQUIRED_TABLES);
  });

  it('returns 503 when the database responds but a required table is missing', async () => {
    pool.query.mockResolvedValue([
      REQUIRED_TABLES.filter((table) => table !== 'reservations')
        .map((table_name) => ({ table_name })),
      [],
    ]);

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      message: 'Library API is not ready',
      data: {
        application: 'ok',
        database: 'unavailable',
      },
    });
  });

  it('returns 503 and no internal details when the required database is unavailable', async () => {
    pool.query.mockRejectedValue(new Error('private connection detail'));

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      message: 'Library API is not ready',
      data: {
        application: 'ok',
        database: 'unavailable',
      },
    });
    expect(JSON.stringify(response.body)).not.toContain('private connection detail');
  });
});
