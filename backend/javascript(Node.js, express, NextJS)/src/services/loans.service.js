const ApiError = require('../utils/ApiError');
const repo = require('../repositories/loans.repository');

const LOAN_PERIOD_DAYS = Math.max(
  1,
  Number.parseInt(process.env.LOAN_PERIOD_DAYS || '14', 10)
);

const MAX_LOAN_RENEWALS = Math.max(
  0,
  Number.parseInt(process.env.MAX_LOAN_RENEWALS || '2', 10)
);

const makeDueDate = (days) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

module.exports = {
  async list(query) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 20);

    const result = await repo.list({
      ...query,
      page,
      limit,
      offset: (page - 1) * limit,
    });

    return {
      rows: result.rows,
      meta: {
        page,
        limit,
        total: result.total,
        total_pages: Math.ceil(result.total / limit),
      },
    };
  },

  async get(id, memberId = null) {
    const loan = await repo.findById(id);

    if (!loan || (memberId && Number(loan.member_id) !== Number(memberId))) {
      throw new ApiError(404, 'Loan not found');
    }

    return loan;
  },

  async borrow({ book_id, member_id }) {
    if (!book_id || !member_id) {
      throw new ApiError(422, 'book_id and member_id are required');
    }

    return repo.create({
      bookId: Number(book_id),
      memberId: Number(member_id),
      dueDate: makeDueDate(LOAN_PERIOD_DAYS),
    });
  },

  async returnLoan(id, memberId = null) {
    const loan = await this.get(id, memberId);

    if (loan.returned_at) {
      throw new ApiError(409, 'This loan has already been returned');
    }

    return repo.returnLoan(id);
  },

  async renew(id, memberId = null) {
    const loan = await this.get(id, memberId);

    if (loan.returned_at) {
      throw new ApiError(409, 'A returned loan cannot be renewed');
    }

    if (Number(loan.renewal_count) >= MAX_LOAN_RENEWALS) {
      throw new ApiError(409, 'Maximum loan renewal count reached');
    }

    return repo.renew({
      loanId: id,
      maxRenewals: MAX_LOAN_RENEWALS,
      loanPeriodDays: LOAN_PERIOD_DAYS,
    });
  },
};
