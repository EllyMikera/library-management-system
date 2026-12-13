const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');
const service = require('../services/fines.service');

module.exports = {
  listFines: asyncHandler(async (req, res) => {
    const memberId = res.locals.isStaff
      ? null
      : res.locals.memberId;

    const { rows, meta } = await service.list(
      res.locals.query,
      memberId
    );

    res.status(200).json(
      ApiResponse.paginated(
        rows,
        meta,
        'Fines retrieved successfully'
      )
    );
  }),

  getFine: asyncHandler(async (req, res) => {
    const memberId = res.locals.isStaff
      ? null
      : res.locals.memberId;

    const fine = await service.get(
      Number(res.locals.params.fineId),
      memberId
    );

    res.status(200).json(
      ApiResponse.success(fine, 'Fine retrieved successfully')
    );
  }),

  getFineBalance: asyncHandler(async (req, res) => {
    const balance = await service.getBalance(res.locals.memberId);

    res.status(200).json(
      ApiResponse.success(
        balance,
        'Outstanding fine balance retrieved successfully'
      )
    );
  }),
};
