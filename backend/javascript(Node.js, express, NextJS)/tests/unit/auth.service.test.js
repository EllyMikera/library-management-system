jest.mock('bcrypt', () => ({ compare: jest.fn() }));
jest.mock('../../src/repositories/auth.repository', () => ({
  findCredentialsByEmail: jest.fn(),
}));
jest.mock('../../src/utils/token.utils', () => ({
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
    account_role: 'librarian',
  };

  it('verifies stored credentials and returns a role-bearing access token', async () => {
    repository.findCredentialsByEmail.mockResolvedValue(account);
    bcrypt.compare.mockResolvedValue(true);

    await expect(service.login({ email: 'librarian@example.com', password: 'secret' }))
      .resolves.toEqual({ token: 'signed-token', memberId: 7, role: 'librarian' });

    expect(repository.findCredentialsByEmail).toHaveBeenCalledWith('librarian@example.com');
    expect(bcrypt.compare).toHaveBeenCalledWith('secret', 'stored-hash');
    expect(createAuthToken).toHaveBeenCalledWith({
      id: 7,
      member_id: 7,
      memberId: 7,
      role: 'librarian',
    });
  });

  it('rejects unknown accounts and incorrect passwords with the same error', async () => {
    repository.findCredentialsByEmail.mockResolvedValue(null);
    await expect(service.login({ email: 'unknown@example.com', password: 'secret' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(bcrypt.compare).not.toHaveBeenCalled();

    repository.findCredentialsByEmail.mockResolvedValue(account);
    bcrypt.compare.mockResolvedValue(false);
    await expect(service.login({ email: 'librarian@example.com', password: 'wrong' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(createAuthToken).not.toHaveBeenCalled();
  });

  it('does not issue tokens for deactivated accounts', async () => {
    repository.findCredentialsByEmail.mockResolvedValue({ ...account, is_active: 0 });
    bcrypt.compare.mockResolvedValue(true);

    await expect(service.login({ email: 'librarian@example.com', password: 'secret' }))
      .rejects.toMatchObject({ statusCode: 401, message: 'Invalid email or password' });
    expect(createAuthToken).not.toHaveBeenCalled();
  });
});
