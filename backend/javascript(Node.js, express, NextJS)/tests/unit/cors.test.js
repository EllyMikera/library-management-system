const createCorsOptions = require('../../src/config/cors');

function allowedOrigin(options, origin) {
  return new Promise((resolve, reject) => {
    options.origin(origin, (error, allowed) => {
      if (error) reject(error);
      else resolve(allowed);
    });
  });
}

describe('CORS origin policy', () => {
  test('allows requests without an Origin header', async () => {
    const options = createCorsOptions({ nodeEnv: 'production', corsOrigins: [] });
    await expect(allowedOrigin(options, undefined)).resolves.toBe(true);
  });

  test('allows local development origins only in development', async () => {
    const development = createCorsOptions({ nodeEnv: 'development', corsOrigins: [] });
    const production = createCorsOptions({ nodeEnv: 'production', corsOrigins: [] });

    await expect(allowedOrigin(development, 'http://localhost:5173')).resolves.toBe(true);
    await expect(allowedOrigin(production, 'http://localhost:5173')).resolves.toBe(false);
  });

  test('allows exact configured origins and rejects other origins', async () => {
    const options = createCorsOptions({
      nodeEnv: 'production',
      corsOrigins: ['https://library.example.ac.ke'],
    });

    await expect(allowedOrigin(options, 'https://library.example.ac.ke')).resolves.toBe(true);
    await expect(allowedOrigin(options, 'https://other.example.ac.ke')).resolves.toBe(false);
    await expect(allowedOrigin(options, 'https://library.example.ac.ke/route')).resolves.toBe(false);
  });
});
