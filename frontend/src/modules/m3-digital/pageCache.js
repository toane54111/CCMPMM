import { fetchDocPageImage, fetchDocPageTextLayout } from './m3Api';

const pageUrlCache = new Map();
const pageLayoutCache = new Map();

export function loadPageObjectUrl(docId, pageNumber, preview) {
  const key = `${docId}:${pageNumber}:${preview ? 'preview' : 'full'}`;
  if (!pageUrlCache.has(key)) {
    const promise = fetchDocPageImage(docId, pageNumber, { preview })
      .then((blob) => URL.createObjectURL(blob))
      .catch((err) => {
        pageUrlCache.delete(key);
        throw err;
      });
    pageUrlCache.set(key, promise);
  }
  return pageUrlCache.get(key);
}

export function loadPageTextLayout(docId, pageNumber, preview) {
  const key = `${docId}:${pageNumber}:${preview ? 'preview' : 'full'}`;
  if (!pageLayoutCache.has(key)) {
    const promise = fetchDocPageTextLayout(docId, pageNumber, { preview }).catch((err) => {
      pageLayoutCache.delete(key);
      throw err;
    });
    pageLayoutCache.set(key, promise);
  }
  return pageLayoutCache.get(key);
}

export function clearPageCache() {
  for (const pending of pageUrlCache.values()) {
    pending.then(url => URL.revokeObjectURL(url)).catch(() => {});
  }
  pageUrlCache.clear();
  pageLayoutCache.clear();
}
