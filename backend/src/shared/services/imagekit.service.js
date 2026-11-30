const env = require('../../config/env');
const { AppError } = require('../utils/apiResponse');

const IMAGEKIT_UPLOAD_URL = 'https://upload.imagekit.io/api/v1/files/upload';

/**
 * Upload an image buffer to ImageKit Media Library using REST API v1.
 * Requires IMAGEKIT_PRIVATE_KEY to be set in .env.
 */
async function uploadImageToImageKit({
  buffer,
  originalname = 'image.jpg',
  mimetype = 'image/jpeg',
  folder,
  fileName,
  useUniqueFileName = true,
  overwriteFile = false,
}) {
  const { privateKey, folder: defaultFolder } = env.imagekit || {};
  if (!privateKey) {
    throw new AppError(
      'Chưa cấu hình IMAGEKIT_PRIVATE_KEY trong file .env ở server.',
      503,
      'IMAGEKIT_NOT_CONFIGURED'
    );
  }

  if (!buffer || buffer.length === 0) {
    throw new AppError('Tệp ảnh tải lên bị rỗng', 400, 'EMPTY_FILE');
  }

  const targetFolder = (folder || defaultFolder || '/SmartLib/covers').trim();
  const base64Data = `data:${mimetype};base64,${buffer.toString('base64')}`;
  const safeName = String(fileName || `${Date.now()}-${originalname}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100);

  const form = new FormData();
  form.append('file', base64Data);
  form.append('fileName', safeName);
  form.append('folder', targetFolder);
  form.append('useUniqueFileName', useUniqueFileName ? 'true' : 'false');
  if (overwriteFile) {
    form.append('overwriteFile', 'true');
  }

  const authHeader = `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}`;
  const response = await fetch(IMAGEKIT_UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
    },
    body: form,
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result?.url) {
    throw new AppError(
      result?.message || 'Không thể tải ảnh lên ImageKit',
      response.status || 502,
      'IMAGEKIT_UPLOAD_FAILED'
    );
  }

  return {
    url: result.url,
    thumbnailUrl: result.thumbnailUrl || result.url,
    fileId: result.fileId,
    name: result.name,
  };
}

module.exports = {
  uploadImageToImageKit,
};
