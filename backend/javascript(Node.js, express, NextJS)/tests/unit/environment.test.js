// Ensure the module can load even when the developer has no local .env file.
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-only-secret-for-library-api-123456';

const environment = require('../../src/config/environment');

const validDatabase = {
  host: 'localhost',
  port: 3306,
  user: 'library_api',
  database: 'library_management',
};

describe('environment.validateStartupConfig (SB-03)', () => {
  test('reports missing database settings as errors', () => {
    const { errors, warnings } = environment.validateStartupConfig({
      database: {},
      mpesa: {},
      publicBaseUrl: '',
    });

    expect(errors).toEqual([
      'DB_USER is required',
      'DB_NAME is required',
      'DB_HOST is required',
      'DB_PORT must be a positive integer',
    ]);
    expect(warnings.length).toBeGreaterThan(0);
  });

  test('reports incomplete M-Pesa settings and a non-https base URL as warnings', () => {
    const { errors, warnings } = environment.validateStartupConfig({
      database: validDatabase,
      mpesa: { baseUrl: 'https://sandbox.safaricom.co.ke' },
      publicBaseUrl: 'http://localhost:3000',
    });

    expect(errors).toEqual([]);
    expect(warnings.join(' ')).toContain('MPESA_CONSUMER_KEY');
    expect(warnings.join(' ')).toContain(
      'PUBLIC_BASE_URL must be a valid https URL'
    );
  });

  test('returns no problems for a complete configuration', () => {
    const { errors, warnings } = environment.validateStartupConfig({
      database: validDatabase,
      mpesa: {
        baseUrl: 'https://sandbox.safaricom.co.ke',
        consumerKey: 'key',
        consumerSecret: 'secret',
        shortcode: '174379',
        passkey: 'passkey',
        callbackToken: 'a'.repeat(32),
      },
      publicBaseUrl: 'https://api.example.ac.ke',
    });

    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test('never echoes secret values in the report', () => {
    const { warnings } = environment.validateStartupConfig({
      database: validDatabase,
      mpesa: { consumerSecret: 'super-secret-value' },
      publicBaseUrl: 'https://api.example.ac.ke',
    });

    expect(warnings.join(' ')).not.toContain('super-secret-value');
  });

  test('rejects malformed callback base URLs without echoing URL contents', () => {
    const { warnings } = environment.validateStartupConfig({
      database: validDatabase,
      mpesa: {},
      publicBaseUrl: 'not-a-url-with-private-data',
    });

    expect(warnings.join(' ')).toContain('valid https URL');
    expect(warnings.join(' ')).not.toContain('private-data');
  });
});

describe('integer environment settings', () => {
  const names = [
    'LOAN_PERIOD_DAYS',
    'MAX_LOAN_RENEWALS',
    'HTTP_TIMEOUT_MS',
    'PORT',
    'DB_PORT',
  ];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const savedJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    if (savedJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedJwtSecret;
    jest.resetModules();
  });

  test.each([
    ['LOAN_PERIOD_DAYS', 'not-a-number'],
    ['LOAN_PERIOD_DAYS', '0'],
    ['MAX_LOAN_RENEWALS', 'NaN'],
    ['MAX_LOAN_RENEWALS', '-1'],
    ['HTTP_TIMEOUT_MS', '3.5'],
  ])('%s rejects invalid value %s', (name, value) => {
    process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
    process.env[name] = value;
    jest.resetModules();

    expect(() => require('../../src/config/environment')).toThrow(name);
  });
});

describe('M-Pesa callback token configuration', () => {
  const savedToken = process.env.MPESA_CALLBACK_TOKEN;
  const savedJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (savedToken === undefined) delete process.env.MPESA_CALLBACK_TOKEN;
    else process.env.MPESA_CALLBACK_TOKEN = savedToken;
    if (savedJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedJwtSecret;
    jest.resetModules();
  });

  test('accepts a callback token within the route length and character limits', () => {
    process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
    process.env.MPESA_CALLBACK_TOKEN = 'a'.repeat(32);
    jest.resetModules();

    expect(require('../../src/config/environment').mpesa.callbackToken).toBe('a'.repeat(32));
  });

  test.each(['too-short', 'a'.repeat(129), 'contains spaces and private data']) (
    'rejects a supplied invalid callback token without echoing it',
    (token) => {
      process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
      process.env.MPESA_CALLBACK_TOKEN = token;
      jest.resetModules();

      let thrown;
      try {
        require('../../src/config/environment');
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown.message).toContain('MPESA_CALLBACK_TOKEN');
      expect(thrown.message).not.toContain(token);
    }
  );

  test('keeps the callback token optional when M-Pesa is not configured', () => {
    process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
    delete process.env.MPESA_CALLBACK_TOKEN;
    jest.resetModules();

    expect(require('../../src/config/environment').mpesa.callbackToken).toBeUndefined();
  });
});

describe('trusted reverse proxy configuration', () => {
  const savedTrustedProxyIps = process.env.TRUSTED_PROXY_IPS;
  const savedJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (savedTrustedProxyIps === undefined) delete process.env.TRUSTED_PROXY_IPS;
    else process.env.TRUSTED_PROXY_IPS = savedTrustedProxyIps;
    if (savedJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedJwtSecret;
    jest.resetModules();
  });

  test('accepts only explicit IPv4 and IPv6 proxy addresses', () => {
    process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
    process.env.TRUSTED_PROXY_IPS = '127.0.0.1, 2001:db8::8,127.0.0.1';
    jest.resetModules();

    expect(require('../../src/config/environment').trustedProxyIps).toEqual([
      '127.0.0.1',
      '2001:db8::8',
    ]);
  });

  test.each(['*', 'loopback', '10.0.0.0/8'])('rejects broad or invalid proxy trust value %s', (value) => {
    process.env.JWT_SECRET = 'environment-test-secret-with-over-32-bytes';
    process.env.TRUSTED_PROXY_IPS = value;
    jest.resetModules();

    expect(() => require('../../src/config/environment')).toThrow('TRUSTED_PROXY_IPS');
  });
});
