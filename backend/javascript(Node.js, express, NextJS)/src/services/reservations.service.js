const ApiError = require('../utils/ApiError');
const reservationsRepository = require('../repositories/reservations.repository');

// Business rules for the reservations module.
// Every function receives currentUser ({ id, role }), which the controller takes from the
// verified JWT. Identity is never read from the request body.
//
function isStaff(currentUser) {
  return currentUser.role === 'staff';
}

// A student may only touch their own reservations. Staff may touch any.
function assertCanAccess(reservation, currentUser) {
  if (!isStaff(currentUser) && reservation.member_id !== currentUser.id) {
    throw new ApiError(403, 'You are not allowed to access this reservation');
  }
}

// GET /reservations
async function listReservations(currentUser, { status, page, limit }) {
  const offset = (page - 1) * limit;

  const { rows, total } = await reservationsRepository.findAll({
    memberId: isStaff(currentUser) ? null : currentUser.id,
    status,
    limit,
    offset,
  });

  return {
    data: rows,
    meta: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  };
}

// GET /reservations/{reservation_id}
async function getReservation(currentUser, reservationId) {
  const reservation = await reservationsRepository.findById(reservationId);
  if (!reservation) {
    throw new ApiError(404, 'Reservation not found');
  }
  assertCanAccess(reservation, currentUser);
  return reservation;
}

// POST /reservations
async function createReservation(currentUser, { book_id: bookId }) {
  const book = await reservationsRepository.findBookAvailability(bookId);
  if (!book) {
    throw new ApiError(404, 'Book not found');
  }

  // A book with a free copy should be borrowed, not reserved.
  if (book.available_copies > 0) {
    throw new ApiError(422, 'This book is available now, so it can be borrowed instead of reserved');
  }

  const existing = await reservationsRepository.findActiveByBookAndMember(bookId, currentUser.id);
  if (existing) {
    throw new ApiError(409, 'You already have an active reservation for this book');
  }

  const newId = await reservationsRepository.create({ bookId, memberId: currentUser.id });
  return reservationsRepository.findById(newId);
}

// DELETE /reservations/{reservation_id}
async function cancelReservation(currentUser, reservationId) {
  const reservation = await reservationsRepository.findById(reservationId);
  if (!reservation) {
    throw new ApiError(404, 'Reservation not found');
  }
  assertCanAccess(reservation, currentUser);

  if (reservation.status !== 'waiting') {
    throw new ApiError(409, `A ${reservation.status} reservation cannot be cancelled`);
  }

  const changed = await reservationsRepository.markCancelled(reservationId);
  if (!changed) {
    throw new ApiError(409, 'The reservation could not be cancelled because its status changed');
  }
}

module.exports = {
  listReservations,
  getReservation,
  createReservation,
  cancelReservation,
};