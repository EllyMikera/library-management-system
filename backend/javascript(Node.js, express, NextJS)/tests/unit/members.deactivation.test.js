jest.mock('../../src/config/database');

const pool = require('../../src/config/database');
const membersRepository = require('../../src/repositories/members.repository');
const membersService = require('../../src/services/members.service');
const reservationsRepository = require('../../src/repositories/reservations.repository');

describe('member deactivation transaction', () => {
  let connection;

  beforeEach(() => {
    jest.clearAllMocks();
    reservationsRepository.promoteWaitingForBook = jest.fn().mockResolvedValue([]);
    connection = {
      beginTransaction: jest.fn().mockResolvedValue(undefined),
      commit: jest.fn().mockResolvedValue(undefined),
      rollback: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
      query: jest.fn(),
    };
    pool.getConnection.mockResolvedValue(connection);
  });

  test('cancels waiting and ready reservations and deactivates without changing history', async () => {
    const activeMember = {
      id: 7, reg_no: 'KU/7', full_name: 'Test Member', email: 'member@example.test',
      phone: null, member_type: 'student', is_active: 1,
    };
    const inactiveMember = { ...activeMember, is_active: 0 };
    connection.query
      .mockResolvedValueOnce([[activeMember]])
      .mockResolvedValueOnce([[{ book_id: 4 }]])
      .mockResolvedValueOnce([{ affectedRows: 2 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[inactiveMember]]);

    await expect(membersService.deactivateMember(7)).resolves.toMatchObject({
      id: 7,
      is_active: false,
    });

    expect(connection.beginTransaction).toHaveBeenCalled();
    expect(connection.query.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(connection.query.mock.calls[1][0]).toContain("status = 'ready'");
    expect(connection.query.mock.calls[2][0]).toContain("status IN ('waiting', 'ready')");
    expect(connection.query.mock.calls[2][1]).toEqual([7]);
    expect(connection.query.mock.calls[3][0]).toContain('UPDATE members SET is_active');
    expect(connection.commit).toHaveBeenCalled();
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalled();
    expect(reservationsRepository.promoteWaitingForBook).toHaveBeenCalledWith(4);
    const statements = connection.query.mock.calls.map(([sql]) => sql).join('\n');
    expect(statements).not.toMatch(/DELETE\s+(FROM\s+)?(loans|fines|reservations)/i);
    expect(statements).not.toMatch(/\b(loans|fines)\b/i);
  });

  test('rolls back deactivation when reservation cancellation fails', async () => {
    const activeMember = {
      id: 7, reg_no: 'KU/7', full_name: 'Test Member', email: 'member@example.test',
      phone: null, member_type: 'student', is_active: 1,
    };
    connection.query
      .mockResolvedValueOnce([[activeMember]])
      .mockRejectedValueOnce(new Error('Reservation cancellation failed'));

    await expect(membersService.deactivateMember(7)).rejects.toThrow('Reservation cancellation failed');

    expect(connection.rollback).toHaveBeenCalled();
    expect(connection.commit).not.toHaveBeenCalled();
    expect(connection.query.mock.calls.some(([sql]) => sql.includes('UPDATE members SET is_active'))).toBe(false);
    expect(connection.release).toHaveBeenCalled();
  });
});
