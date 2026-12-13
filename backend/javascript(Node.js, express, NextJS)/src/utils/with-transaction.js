const logger = require('../config/logger');

const MAX_ATTEMPTS = 3;
const RETRYABLE_DATABASE_ERRORS = new Set([
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
]);

// Retry only whole, database-only transactions after MariaDB releases their locks.
async function withTransaction(pool, work, operation) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let connection;
    let transactionStarted = false;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      transactionStarted = true;
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch (_rollbackError) {
          // Preserve the transaction error that determined whether to retry.
        }
      }

      if (!RETRYABLE_DATABASE_ERRORS.has(error?.code)) throw error;
      if (attempt === MAX_ATTEMPTS) {
        logger.error(`${operation} aborted after ${MAX_ATTEMPTS} database lock attempts`);
        throw error;
      }
    } finally {
      connection?.release();
    }
  }

  throw new Error(`${operation} transaction ended unexpectedly`);
}

module.exports = withTransaction;
