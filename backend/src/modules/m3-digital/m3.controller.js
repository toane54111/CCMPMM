const fs = require('fs');
const { sendSuccess, asyncHandler } = require('../../shared/utils/apiResponse');
const m3Service = require('./m3.service');

function buildInlineContentDisposition(fileName) {
  const fallback = String(fileName || 'document.pdf').replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(fileName || 'document.pdf');
  return `inline; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function buildAttachmentContentDisposition(fileName) {
  const fallback = String(fileName || 'document.pdf').replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(fileName || 'document.pdf');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) {
    return null;
  }
  const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
  const start = startStr ? Number.parseInt(startStr, 10) : 0;
  const end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
  if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= totalSize) {
    return { invalid: true };
  }
  const clampedEnd = Math.min(end, totalSize - 1);
  if (clampedEnd < start) {
    return { invalid: true };
  }
  return { start, end: clampedEnd, invalid: false };
}

const listDocs = asyncHandler(async (req, res) => {
  const result = await m3Service.listDigitalDocs(req.query);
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
  });
  return sendSuccess(
    res,
    created,
    'Tải lên tài liệu PDF thành công, đang tiến hành lập chỉ mục AI',
    201
  );
});

const streamDoc = asyncHandler(async (req, res) => {
  const isPreviewQuery =
    String(req.query.preview || '') === '1' ||
    String(req.query.preview || '').toLowerCase() === 'true';

  const payload = await m3Service.getStreamPayload(req.params.id, {
    user: req.user,
    isPreviewQuery,
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', buildInlineContentDisposition(payload.fileName));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (payload.isPreview) {
    res.setHeader('X-Preview-Mode', 'true');
    res.setHeader('X-Preview-Page-Limit', String(payload.previewPageLimit));
  }

  const totalSize = payload.mode === 'buffer' ? payload.buffer.length : payload.fileSize;
  const range = parseByteRange(req.headers.range, totalSize);

  if (!req.headers.range || (range && range.start === 0)) {
    m3Service.recordDocumentView(req.params.id);
  }

  if (range && range.invalid) {
    res.status(416).setHeader('Content-Range', `bytes */${totalSize}`);
    return res.end();
  }

  if (range) {
    const chunkSize = range.end - range.start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${totalSize}`);
    res.setHeader('Content-Length', String(chunkSize));

    if (payload.mode === 'buffer') {
      return res.send(payload.buffer.subarray(range.start, range.end + 1));
    }
    return fs.createReadStream(payload.filePath, { start: range.start, end: range.end }).pipe(res);
  }

  res.status(200);
  res.setHeader('Content-Length', String(totalSize));

  if (payload.mode === 'buffer') {
    return res.send(payload.buffer);
  }
  return fs.createReadStream(payload.filePath).pipe(res);
});

const downloadDoc = asyncHandler(async (req, res) => {
  const payload = await m3Service.getDownloadPayload(req.params.id);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', buildAttachmentContentDisposition(payload.fileName));
  res.setHeader('Cache-Control', 'private, no-store');

  return fs.createReadStream(payload.filePath).pipe(res);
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
  listDocs,
  getBookOptions,
  getDocDetail,
  uploadDoc,
  streamDoc,
  downloadDoc,
  getProgress,
  updateProgress,
};
