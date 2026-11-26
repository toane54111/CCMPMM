const express = require('express');
const { authenticate, optionalAuthenticate } = require('../../shared/middlewares/auth.middleware');
const { authorize } = require('../../shared/middlewares/rbac.middleware');
const { validate } = require('../../shared/middlewares/validate.middleware');
const m2Controller = require('./m2.controller');
const validators = require('./m2.validators');
const { registerCronJobs } = require('./m2.cron');

const router = express.Router();

// Shifts
router.get('/shifts', optionalAuthenticate, m2Controller.getShifts);
router.post(
  '/shifts',
  authenticate,
  authorize('ADMIN'),
  validate(validators.createShiftSchema),
  m2Controller.createShift
);

// Study Spaces & Live Map
router.get(
  '/spaces/map',
  optionalAuthenticate,
  validate(validators.mapQuerySchema, 'query'),
  m2Controller.getSpaceMap
);
router.post(
  '/spaces',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN'),
  validate(validators.createSpaceSchema),
  m2Controller.createSpace
);
router.patch(
  '/spaces/:id/maintenance',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN'),
  validate(validators.toggleMaintenanceSchema),
  m2Controller.toggleMaintenance
);

// Bookings
router.get('/bookings/my', authenticate, m2Controller.getMyBookings);
router.get('/bookings/all', authenticate, authorize('LIBRARIAN', 'ADMIN'), m2Controller.getAllBookings);
router.get('/bookings/kiosk/today', authenticate, authorize('LIBRARIAN', 'ADMIN'), m2Controller.getKioskToday);

router.post(
  '/bookings',
  authenticate,
  validate(validators.createBookingSchema),
  m2Controller.createBooking
);
router.post(
  '/bookings/run-noshow-sweep',
  authenticate,
  authorize('LIBRARIAN', 'ADMIN'),
  validate(validators.runNoShowSweepSchema),
  m2Controller.runNoShowSweep
);
router.post(
  '/bookings/checkin-qr',
  authenticate,
  validate(validators.checkinQrSchema),
  m2Controller.checkinAutoQr
);
router.post(
  '/bookings/:id/respond-invite',
  authenticate,
  validate(validators.respondInviteSchema),
  m2Controller.respondInvite
);
router.post(
  '/bookings/:id/add-member',
  authenticate,
  validate(validators.addMemberSchema),
  m2Controller.addMember
);
router.post(
  '/bookings/:id/checkin-qr',
  authenticate,
  validate(validators.checkinQrSchema),
  m2Controller.checkinQr
);
router.post('/bookings/:id/checkout-early', authenticate, m2Controller.checkoutEarly);
router.delete('/bookings/:id', authenticate, m2Controller.cancelBooking);

module.exports = {
  router,
  registerCronJobs,
};
