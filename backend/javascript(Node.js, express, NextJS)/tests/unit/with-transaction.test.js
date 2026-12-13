const logger = require('../../src/config/logger');
const withTransaction = require('../../src/utils/with-transaction');

function connection() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('withTransaction lock retries', () => {
  afterEach(() => jest.restoreAllMocks());

  test.each(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'])(
    'retries the whole transaction after %s', async (code) => {
      const first = connection();
      const second = connection();
      const pool = { getConnection: jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second) };
      const work = jest.fn()
        .mockRejectedValueOnce(Object.assign(new Error('lock conflict'), { code }))
        .mockResolvedValueOnce('complete');

      await expect(withTransaction(pool, work, 'Test transaction')).resolves.toBe('complete');

      expect(pool.getConnection).toHaveBeenCalledTimes(2);
      expect(work).toHaveBeenCalledTimes(2);
      expect(first.rollback).toHaveBeenCalledTimes(1);
      expect(first.release).toHaveBeenCalledTimes(1);
      expect(second.commit).toHaveBeenCalledTimes(1);
    }
  );

  test('does not retry business errors and logs exhausted lock retries without error details', async () => {
    const businessConnection = connection();
    const pool = { getConnection: jest.fn().mockResolvedValue(businessConnection) };
    const businessError = Object.assign(new Error('business rejection'), { statusCode: 403 });
    const businessWork = jest.fn().mockRejectedValue(businessError);
    await expect(withTransaction(pool, businessWork, 'Business transaction')).rejects.toBe(businessError);
    expect(pool.getConnection).toHaveBeenCalledTimes(1);
    expect(businessWork).toHaveBeenCalledTimes(1);

    const exhaustedConnections = [connection(), connection(), connection()];
    const exhaustedPool = {
      getConnection: jest.fn()
        .mockResolvedValueOnce(exhaustedConnections[0])
        .mockResolvedValueOnce(exhaustedConnections[1])
        .mockResolvedValueOnce(exhaustedConnections[2]),
    };
    const deadlock = Object.assign(new Error('private db error details'), { code: 'ER_LOCK_DEADLOCK' });
    const work = jest.fn().mockRejectedValue(deadlock);
    const log = jest.spyOn(logger, 'error').mockImplementation(() => {});

    await expect(withTransaction(exhaustedPool, work, 'Reservation transaction')).rejects.toBe(deadlock);

    expect(exhaustedPool.getConnection).toHaveBeenCalledTimes(3);
    expect(work).toHaveBeenCalledTimes(3);
    expect(log).toHaveBeenCalledWith('Reservation transaction aborted after 3 database lock attempts');
    expect(log.mock.calls[0].join(' ')).not.toContain('private db error details');
  });
});
