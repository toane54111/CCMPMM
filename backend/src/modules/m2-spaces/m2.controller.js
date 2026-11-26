const { sendSuccess, asyncHandler } = require('../../shared/utils/apiResponse');
const m2Service = require('./m2.service');

const getShifts = asyncHandler(async (req, res) => {
  const shifts = await m2Service.listActiveShifts();
  return sendSuccess(res, shifts, 'Lấy danh sách ca học thành công');
});

const createShift = asyncHandler(async (req, res) => {
  const shift = await m2Service.createShift(req.body);
  return sendSuccess(res, shift, 'Tạo ca học mới thành công', 201);
});

const getSpaceMap = asyncHandler(async (req, res) => {
  const mapData = await m2Service.getSpaceMap(req.query);
  return sendSuccess(res, mapData, 'Lấy sơ đồ không gian học thành công');
});

const createSpace = asyncHandler(async (req, res) => {
  const space = await m2Service.createSpace(req.body);
  return sendSuccess(res, space, 'Tạo không gian học mới thành công', 201);
});

const toggleMaintenance = asyncHandler(async (req, res) => {
  const result = await m2Service.toggleSpaceMaintenance(req.params.id, req.body);
  const message =
    result.space.status === 'MAINTENANCE'
      ? `Đã chuyển ${result.space.code} sang Bảo trì (Dời phòng: ${result.relocatedCount}, Hủy miễn phạt: ${result.cancelledCount})`
      : `Đã mở lại hoạt động cho ${result.space.code}`;
  return sendSuccess(res, result, message);
});

const createBooking = asyncHandler(async (req, res) => {
  const booking = await m2Service.createBooking(req.user, req.body);
  return sendSuccess(res, booking, 'Đặt chỗ học thành công', 201);
});

const getMyBookings = asyncHandler(async (req, res) => {
  const data = await m2Service.getMyBookings(req.user._id);
  return sendSuccess(res, data, 'Lấy danh sách lịch đặt chỗ của bạn thành công');
});

const getAllBookings = asyncHandler(async (req, res) => {
  const bookings = await m2Service.getAllBookings(req.query);
  return sendSuccess(res, bookings, 'Lấy toàn bộ danh sách đặt chỗ thành công');
});

const getKioskToday = asyncHandler(async (req, res) => {
  const data = await m2Service.getKioskTodayBookings();
  return sendSuccess(res, data, 'Lấy danh sách check-in hôm nay thành công');
});

const respondInvite = asyncHandler(async (req, res) => {
  const result = await m2Service.respondInvite(req.params.id, req.user, req.body);
  return sendSuccess(res, result, 'Phản hồi lời mời thành công');
});

const addMember = asyncHandler(async (req, res) => {
  const booking = await m2Service.addBookingMember(req.params.id, req.user, req.body);
  return sendSuccess(res, booking, 'Bổ sung thành viên vào nhóm thành công');
});

const checkinQr = asyncHandler(async (req, res) => {
  const result = await m2Service.checkinBookingQr(req.params.id, req.user, req.body);
  const msg = result.isFullyCheckedIn
    ? 'Check-in hoàn tất! Chỗ ngồi/phòng đã chuyển sang Đang sử dụng.'
    : `Đã ghi nhận check-in (${result.checkedInCount}/${result.requiredCheckinCount}). Cần thêm thành viên nhóm quét QR.`;
  return sendSuccess(res, result, msg);
});

const checkinAutoQr = asyncHandler(async (req, res) => {
  const result = await m2Service.checkinByStudentQrAuto(req.user, req.body);
  const msg = result.isFullyCheckedIn
    ? 'Check-in hoàn tất! Chỗ ngồi/phòng đã chuyển sang Đang sử dụng.'
    : `Đã ghi nhận check-in (${result.checkedInCount}/${result.requiredCheckinCount}). Cần thêm thành viên nhóm quét QR.`;
  return sendSuccess(res, result, msg);
});

const checkoutEarly = asyncHandler(async (req, res) => {
  const result = await m2Service.checkoutEarly(req.params.id, req.user);
  const msg =
    result.bonusAwarded > 0
      ? `Trả chỗ sớm thành công! Bạn được cộng +${result.bonusAwarded} điểm uy tín.`
      : 'Trả chỗ sớm thành công!';
  return sendSuccess(res, result, msg);
});

const cancelBooking = asyncHandler(async (req, res) => {
  const booking = await m2Service.cancelBooking(req.params.id, req.user, req.body?.reason);
  return sendSuccess(res, booking, 'Hủy lịch đặt chỗ thành công');
});

const runNoShowSweep = asyncHandler(async (req, res) => {
  const result = await m2Service.runNoShowSweep(req.body || {});
  return sendSuccess(
    res,
    result,
    `Quét No-Show hoàn tất: ${result.noShowCount} No-Show, ${result.autoCancelledCount} tự hủy do thiếu người`
  );
});

module.exports = {
  getShifts,
  createShift,
  getSpaceMap,
  createSpace,
  toggleMaintenance,
  createBooking,
  getMyBookings,
  getAllBookings,
  getKioskToday,
  respondInvite,
  addMember,
  checkinQr,
  checkinAutoQr,
  checkoutEarly,
  cancelBooking,
  runNoShowSweep,
};
