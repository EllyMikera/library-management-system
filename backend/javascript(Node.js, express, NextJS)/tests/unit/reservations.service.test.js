const ApiError = require('../../src/utils/ApiError');
const reservationsRepository = require('../../src/repositories/reservations.repository');
const reservationsService = require('../../src/services/reservations.service');

// The repository is replaced with a fake, so these tests never touch the database.
jest.mock('../../src/repositories/reservations.repository', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
  findActiveByBookAndMember: jest.fn(),
  findMemberEligibility: jest.fn(),
  findBookAvailability: jest.fn(),
  create: jest.fn(),
  markCancelled: jest.fn(),
}));

const member = { id: 7, role: 'student' };
const otherMember = { id: 8, role: 'student' };
const staff = { id: 1, role: 'staff' };

const waitingReservation = {
  id: 42,
  book_id: 12,
  member_id: 7,
  status: 'waiting',
  queue_position: 1,
};

async function expectApiError(promise, statusCode) {
  await expect(promise).rejects.toBeInstanceOf(ApiError);
  await expect(promise).rejects.toMatchObject({ statusCode });
}

describe('reservations.service', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    reservationsRepository.findMemberEligibility.mockResolvedValue({
      id: 7,
      is_active: true,
      unpaid_fines: 0,
    });
  });

  describe('listReservations', () => {
    it('limits a member to their own reservations and builds paging info', async () => {
      reservationsRepository.findAll.mockResolvedValue({ rows: [waitingReservation], total: 25 });

      const result = await reservationsService.listReservations(member, {
        status: 'waiting',
        page: 2,
        limit: 10,
      });

      expect(reservationsRepository.findAll).toHaveBeenCalledWith({
        memberId: 7,
        status: 'waiting',
        limit: 10,
        offset: 10,
      });
      expect(result).toEqual({
        data: [waitingReservation],
        meta: { page: 2, limit: 10, total: 25, total_pages: 3 },
      });
    });

    it('lets staff see everyone\'s reservations', async () => {
      reservationsRepository.findAll.mockResolvedValue({ rows: [], total: 0 });

      await reservationsService.listReservations(staff, { page: 1, limit: 10 });

      expect(reservationsRepository.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ memberId: null })
      );
    });
  });

  describe('getReservation', () => {
    it('returns the reservation to its owner', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);

      await expect(reservationsService.getReservation(member, 42)).resolves.toEqual(
        waitingReservation
      );
    });

    it('lets staff see any reservation', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);

      await expect(reservationsService.getReservation(staff, 42)).resolves.toEqual(
        waitingReservation
      );
    });

    it('returns 404 when the reservation does not exist', async () => {
      reservationsRepository.findById.mockResolvedValue(null);

      await expectApiError(reservationsService.getReservation(member, 99), 404);
    });

    it('returns 403 when a member asks for someone else\'s reservation', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);

      await expectApiError(reservationsService.getReservation(otherMember, 42), 403);
    });
  });

  describe('createReservation', () => {
    it('creates a reservation for the logged-in member', async () => {
      reservationsRepository.findBookAvailability.mockResolvedValue({ id: 12, available_copies: 0 });
      reservationsRepository.findActiveByBookAndMember.mockResolvedValue(null);
      reservationsRepository.create.mockResolvedValue(waitingReservation);

      const result = await reservationsService.createReservation(member, { book_id: 12 });

      expect(reservationsRepository.create).toHaveBeenCalledWith({ bookId: 12, memberId: 7 });
      expect(result).toEqual(waitingReservation);
      expect(reservationsRepository.findById).not.toHaveBeenCalled();
    });

    it('uses the transactional eligibility check if a fine appears after the service precheck', async () => {
      reservationsRepository.findBookAvailability.mockResolvedValue({ id: 12, available_copies: 0 });
      reservationsRepository.findActiveByBookAndMember.mockResolvedValue(null);
      reservationsRepository.create.mockRejectedValue(
        new ApiError(403, 'Members with unpaid fines cannot place reservations')
      );

      await expectApiError(reservationsService.createReservation(member, { book_id: 12 }), 403);
      expect(reservationsRepository.create).toHaveBeenCalledWith({ bookId: 12, memberId: 7 });
    });

    it('returns 404 when the book does not exist', async () => {
      reservationsRepository.findBookAvailability.mockResolvedValue(null);

      await expectApiError(reservationsService.createReservation(member, { book_id: 999 }), 404);
      expect(reservationsRepository.create).not.toHaveBeenCalled();
    });

    it('returns 422 when the book is available to borrow', async () => {
      reservationsRepository.findBookAvailability.mockResolvedValue({ id: 12, available_copies: 2 });

      await expectApiError(reservationsService.createReservation(member, { book_id: 12 }), 422);
      expect(reservationsRepository.create).not.toHaveBeenCalled();
    });

    it('returns 403 for an inactive member', async () => {
      reservationsRepository.findMemberEligibility.mockResolvedValue({
        id: 7,
        is_active: false,
        unpaid_fines: 0,
      });

      await expectApiError(reservationsService.createReservation(member, { book_id: 12 }), 403);
      expect(reservationsRepository.findBookAvailability).not.toHaveBeenCalled();
      expect(reservationsRepository.create).not.toHaveBeenCalled();
    });

    it('returns 403 for a member with unpaid fines', async () => {
      reservationsRepository.findMemberEligibility.mockResolvedValue({
        id: 7,
        is_active: true,
        unpaid_fines: 2,
      });

      await expectApiError(
        reservationsService.createReservation(member, { book_id: 12 }),
        403
      );
      expect(reservationsRepository.findBookAvailability).not.toHaveBeenCalled();
      expect(reservationsRepository.create).not.toHaveBeenCalled();
    });

    it('returns 409 when the member already has a waiting reservation for the book', async () => {
      reservationsRepository.findBookAvailability.mockResolvedValue({ id: 12, available_copies: 0 });
      reservationsRepository.findActiveByBookAndMember.mockResolvedValue({ id: 42 });

      await expectApiError(reservationsService.createReservation(member, { book_id: 12 }), 409);
      expect(reservationsRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('cancelReservation', () => {
    it('cancels a waiting reservation owned by the member', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);
      reservationsRepository.markCancelled.mockResolvedValue(true);

      await expect(reservationsService.cancelReservation(member, 42)).resolves.toBeUndefined();
      expect(reservationsRepository.markCancelled).toHaveBeenCalledWith(42);
    });

    it('returns 404 when the reservation does not exist', async () => {
      reservationsRepository.findById.mockResolvedValue(null);

      await expectApiError(reservationsService.cancelReservation(member, 99), 404);
    });

    it('returns 403 when a member cancels someone else\'s reservation', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);

      await expectApiError(reservationsService.cancelReservation(otherMember, 42), 403);
      expect(reservationsRepository.markCancelled).not.toHaveBeenCalled();
    });

    it('returns 409 when the reservation is not waiting any more', async () => {
      reservationsRepository.findById.mockResolvedValue({ ...waitingReservation, status: 'fulfilled' });

      await expectApiError(reservationsService.cancelReservation(member, 42), 409);
      expect(reservationsRepository.markCancelled).not.toHaveBeenCalled();
    });

    it('returns 409 when the status changed before the update ran', async () => {
      reservationsRepository.findById.mockResolvedValue(waitingReservation);
      reservationsRepository.markCancelled.mockResolvedValue(false);

      await expectApiError(reservationsService.cancelReservation(member, 42), 409);
    });
  });
});
