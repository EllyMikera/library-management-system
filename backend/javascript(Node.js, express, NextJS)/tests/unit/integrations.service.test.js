process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'test-only-secret-for-library-api-123456';

jest.mock('../../src/repositories/integrations.repository');
jest.mock('../../src/repositories/fines.repository');

const repository = require('../../src/repositories/integrations.repository');
const finesRepository = require('../../src/repositories/fines.repository');
const service = require('../../src/services/integrations.service');

describe('Integrations service', () => {
  beforeEach(() => jest.clearAllMocks());

  test('student verification returns snake_case fields (IN-03)', async () => {
    repository.findMemberByRegNo.mockResolvedValue({
      id: 7,
      regNo: 'KU/ST/2024/001',
      fullName: 'Amina Njeri Wambui',
      memberType: 'student',
      isActive: true,
    });
    repository.countUnpaidFinesForMember.mockResolvedValue(0);

    const result = await service.verifyStudentEnrollment('KU/ST/2024/001');

    expect(result).toEqual({
      reg_no: 'KU/ST/2024/001',
      enrolled: true,
      full_name: 'Amina N. W.',
      member_type: 'student',
      enrollment_status: 'active',
      is_eligible_to_borrow: true,
      ineligibility_reason: null,
    });
  });

  test('a student cannot read another member payment (IN-04)', async () => {
    repository.findPaymentByCheckoutRequestId.mockResolvedValue({
      checkoutRequestId: 'ws_CO_1',
      memberId: 99,
    });

    await expect(
      service.getMpesaPaymentStatus('ws_CO_1', false, {
        memberId: 7,
        role: 'student',
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'You can only view your own payments',
    });
  });

  test('staff may read any payment and the response is snake_case', async () => {
    repository.findPaymentByCheckoutRequestId.mockResolvedValue({
      checkoutRequestId: 'ws_CO_1',
      fineId: 12,
      amount: 30,
      status: 'paid',
      mpesaReceipt: 'QJK1ABC234',
      resultCode: 0,
      resultDesc: 'Success',
      initiatedAt: '2026-12-13T10:00:00.000Z',
      completedAt: '2026-12-13T10:01:00.000Z',
    });

    const result = await service.getMpesaPaymentStatus('ws_CO_1', false, {
      memberId: 1,
      role: 'staff',
    });

    expect(result).toEqual({
      checkout_request_id: 'ws_CO_1',
      fine_id: 12,
      amount: 30,
      status: 'paid',
      mpesa_receipt: 'QJK1ABC234',
      result_code: 0,
      result_desc: 'Success',
      initiated_at: '2026-12-13T10:00:00.000Z',
      completed_at: '2026-12-13T10:01:00.000Z',
    });
  });
});
