const { sendSuccess, asyncHandler } = require('../../shared/utils/apiResponse');
const { logAudit } = require('../../shared/services/audit.service');
const m3Service = require('./m3.service');
const digitalLoans = require('./digitalLoan.service');

const borrowDoc = asyncHandler(async (req, res) => {
  const loan = await m3Service.borrowDigitalDoc(req.params.id, req.user, req);
  return sendSuccess(res, loan, 'Đã mượn tài liệu số', 201);
});

const returnDoc = asyncHandler(async (req, res) => {
  const { id, loanId } = req.params;
  const loan = await digitalLoans.withDocumentLock(id, () => digitalLoans.returnEarly(id, loanId, req.user, req));
  return sendSuccess(res, loan, 'Đã trả tài liệu số');
});

const renewDoc = asyncHandler(async (req, res) => {
  const { id, loanId } = req.params;
  const loan = await digitalLoans.withDocumentLock(id, doc => {
    m3Service.enforceDocumentAccess(doc, req.user, { allowStaffBypass: false });
    return digitalLoans.renew(doc, loanId, req.user, req);
  });
  return sendSuccess(res, loan, 'Đã gia hạn mượn tài liệu số');
});

const myLoans = asyncHandler(async (req, res) => {
  return sendSuccess(res, await digitalLoans.myLoans(req.user, req.query.page));
});

const listDocs = asyncHandler(async (req, res) => {
  const result = await m3Service.listDigitalDocs(req.query, req.user);
  return sendSuccess(res, result, 'Lấy danh sách tài liệu số thành công');
});

const getBookOptions = asyncHandler(async (req, res) => {
  const items = await m3Service.getBookTitleOptions();
  return sendSuccess(res, { items }, 'Lấy danh sách đầu sách liên kết thành công');
});

const getDocDetail = asyncHandler(async (req, res) => {
  const doc = await m3Service.getDigitalDocById(req.params.id, req.user);
  return sendSuccess(res, doc, 'Lấy thông tin chi tiết tài liệu thành công');
});

const uploadDoc = asyncHandler(async (req, res) => {
  const created = await m3Service.createDigitalDoc({
    file: req.file,
    body: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(
    res,
    created,
    'Tải lên tài liệu PDF thành công, đang tiến hành lập chỉ mục AI',
    201
  );
});

const updateDoc = asyncHandler(async (req, res) => {
  const updated = await m3Service.updateDigitalDoc(req.params.id, req.body, req.user, req);
  return sendSuccess(res, updated, 'Cập nhật thông tin tài liệu thành công');
});

const uploadDocVersion = asyncHandler(async (req, res) => {
  const created = await m3Service.createDocumentVersion({
    docId: req.params.id,
    file: req.file,
    body: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(
    res,
    created,
    'Tải lên phiên bản mới thành công, đang tiến hành lập chỉ mục AI',
    201
  );
});

const listDocVersions = asyncHandler(async (req, res) => {
  const result = await m3Service.listDocumentVersions(req.params.id, req.user);
  return sendSuccess(res, result, 'Lấy lịch sử phiên bản tài liệu thành công');
});

const getDocAccessLogs = asyncHandler(async (req, res) => {
  const result = await m3Service.getDocumentAccessLogs(req.params.id);
  return sendSuccess(res, result, 'Lấy nhật ký truy cập tài liệu thành công');
});

const getDocPage = asyncHandler(async (req, res) => {
  const isPreviewQuery =
    String(req.query.preview || '') === '1' ||
    String(req.query.preview || '').toLowerCase() === 'true';

  const payload = await m3Service.getPageImagePayload(req.params.id, req.params.page, {
    user: req.user,
    isPreviewQuery,
  });

  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Content-Disposition', `inline; filename="page-${payload.pageNumber}.jpg"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Page-Number', String(payload.pageNumber));
  res.setHeader('X-Page-Count', String(payload.doc.pageCount || 0));
  if (payload.isPreviewOnly) {
    res.setHeader('X-Preview-Mode', 'true');
    res.setHeader('X-Preview-Page-Limit', String(payload.previewLimit));
  }

  if (payload.pageNumber === 1) {
    m3Service.recordDocumentView(req.params.id);
    logAudit({
      actorId: req.user?._id || null,
      action: 'DOC_STREAM',
      targetType: 'DigitalDocument',
      targetId: payload.doc._id,
      metadata: {
        mode: 'page-image',
        isPreview: Boolean(payload.isPreviewOnly),
        pageNumber: payload.pageNumber,
      },
      req,
    });
  }

  return res.status(200).send(payload.buffer);
});

const getDocPageText = asyncHandler(async (req, res) => {
  const isPreviewQuery =
    String(req.query.preview || '') === '1' ||
    String(req.query.preview || '').toLowerCase() === 'true';

  const layout = await m3Service.getPageTextPayload(req.params.id, req.params.page, {
    user: req.user,
    isPreviewQuery,
    quote: typeof req.body?.quote === 'string' ? req.body.quote.slice(0, 500) : '',
  });
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, layout, 'Đã tải vị trí các từ trên trang');
});

const getProgress = asyncHandler(async (req, res) => {
  const progress = await m3Service.getReadingProgress(req.params.id, req.user._id);
  return sendSuccess(res, progress, 'Lấy tiến độ đọc thành công');
});

const updateProgress = asyncHandler(async (req, res) => {
  const progress = await m3Service.upsertReadingProgress(req.params.id, req.user._id, req.body);
  return sendSuccess(res, progress, 'Đã lưu tiến độ đọc');
});

module.exports = {
  borrowDoc, returnDoc, renewDoc, myLoans,
  listDocs,
  getBookOptions,
  getDocDetail,
  uploadDoc,
  updateDoc,
  uploadDocVersion,
  listDocVersions,
  getDocAccessLogs,
  getDocPage,
  getDocPageText,
  getProgress,
  updateProgress,
};
