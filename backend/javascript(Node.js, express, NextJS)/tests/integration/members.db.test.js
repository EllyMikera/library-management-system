// Runs the members repository against a REAL MySQL/MariaDB that has database/schema.sql loaded.
// Skipped unless RUN_DB_TESTS=1, so normal `npm test` needs no database.
//   RUN_DB_TESTS=1 npx jest tests/integration/members.db.test.js
// Every row these tests create is deleted afterwards. Use fake data only.
(process.env.RUN_DB_TESTS === '1' ? describe : describe.skip)('members repository against MySQL', () => {
  let pool;
  let repository;
  const createdIds = [];
  const unique = Date.now();
  const input = (suffix, extra = {}) => ({
    regNo: `TEST/${unique}/${suffix}`,
    fullName: `Db Test ${suffix}`,
    email: `dbtest.${unique}.${suffix}@example.com`,
    phone: '0700000000',
    memberType: 'student',
    ...extra,
  });

  beforeAll(() => {
    pool = require('../../src/config/database');
    repository = require('../../src/repositories/members.repository');
  });

  afterAll(async () => {
    if (createdIds.length) {
      await pool.query('DELETE FROM member_credentials WHERE member_id IN (?)', [createdIds]);
      await pool.query('DELETE FROM members WHERE id IN (?)', [createdIds]);
    }
    await pool.end();
  });

  it('creates a member with a login row, and returns no credentials', async () => {
    const member = await repository.create(input('a', { passwordHash: '$2b$10$examplehashvalue' }));
    createdIds.push(member.id);
    expect(member).toMatchObject({ reg_no: `TEST/${unique}/a`, member_type: 'student', is_active: true });
    expect(JSON.stringify(member)).not.toMatch(/password|hash/);
    const [[credentials]] = await pool.query('SELECT * FROM member_credentials WHERE member_id = ?', [member.id]);
    expect(credentials.account_role).toBe('student');
  });

  it('creates a member without a login row when no password is given', async () => {
    const member = await repository.create(input('b'));
    createdIds.push(member.id);
    const [rows] = await pool.query('SELECT * FROM member_credentials WHERE member_id = ?', [member.id]);
    expect(rows).toHaveLength(0);
  });

  it('rolls the member row back when the login row cannot be saved', async () => {
    await expect(repository.create(input('c', { passwordHash: 'x'.repeat(300) }))).rejects.toBeTruthy();
    expect(await repository.findByRegNo(`TEST/${unique}/c`)).toBeNull();
  });

  it('reports a duplicate reg_no with the MySQL duplicate-entry code', async () => {
    await expect(repository.create(input('a'))).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });

  it('finds by id, reg_no and email', async () => {
    const byReg = await repository.findByRegNo(`TEST/${unique}/a`);
    expect((await repository.findById(byReg.id)).reg_no).toBe(byReg.reg_no);
    expect((await repository.findByEmail(`dbtest.${unique}.a@example.com`)).id).toBe(byReg.id);
    expect(await repository.findById(999999999)).toBeNull();
  });

  it('lists newest first with paging and a correct total', async () => {
    const all = await repository.findAll({ limit: 100, offset: 0 });
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(all.rows[0].id).toBeGreaterThan(all.rows[1].id);
    const page = await repository.findAll({ limit: 1, offset: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(all.total);
  });

  it('stores a missing member_type as null', async () => {
    const member = await repository.create(input('d', { memberType: null }));
    createdIds.push(member.id);
    expect(member.member_type).toBeNull();
  });

  it('updates only allowed columns and toggles is_active', async () => {
    const member = await repository.findByRegNo(`TEST/${unique}/a`);
    const updated = await repository.update(member.id, { phone: '0799000111', member_type: 'staff', is_active: false });
    expect(updated.phone).toBe('0799000111');
    expect(updated.member_type).toBe('student');
    expect(updated.is_active).toBe(true);
    expect((await repository.setActive(member.id, false)).is_active).toBe(false);
    expect((await repository.setActive(member.id, true)).is_active).toBe(true);
  });
});
