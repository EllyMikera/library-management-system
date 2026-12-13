const app = require('./app');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set');
}

const environment = require('./config/environment');
const logger = require('./config/logger');
const pool = require('./config/database');
const reservationsRepository = require('./repositories/reservations.repository');

const RESERVATION_EXPIRY_INTERVAL_MS = 60 * 1000;
let reservationExpiryRunning = false;
let shuttingDown = false;

async function runReservationExpirySweep() {
  if (reservationExpiryRunning || shuttingDown) return;

  reservationExpiryRunning = true;

  try {
    const processedBooks = await reservationsRepository.expireOverdueHolds();

    if (processedBooks > 0) {
      logger.info(`Reservation expiry sweep processed ${processedBooks} book(s)`);
    }
  } catch (error) {
    logger.error('Reservation expiry sweep failed', error);
  } finally {
    reservationExpiryRunning = false;
  }
}

const reservationExpiryTimer = setInterval(
  runReservationExpirySweep,
  RESERVATION_EXPIRY_INTERVAL_MS
);

reservationExpiryTimer.unref();

const server = app.listen(environment.port, () => {
  logger.info(`API listening on port ${environment.port}`);
});

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;
  logger.info(`${signal} received; shutting down`);

  clearInterval(reservationExpiryTimer);

  server.close(async (error) => {
    if (error) {
      logger.error('HTTP server shutdown failed', error);
      process.exitCode = 1;
    }

    try {
      await pool.end();
    } catch (shutdownError) {
      logger.error('Database pool shutdown failed', shutdownError);
      process.exitCode = 1;
    }

    process.exit();
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
