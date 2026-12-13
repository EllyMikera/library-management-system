const asyncHandler = require('../utils/asyncHandler');
const service = require('../services/loans.service');
const ApiError = require('../utils/ApiError');

const ok = (res, status, message, data, meta) =>
  res.status(status).json({
    success: true,
    message,
    data,
    ...(meta && { meta }),
  });

const getMemberScope = (res) =>
  res.locals.isStaff ? null : res.locals.memberId;

module.exports = {
  listLoans: asyncHandler(async (req, res) => {
    const query = { ...res.locals.query };

    if (!res.locals.isStaff) {
      query.member_id = res.locals.memberId;
    }

    const { rows, meta } = await service.list(query);
    ok(res, 200, 'Loans retrieved successfully', rows, meta);
  }),

  createLoan: asyncHandler(async (req, res) => {
    let memberId;

    if (res.locals.isStaff) {
      memberId = req.body.member_id;
      if (!memberId) {
        throw new ApiError(422, 'member_id is required when staff create a loan');
      }
    } else {
      memberId = res.locals.memberId;
      if (!memberId) {
        throw new ApiError(403, 'Your token does not identify a library member');
      }
    }

    const loan = await service.borrow({
      book_id: req.body.book_id,
      member_id: memberId,
    });

    ok(res, 201, 'Loan created successfully', loan);
  }),

  getLoan: asyncHandler(async (req, res) => {
    const loan = await service.get(
      Number(res.locals.params.loanId),
      getMemberScope(res)
    );
    ok(res, 200, 'Loan retrieved successfully', loan);
  }),

  returnLoan: asyncHandler(async (req, res) => {
    const loan = await service.returnLoan(
      Number(res.locals.params.loanId),
      getMemberScope(res)
    );
    ok(res, 200, 'Book returned successfully', loan);
  }),

  renewLoan: asyncHandler(async (req, res) => {
    const loan = await service.renew(
      Number(res.locals.params.loanId),
      getMemberScope(res)
    );
    ok(res, 200, 'Loan renewed successfully', loan);
  }),
};
