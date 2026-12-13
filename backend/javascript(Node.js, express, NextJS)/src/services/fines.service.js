const ApiError = require('../utils/ApiError');
const repository = require('../repositories/fines.repository');

async function list(query = {}, memberId = null) {
  const page = Number(query.page || 1);
  const limit = Number(query.limit || 20);
  const offset = (page - 1) * limit;

  const { rows, total } = await repository.list({
    ...query,
    member_id: memberId || query.member_id,
    limit,
    offset,
  });

  return {
    rows,
    meta: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  };
}

async function get(id, memberId = null) {
  const fine = await repository.findById(id);

  if (!fine || (memberId && Number(fine.member_id) !== Number(memberId))) {
    throw new ApiError(404, 'Fine not found');
  }

  return fine;
}

async function getBalance(memberId) {
  if (!memberId) {
    throw new ApiError(403, 'Your token does not identify a library member');
  }

  return repository.getBalance(memberId);
}

module.exports = {
  list,
  get,
  getBalance,
};
