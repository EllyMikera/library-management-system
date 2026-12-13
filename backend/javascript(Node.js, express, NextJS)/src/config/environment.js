
const dotenv = require('dotenv');
const net = require('node:net');

dotenv.config();

function integerSetting(name, fallback, minimum) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer`);
  }

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer greater than or equal to ${minimum}`);
  }
  return value;
}

function corsOriginsSetting(raw = process.env.CORS_ORIGINS) {
  if (!raw) return [];

  return raw.split(',').map((entry) => entry.trim()).filter(Boolean).map((origin) => {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch (_error) {
      throw new Error('CORS_ORIGINS must be a comma-separated list of origins');
    }

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.origin !== origin ||
      parsed.username ||
      parsed.password
    ) {
      throw new Error('CORS_ORIGINS entries must be origins such as https://library.example.ac.ke');
    }

    return origin;
  });
}

function trustedProxyIpsSetting(raw = process.env.TRUSTED_PROXY_IPS) {
  if (!raw) return [];
  const addresses = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (addresses.some((address) => net.isIP(address) === 0)) {
    throw new Error('TRUSTED_PROXY_IPS must contain comma-separated IPv4 or IPv6 addresses');
  }
  return [...new Set(addresses)];
}

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  throw new Error('JWT_SECRET is required');
}

if (Buffer.byteLength(jwtSecret, 'utf8') < 32) {
  throw new Error('JWT_SECRET must be at least 32 bytes long');
}

// Centralizes environment-backed configuration for the application.
const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigins: corsOriginsSetting(),
  trustedProxyIps: trustedProxyIpsSetting(),
  port: integerSetting('PORT', 3000, 1),
  database: {
    host: process.env.DB_HOST || 'localhost',
    port: integerSetting('DB_PORT', 3306, 1),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    timeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 15000,
  },
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN || '1h',
  },
  httpTimeoutMs: integerSetting('HTTP_TIMEOUT_MS', 10000, 1),
  publicBaseUrl: process.env.PUBLIC_BASE_URL,
  mpesa: {
    baseUrl: process.env.MPESA_BASE_URL,
    consumerKey: process.env.MPESA_CONSUMER_KEY,
    consumerSecret: process.env.MPESA_CONSUMER_SECRET,
    shortcode: process.env.MPESA_SHORTCODE,
    passkey: process.env.MPESA_PASSKEY,
    callbackToken: process.env.MPESA_CALLBACK_TOKEN,
    stalePendingMinutes: 5,
  },
  loans: {
    periodDays: integerSetting('LOAN_PERIOD_DAYS', 14, 1),
    maxRenewals: integerSetting('MAX_LOAN_RENEWALS', 2, 0),
  },
};

if (
  config.mpesa.callbackToken &&
  !/^[A-Za-z0-9_-]{32,128}$/.test(config.mpesa.callbackToken)
) {
  throw new Error('MPESA_CALLBACK_TOKEN must contain 32 to 128 letters, numbers, underscores, or hyphens');
}

// Reports configuration gaps without leaking values, so startup fails fast
// instead of surfacing ambiguous 500/502 errors on the first request.
// Accepts an optional config object so it can be unit tested without env vars.
config.validateStartupConfig = function validateStartupConfig(candidate = config) {
  const errors = [];
  const warnings = [];

  const database = candidate.database || {};
  if (!database.user) errors.push('DB_USER is required');
  if (!database.database) errors.push('DB_NAME is required');
  if (!database.host) errors.push('DB_HOST is required');
  if (!Number.isSafeInteger(Number(database.port)) || Number(database.port) < 1) {
    errors.push('DB_PORT must be a positive integer');
  }

  const mpesa = candidate.mpesa || {};
  const mpesaSettings = [
    ['MPESA_BASE_URL', mpesa.baseUrl],
    ['MPESA_CONSUMER_KEY', mpesa.consumerKey],
    ['MPESA_CONSUMER_SECRET', mpesa.consumerSecret],
    ['MPESA_SHORTCODE', mpesa.shortcode],
    ['MPESA_PASSKEY', mpesa.passkey],
    ['MPESA_CALLBACK_TOKEN', mpesa.callbackToken],
  ];
  const missingMpesa = mpesaSettings
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missingMpesa.length > 0) {
    warnings.push(
      `M-Pesa is not fully configured (missing ${missingMpesa.join(', ')}); payment endpoints will return an error until it is set.`
    );
  }

  if (!candidate.publicBaseUrl) {
    warnings.push(
      'PUBLIC_BASE_URL is not set; M-Pesa callbacks cannot be registered.'
    );
  } else {
    let callbackBase;
    try {
      callbackBase = new URL(candidate.publicBaseUrl);
    } catch (_error) {
      warnings.push('PUBLIC_BASE_URL must be a valid https URL for M-Pesa callbacks.');
    }
    if (
      callbackBase &&
      (callbackBase.protocol !== 'https:' ||
        !callbackBase.hostname ||
        callbackBase.username ||
        callbackBase.password ||
        callbackBase.search ||
        callbackBase.hash)
    ) {
      warnings.push('PUBLIC_BASE_URL must be a valid https URL without credentials, query, or fragment.');
    }
  }

  if (mpesa.baseUrl) {
    try {
      const providerUrl = new URL(mpesa.baseUrl);
      if (providerUrl.protocol !== 'https:' || !providerUrl.hostname) {
        warnings.push('MPESA_BASE_URL must be an https URL.');
      }
    } catch (_error) {
      warnings.push('MPESA_BASE_URL must be a valid https URL.');
    }
  }

  return { errors, warnings };
};

module.exports = config;
