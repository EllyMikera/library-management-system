jest.mock('bcrypt', () => ({ hash: jest.fn(async (password) => `hashed:${password}`) }));
jest.mock('../../src/repositories/members.repository', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
  findByIdForUpdate: jest.fn(),
  findByRegNo: jest.fn(),
  findByEmail: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  setActive: jest.fn(),
  withTransaction: jest.fn(),
}));
jest.mock('../../src/repositories/reservations.repository', () => ({
  cancelActiveForMember: jest.fn(),
  promoteWaitingForBook: jest.fn(),
}));

const repository = require('../../src/repositories/members.repository');
const reservationsRepository = require('../../src/repositories/reservations.repository');
const service = require('../../src/services/members.service');

const staff = { id: 1, member_id: null, role: 'staff' };
const student = { id: 7, member_id: 7, role: 'student' };
const member = (overrides = {}) => ({
  id: 7, reg_no: 'CS/0001/2022', full_name: 'Test Student', email: 'student@example.com',
  phone: '0700000000', member_type: 'student', is_active: true, ...overrides,
});

const bcrypt = require('bcrypt');

beforeEach(() => {
  jest.resetAllMocks();
  bcrypt.hash.mockImplementation(async (password) => `hashed:${password}`);
  repository.withTransaction.mockImplementation((callback) => callback({ transaction: true }));
});

describe('listMembers', () => {
  it('turns page and limit into an offset and returns paging meta', async () => {
    repository.findAll.mockResolvedValue({ rows: [member()], total: 25 });
    const result = await service.listMembers({ page: 3, limit: 10 });
    expect(repository.findAll).toHaveBeenCalledWith(expect.objectContaining({ limit: 10, offset: 20 }));
    expect(result.meta).toEqual({ page: 3, limit: 10, total: 25, total_pages: 3 });
  });
});

describe('registerMember', () => {
  const body = { reg_no: 'CS/0001/2022', full_name: 'Test Student', email: 'student@example.com' };

  it('leaves member_type empty when omitted, and stores only a password hash', async () => {
    repository.create.mockResolvedValue(member());
    await service.registerMember({ ...body, password: 'Secret123' });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ memberType: null, passwordHash: 'hashed:Secret123' }),
    );
    expect(JSON.stringify(repository.create.mock.calls[0][0])).not.toContain('"password"');
  });

  it('keeps the member_type that was sent', async () => {
    repository.create.mockResolvedValue(member({ member_type: 'staff' }));
    await service.registerMember({ ...body, member_type: 'staff' });
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ memberType: 'staff' }));
  });

  it('returns 409 for a duplicate reg_no or email, and when the database unique key fires', async () => {
    repository.findByRegNo.mockResolvedValue(member());
    await expect(service.registerMember(body)).rejects.toMatchObject({ statusCode: 409 });
    repository.findByRegNo.mockResolvedValue(null);
    repository.findByEmail.mockResolvedValue(member());
    await expect(service.registerMember(body)).rejects.toMatchObject({ statusCode: 409 });
    repository.findByEmail.mockResolvedValue(null);
    repository.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }));
    await expect(service.registerMember(body)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('access to a single member', () => {
  it('lets a member read only their own record, before touching the database', async () => {
    repository.findById.mockResolvedValue(member());
    await expect(service.getMember(student, 7)).resolves.toMatchObject({ id: 7 });
    await expect(service.getMember(student, 8)).rejects.toMatchObject({ statusCode: 403 });
    expect(repository.findById).toHaveBeenCalledTimes(1);
  });

  it('lets staff read anyone and returns 404 for an unknown id', async () => {
    repository.findById.mockResolvedValue(null);
    await expect(service.getMember(staff, 99)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('updateMember', () => {
  it('returns 409 when the new email belongs to another member', async () => {
    repository.findById.mockResolvedValue(member());
    repository.findByEmail.mockResolvedValue(member({ id: 8 }));
    await expect(service.updateMember(student, 7, { email: 'taken@example.com' })).rejects.toMatchObject({ statusCode: 409 });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('allows keeping your own email', async () => {
    repository.findById.mockResolvedValue(member());
    repository.findByEmail.mockResolvedValue(member());
    repository.update.mockResolvedValue(member({ phone: '0799000111' }));
    await expect(service.updateMember(student, 7, { email: 'student@example.com', phone: '0799000111' })).resolves.toMatchObject({ phone: '0799000111' });
  });
});

describe('deactivateMember', () => {
  it('cancels active reservations and sets the member inactive atomically', async () => {
    const connection = { transaction: true };
    repository.withTransaction.mockImplementation((callback) => callback(connection));
    repository.findByIdForUpdate.mockResolvedValueOnce(member());
    reservationsRepository.cancelActiveForMember.mockResolvedValue({
      affectedRows: 2,
      releasedBookIds: [12],
    });
    reservationsRepository.promoteWaitingForBook.mockResolvedValue([]);
    repository.setActive.mockResolvedValue(member({ is_active: false }));
    await expect(service.deactivateMember(7)).resolves.toMatchObject({ is_active: false });
    expect(reservationsRepository.cancelActiveForMember).toHaveBeenCalledWith(7, connection);
    expect(repository.setActive).toHaveBeenCalledWith(7, false, connection);
    expect(reservationsRepository.promoteWaitingForBook).toHaveBeenCalledWith(12);

    repository.findByIdForUpdate.mockResolvedValueOnce(member({ is_active: false }));
    reservationsRepository.cancelActiveForMember.mockResolvedValue({ affectedRows: 0, releasedBookIds: [] });
    await service.deactivateMember(7);
    expect(repository.setActive).toHaveBeenCalledTimes(1);
    expect(reservationsRepository.cancelActiveForMember).toHaveBeenCalledTimes(2);
  });

  it('returns 404 for an unknown member', async () => {
    repository.findByIdForUpdate.mockResolvedValue(null);
    await expect(service.deactivateMember(99)).rejects.toMatchObject({ statusCode: 404 });
    expect(reservationsRepository.cancelActiveForMember).not.toHaveBeenCalled();
  });

  it('returns successful deactivation when post-commit promotion fails', async () => {
    const connection = { transaction: true };
    repository.withTransaction.mockImplementation((callback) => callback(connection));
    repository.findByIdForUpdate.mockResolvedValue(member());
    reservationsRepository.cancelActiveForMember.mockResolvedValue({
      affectedRows: 1,
      releasedBookIds: [12],
    });
    repository.setActive.mockResolvedValue(member({ is_active: false }));
    reservationsRepository.promoteWaitingForBook.mockRejectedValue(new Error('scheduler unavailable'));

    await expect(service.deactivateMember(7)).resolves.toMatchObject({ is_active: false });
    expect(repository.withTransaction).toHaveBeenCalled();
  });
});
