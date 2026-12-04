const { sendSuccess, asyncHandler, AppError } = require('../../shared/utils/apiResponse');
const { uploadImageToImageKit } = require('../../shared/services/imagekit.service');
const booksService = require('./m1.books.service');
const loansService = require('./m1.loans.service');

const listBooks = asyncHandler(async (req, res) => {
  const data = await booksService.listBooks(req.query);
  return sendSuccess(res, data, 'Lấy danh sách đầu sách thành công');
});

const getBookRecommendations = asyncHandler(async (req, res) => {
  const data = await booksService.getBookRecommendations(req.user, {
    limit: req.query.limit,
  });
  return sendSuccess(res, data, 'Lấy gợi ý sách cá nhân hóa thành công');
});

const aiAutofillBookMetadata = asyncHandler(async (req, res) => {
  const data = await booksService.aiAutofillBookMetadata(req.body);
  return sendSuccess(res, data, 'AI gợi ý phân loại và từ khóa thành công');
});

const getBookDetail = asyncHandler(async (req, res) => {
  const data = await booksService.getBookDetail(req.params.id, req.user);
  return sendSuccess(res, data, 'Lấy chi tiết đầu sách thành công');
});

const createBook = asyncHandler(async (req, res) => {
  const book = await booksService.createBook(req.body);
  return sendSuccess(res, book, 'Tạo đầu sách mới thành công', 201);
});

const uploadBookCover = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new AppError('Vui lòng chọn tệp ảnh bìa để tải lên', 400, 'FILE_REQUIRED');
  }
  const uploaded = await uploadImageToImageKit({
    buffer: req.file.buffer,
    originalname: req.file.originalname,
    mimetype: req.file.mimetype,
  });
  return sendSuccess(res, uploaded, 'Tải ảnh bìa lên ImageKit thành công', 201);
});

const updateBook = asyncHandler(async (req, res) => {
  const book = await booksService.updateBook(req.params.id, req.body);
  return sendSuccess(res, book, 'Cập nhật đầu sách thành công');
});

const createBookCopies = asyncHandler(async (req, res) => {
  const result = await booksService.createBookCopies(req.params.id, req.body);
  return sendSuccess(res, result, 'Thêm bản sao sách thành công', 201);
});

const updateBookCopy = asyncHandler(async (req, res) => {
  const result = await booksService.updateBookCopy(req.params.copyId, req.body);
  return sendSuccess(res, result, 'Cập nhật bản sao sách thành công');
});

const getBookCopiesQrSheet = asyncHandler(async (req, res) => {
  const data = await booksService.getBookCopiesQrSheet(req.params.id);
  return sendSuccess(res, data, 'Lấy bảng tem QR bản sao thành công');
});

const lookupCopyByCode = asyncHandler(async (req, res) => {
  const data = await booksService.lookupCopyByCode(req.params.code);
  return sendSuccess(res, data, 'Tra cứu bản sao thành công');
});

const createReservation = asyncHandler(async (req, res) => {
  const result = await loansService.createReservation(req.user, req.body);
  const msg =
    result.reservation.status === 'HOLDING'
      ? 'Đặt giữ sách thành công'
      : `Sách tạm hết, bạn đã được xếp hàng chờ ở vị trí #${result.reservation.queuePosition}`;
  return sendSuccess(res, result, msg, 201);
});

const getMyReservations = asyncHandler(async (req, res) => {
  const items = await loansService.getMyReservations(req.user._id);
  return sendSuccess(res, items, 'Lấy danh sách đặt giữ sách thành công');
});

const cancelReservation = asyncHandler(async (req, res) => {
  const result = await loansService.cancelReservation(req.params.id, req.user);
  return sendSuccess(res, result, 'Hủy đặt giữ sách thành công');
});

const previewStudentQr = asyncHandler(async (req, res) => {
  const data = await loansService.previewStudentQr(req.body.studentQrToken);
  return sendSuccess(res, data, 'Xác thực thẻ QR sinh viên thành công');
});

const checkoutLoans = asyncHandler(async (req, res) => {
  const data = await loansService.checkoutLoans(req.user, req.body);
  return sendSuccess(res, data, 'Lập phiếu mượn sách thành công', 201);
});

const returnCopy = asyncHandler(async (req, res) => {
  const data = await loansService.returnCopy(req.user, req.body);
  return sendSuccess(res, data, 'Xác nhận trả sách thành công');
});

const renewLoanItem = asyncHandler(async (req, res) => {
  const data = await loansService.renewLoanItem(req.params.itemId, req.user);
  return sendSuccess(res, data, 'Gia hạn mượn sách thành công');
});

const getMyLoans = asyncHandler(async (req, res) => {
  const items = await loansService.getMyLoans(req.user._id, req.query);
  return sendSuccess(res, items, 'Lấy lịch sử mượn sách thành công');
});

const getAllLoans = asyncHandler(async (req, res) => {
  const data = await loansService.getAllLoans(req.query);
  return sendSuccess(res, data, 'Lấy toàn bộ danh sách mượn trả thành công');
});

const getMyFines = asyncHandler(async (req, res) => {
  const data = await loansService.getMyFines(req.user._id);
  return sendSuccess(res, data, 'Lấy danh sách khoản phạt thành công');
});

const getAllFines = asyncHandler(async (req, res) => {
  const items = await loansService.getAllFines(req.query);
  return sendSuccess(res, items, 'Lấy toàn bộ công nợ phạt thành công');
});

const payFineVietQrMock = asyncHandler(async (req, res) => {
  const data = await loansService.settleFine(
    req.params.id,
    req.user,
    'VIETQR_MOCK',
    req.body?.notes
  );
  return sendSuccess(res, data, 'Thanh toán VietQR mô phỏng thành công');
});

const payFineCash = asyncHandler(async (req, res) => {
  const data = await loansService.settleFine(req.params.id, req.user, 'CASH', req.body?.notes);
  return sendSuccess(res, data, 'Thu tiền mặt thanh toán phạt thành công');
});

module.exports = {
  listBooks,
  getBookRecommendations,
  aiAutofillBookMetadata,
  getBookDetail,
  createBook,
  uploadBookCover,
  updateBook,
  createBookCopies,
  updateBookCopy,
  getBookCopiesQrSheet,
  lookupCopyByCode,
  createReservation,
  getMyReservations,
  cancelReservation,
  previewStudentQr,
  checkoutLoans,
  returnCopy,
  renewLoanItem,
  getMyLoans,
  getAllLoans,
  getMyFines,
  getAllFines,
  payFineVietQrMock,
  payFineCash,
};
