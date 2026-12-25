import axiosClient from './axiosClient';

function compact(params = {}) {
  const clean = {};
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') clean[key] = value;
  });
  return clean;
}

// ===== Personal Shelf =====
export async function getShelf() {
  const res = await axiosClient.get('/shelf');
  return res?.data || { items: [] };
}

export async function lookupShelf({ itemType, targetId }) {
  const res = await axiosClient.get('/shelf/lookup', {
    params: compact({ itemType, targetId }),
  });
  return res?.data?.item || null;
}

export async function addToShelf(payload) {
  const res = await axiosClient.post('/shelf', payload);
  return res?.data || null;
}

export async function deleteShelfItem(itemId) {
  const res = await axiosClient.delete(`/shelf/${itemId}`);
  return res?.data || null;
}

export async function addShelfNote(itemId, payload) {
  const res = await axiosClient.post(`/shelf/${itemId}/notes`, payload);
  return res?.data || null;
}

export async function deleteShelfNote(itemId, noteId) {
  const res = await axiosClient.delete(`/shelf/${itemId}/notes/${noteId}`);
  return res?.data || null;
}

// ===== Reviews =====
export async function listReviews(params) {
  const res = await axiosClient.get('/reviews', { params: compact(params) });
  return (
    res?.data || {
      summary: { averageRating: 0, total: 0 },
      items: [],
      myReview: null,
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    }
  );
}

export async function submitReview(payload) {
  const res = await axiosClient.post('/reviews', payload);
  return res?.data || null;
}

export async function listStaffReviews(params = {}) {
  const res = await axiosClient.get('/staff/reviews', { params: compact(params) });
  return res?.data || { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } };
}

export async function moderateReview(reviewId, payload) {
  const res = await axiosClient.patch(`/staff/reviews/${reviewId}/hide`, payload);
  return res?.data || null;
}

// ===== Reader Support Tickets =====
export async function createSupportTicket(payload) {
  const isFormData = typeof FormData !== 'undefined' && payload instanceof FormData;
  const res = await axiosClient.post(
    '/support-tickets',
    payload,
    isFormData
      ? { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 }
      : undefined
  );
  return res?.data || null;
}

export async function getMySupportTickets() {
  const res = await axiosClient.get('/support-tickets/my');
  return res?.data?.items || [];
}

export async function listStaffTickets(params = {}) {
  const res = await axiosClient.get('/support-tickets', { params: compact(params) });
  return (
    res?.data || {
      items: [],
      counts: { all: 0, NEW: 0, IN_PROGRESS: 0, RESOLVED: 0 },
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
    }
  );
}

export async function updateSupportTicketStatus(ticketId, payload) {
  const res = await axiosClient.patch(`/support-tickets/${ticketId}/status`, payload);
  return res?.data || null;
}
