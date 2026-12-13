const ApiError = require('../../src/utils/ApiError');
const {
  createLoginRateLimiter,
} = require('../../src/middlewares/login-rate-limit.middleware');

function createResponse() {
  return {
    headers: {},
    set(name, value) {
      this.headers[name] = value;
    },
  };
}

function run(limiter, request) {
  const response = createResponse();
  let error;

  limiter(request, response, (nextError) => {
    error = nextError;
  });

  return { error, response };
}

describe('login rate limiter', () => {
  it('allows attempts up to the limit and then returns a 429', () => {
    const limiter = createLoginRateLimiter({
      windowMs: 60000,
      maxAttempts: 2,
    });
    const request = { ip: '127.0.0.1' };

    expect(run(limiter, request).error).toBeUndefined();
    expect(run(limiter, request).error).toBeUndefined();

    const { error, response } = run(limiter, request);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.statusCode).toBe(429);
    expect(error.message).toBe(
      'Too many login attempts. Please try again later.'
    );
    expect(response.headers['Retry-After']).toBeDefined();
  });

  it('tracks different client IPs separately', () => {
    const limiter = createLoginRateLimiter({
      windowMs: 60000,
      maxAttempts: 1,
    });

    expect(run(limiter, { ip: '127.0.0.1' }).error).toBeUndefined();
    expect(run(limiter, { ip: '127.0.0.2' }).error).toBeUndefined();
    expect(run(limiter, { ip: '127.0.0.1' }).error).toBeInstanceOf(ApiError);
  });

  it('uses Express client IP and ignores forwarded headers supplied by the request', () => {
    const limiter = createLoginRateLimiter({ windowMs: 60000, maxAttempts: 1 });

    expect(run(limiter, {
      ip: '10.0.0.7',
      headers: { 'x-forwarded-for': '198.51.100.1' },
    }).error).toBeUndefined();
    expect(run(limiter, {
      ip: '10.0.0.7',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    }).error).toMatchObject({ statusCode: 429 });
  });

  it('allows attempts again after the window expires', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const limiter = createLoginRateLimiter({
      windowMs: 60000,
      maxAttempts: 1,
    });
    const request = { ip: '127.0.0.1' };

    expect(run(limiter, request).error).toBeUndefined();
    expect(run(limiter, request).error).toBeInstanceOf(ApiError);

    now.mockReturnValue(61001);
    expect(run(limiter, request).error).toBeUndefined();

    now.mockRestore();
  });
});
