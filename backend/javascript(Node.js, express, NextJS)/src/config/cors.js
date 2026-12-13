// Creates an exact-origin CORS policy. Browser requests without an Origin
// header (for example, service-to-service calls) do not need CORS headers.
function createCorsOptions(environment) {
  const configuredOrigins = new Set(environment.corsOrigins || []);
  const development = environment.nodeEnv === 'development';

  return {
    origin(origin, callback) {
      if (!origin) return callback(null, true);

      const localDevelopmentOrigin = development &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      return callback(null, localDevelopmentOrigin || configuredOrigins.has(origin));
    },
  };
}

module.exports = createCorsOptions;
