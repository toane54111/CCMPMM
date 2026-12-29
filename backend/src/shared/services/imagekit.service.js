const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const env = require('../../config/env');
const { AppError } = require('../utils/apiResponse');

const IMAGEKIT_UPLOAD_URL = 'https://upload.imagekit.io/api/v1/files/upload';

// Serve only re-encoded raster images from a dedicated directory, never the upload root.
async function saveLocalImage(buffer) {
  const signature = buffer.subarray(0, 12);
  const raster = signature.subarray(0, 3).toString('hex') === 'ffd8ff' ||
    signature.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ||
    (signature.toString('ascii', 0, 4) === 'RIFF' && signature.toString('ascii', 8) === 'WEBP');
  const image = raster && await loadImage(buffer).catch(() => null);
  if (!image?.width || !image?.height || image.width * image.height > 25000000) {
    throw new AppError('Ảnh JPG, PNG hoặc WebP không hợp lệ hoặc quá lớn.', 400, 'INVALID_IMAGE');
  }
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const name = randomUUID() + '.webp';
  const dir = path.join(env.uploadsDir, 'public-images');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), await canvas.encode('webp', 88), { flag: 'wx' });
  const origin = (process.env.PUBLIC_BACKEND_URL || 'http://localhost:' + env.port).replace(/\/+$/, '');
  const url = origin + '/images/' + name;
  return { url, thumbnailUrl: url, fileId: name, name };
}

// Use ImageKit when configured and local storage otherwise.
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
  if (!buffer || buffer.length === 0) {
    throw new AppError('Tệp ảnh tải lên bị rỗng', 400, 'EMPTY_FILE');
  }

  if (!privateKey) return saveLocalImage(buffer);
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
      'Không thể tải ảnh lên máy chủ lưu trữ',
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
