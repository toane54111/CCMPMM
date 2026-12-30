import axiosClient from '../../shared/api/axiosClient';

export async function borrowDigitalDoc(docId) {
  return (await axiosClient.post(`/digital-docs/${docId}/loans`)).data;
}

export async function returnDigitalDoc(docId, loanId) {
  return (await axiosClient.post(`/digital-docs/${docId}/loans/${loanId}/return`)).data;
}

export async function renewDigitalDoc(docId, loanId) {
  return (await axiosClient.post(`/digital-docs/${docId}/loans/${loanId}/renew`)).data;
}

export async function getMyDigitalLoans(page = 1) {
  return (await axiosClient.get('/digital-loans/mine', { params: { page } })).data;
}

export async function listDigitalDocs(params = {}) {
  const cleanParams = {};
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== '') {
      cleanParams[key] = val;
    }
  });
  const res = await axiosClient.get('/digital-docs', { params: cleanParams });
  return res?.data || { items: [], total: 0, categories: [] };
}

export async function getDigitalDoc(docId) {
  const res = await axiosClient.get(`/digital-docs/${docId}`);
  return res?.data || null;
}

export async function getBookOptions() {
  const res = await axiosClient.get('/digital-docs/book-options');
  return res?.data?.items || [];
}

export async function uploadDigitalDoc(formData) {
  const res = await axiosClient.post('/digital-docs', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    timeout: 60000,
  });
  return res?.data || null;
}

export async function updateDigitalDoc(docId, payload) {
  const res = await axiosClient.patch(`/digital-docs/${docId}`, payload);
  return res?.data || null;
}

export async function uploadNewVersion(docId, formData) {
  const res = await axiosClient.post(`/digital-docs/${docId}/versions`, formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
    timeout: 60000,
  });
  return res?.data || null;
}

export async function getDocumentVersions(docId) {
  const res = await axiosClient.get(`/digital-docs/${docId}/versions`);
  return res?.data?.items || [];
}

export async function getDocumentAccessLogs(docId) {
  const res = await axiosClient.get(`/digital-docs/${docId}/access-logs`);
  return res?.data?.items || [];
}

export async function compareDigitalDocs(payload) {
  const res = await axiosClient.post('/ai-reader/compare', payload, {
    timeout: 60000,
  });
  return res?.data || null;
}

export async function getReadingProgress(docId) {
  const res = await axiosClient.get(`/digital-docs/${docId}/progress`);
  return res?.data || { lastReadPage: 1, bookmarks: [], highlights: [] };
}

export async function saveReadingProgress(docId, payload) {
  const res = await axiosClient.put(`/digital-docs/${docId}/progress`, payload);
  return res?.data || null;
}

export async function fetchDocPageImage(docId, pageNumber, { preview = false } = {}) {
  const blob = await axiosClient.get(`/digital-docs/${docId}/pages/${pageNumber}`, {
    params: preview ? { preview: '1' } : undefined,
    responseType: 'blob',
    timeout: 60000,
  });
  return blob;
}

export async function fetchDocPageTextLayout(docId, pageNumber, { preview = false, quote = '' } = {}) {
  const url = `/digital-docs/${docId}/pages/${pageNumber}/text`;
  const config = {
    params: preview ? { preview: '1' } : undefined,
    timeout: 30000,
  };
  const res = quote ? await axiosClient.post(url, { quote }, config) : await axiosClient.get(url, config);
  return res?.data || null;
}
