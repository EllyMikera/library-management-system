process.env.JWT_SECRET = 'cors-test-secret-with-more-than-32-bytes';
process.env.NODE_ENV = 'production';
process.env.CORS_ORIGINS = 'https://frontend.example.ac.ke';

jest.mock('../../src/config/database', () => ({ query: jest.fn() }));

const request = require('supertest');
const app = require('../../src/app');

describe('application CORS policy', () => {
  test('returns CORS headers only for a configured production origin', async () => {
    const allowed = await request(app)
      .get('/health')
      .set('Origin', 'https://frontend.example.ac.ke');
    const denied = await request(app)
      .get('/health')
      .set('Origin', 'https://unlisted.example.ac.ke');

    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://frontend.example.ac.ke');
    expect(denied.status).toBe(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('continues to serve requests without an Origin header', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('ok');
  });
});
