describe('Express trusted proxy configuration', () => {
  const savedProxyIps = process.env.TRUSTED_PROXY_IPS;
  const savedJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (savedProxyIps === undefined) delete process.env.TRUSTED_PROXY_IPS;
    else process.env.TRUSTED_PROXY_IPS = savedProxyIps;
    if (savedJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedJwtSecret;
    jest.resetModules();
  });

  function loadAppWithProxySetting(value) {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'trusted-proxy-test-secret-over-32-bytes';
    if (value === undefined) delete process.env.TRUSTED_PROXY_IPS;
    else process.env.TRUSTED_PROXY_IPS = value;
    jest.resetModules();
    return require('../../src/app');
  }

  test('does not trust forwarded headers by default', () => {
    expect(loadAppWithProxySetting('').get('trust proxy')).toBe(false);
  });

  test('trusts only configured direct proxy IPs', () => {
    expect(loadAppWithProxySetting('127.0.0.1,10.0.0.8').get('trust proxy')).toEqual([
      '127.0.0.1',
      '10.0.0.8',
    ]);
  });
});
