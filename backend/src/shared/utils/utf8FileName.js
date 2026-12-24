/**
 * Recover UTF-8 filenames that Multer / Busboy decoded as Latin-1 (ISO-8859-1).
 * Safely leaves already-valid Unicode or non-UTF8 strings untouched.
 */
function decodeUtf8FileName(raw = '') {
  const str = String(raw || '');
  if (!str) return '';

  for (let i = 0; i < str.length; i += 1) {
    if (str.charCodeAt(i) > 0xff) {
      return str;
    }
  }

  if (!/[\x80-\xff]/.test(str)) {
    return str;
  }

  const latin1Buf = Buffer.from(str, 'latin1');
  const decoded = latin1Buf.toString('utf8');
  if (decoded.includes('\uFFFD')) {
    return str;
  }
  if (!Buffer.from(decoded, 'utf8').equals(latin1Buf)) {
    return str;
  }
  return decoded;
}

module.exports = {
  decodeUtf8FileName,
};

