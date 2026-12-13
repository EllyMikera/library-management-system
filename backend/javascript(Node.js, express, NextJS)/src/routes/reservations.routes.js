const express = require('express');
const reservationsController = require('../controllers/reservations.controller');
const { authenticate } = require('../middlewares/auth.middleware');
const validate = require('../middlewares/validate.middleware');
const reservationsSchema = require('../schemas/reservations.schema');

const router = express.Router();

router.use(authenticate);

router.get('/', reservationsController.listReservations);
router.post(
  '/',
  validate(reservationsSchema.createReservationBody),
  reservationsController.createReservation
);
router.get('/:reservation_id', reservationsController.getReservation);
router.delete('/:reservation_id', reservationsController.cancelReservation);

module.exports = router;