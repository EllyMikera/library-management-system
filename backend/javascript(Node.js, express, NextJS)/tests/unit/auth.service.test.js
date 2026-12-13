jest.mock('bcrypt', () => ({ compare: jest.fn() }));
jest.mock('../../src/repositories/auth.repository', () => ({
  findCredentialsByEmail: jest.fn(),
}));
jest.mock('../../src/utils/token.utils', () => ({
  ACCOUNT_ROLES: ['student', 'staff'],
  createAuthToken: jest.fn(() => 'signed-token'),
}));

const bcrypt = require('bcrypt');
const repository = require('../../src/repositories/auth.repository');
const { createAuthToken } = require('../../src/utils/token.utils');
const service = require('../../src/services/auth.service');

beforeEach(() => {
  jest.resetAllMocks();
  createAuthToken.mockReturnValue('signed-token');
});

describe('auth service login', () => {
  const account = {
    member_id: 7,
    is_active: 1,
    password_hash: 'stored-hash',
    account_role: 'staff',
  };

  it('verifies stored credentials and returns a role-bearing access token', async () => {
    repository.findCredentialsByEmail.mockResolvedValue(account);
    bcrypt.compare.mockResolvedValue(true);

    await expect(service.login({ email: 'staff@example.com', password: 'secret' }))
      .resolves.toEqual({ token: 'signed-token', memberId: 7, role: 'staff' });

    expect(repository.findCredentialsByEmail).toHaveBeenCalledWith('staff@example.com');
    expect(bcrypt.compare).toHaveBeenCalledWith('secret', 'stored-hash');
    expect(createAuthToken).toHaveBeenCalledWith(7, 'staff');
  });

  it('rejects unknown accounts and incorrect passwords with the same error', async () => {
    repository.findCredentialsByEmail.mockResolvedValue(null);
    await expect(service.login({ email: 'unknown@example.com', password: 'secret' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    // An unknown account still performs a bcrypt comparison so login timing
    // does not reveal whether the email exists.
    expect(bcrypt.compare).toHaveBeenCalledWith('secret', expect.any(String));

    repository.findCredentialsByEmail.mockResolvedValue(account);
    bcrypt.compare.mockResolvedValue(false);
    await expect(service.login({ email: 'staff@example.com', password: 'wrong' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(createAuthToken).not.toHaveBeenCalled();
  });

  it('does not issue tokens for deactivated accounts', async () => {
    repository.findCredentialsByEmail.mockResolvedValue({ ...account, is_active: 0 });
    bcrypt.compare.mockResolvedValue(true);

    await expect(service.login({ email: 'staff@example.com', password: 'secret' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(createAuthToken).not.toHaveBeenCalled();
  });

  it('refuses to issue a token for an unsupported database role', async () => {
    // Deliberately use a retired role to verify rejection of invalid DB state.
    repository.findCredentialsByEmail.mockResolvedValue({ ...account, account_role: 'admin' });
    bcrypt.compare.mockResolvedValue(true);

    await expect(service.login({ email: 'staff@example.com', password: 'secret' }))
      .rejects.toMatchObject({ statusCode: 500 });
    expect(createAuthToken).not.toHaveBeenCalled();
  });
});
