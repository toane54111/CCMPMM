import axiosClient from '../../shared/api/axiosClient';

export const m2Api = {
  getShifts: () => axiosClient.get('/shifts'),
  createShift: (data) => axiosClient.post('/shifts', data),

  getSpaceMap: (params) => axiosClient.get('/spaces/map', { params }),
  createSpace: (data) => axiosClient.post('/spaces', data),
  toggleMaintenance: (spaceId, data) => axiosClient.patch(`/spaces/${spaceId}/maintenance`, data),

  createBooking: (data) => axiosClient.post('/bookings', data),
  getMyBookings: () => axiosClient.get('/bookings/my'),
  getAllBookings: (params) => axiosClient.get('/bookings/all', { params }),
  getKioskToday: () => axiosClient.get('/bookings/kiosk/today'),

  respondInvite: (bookingId, response) =>
    axiosClient.post(`/bookings/${bookingId}/respond-invite`, { response }),
  addMember: (bookingId, studentCode) =>
    axiosClient.post(`/bookings/${bookingId}/add-member`, { studentCode }),

  checkinQr: (bookingId, payload) =>
    axiosClient.post(`/bookings/${bookingId}/checkin-qr`, payload),
  checkinAutoQr: (payload) => axiosClient.post('/bookings/checkin-qr', payload),

  checkoutEarly: (bookingId) => axiosClient.post(`/bookings/${bookingId}/checkout-early`),
  cancelBooking: (bookingId, reason) =>
    axiosClient.delete(`/bookings/${bookingId}`, { data: { reason } }),

  runNoShowSweep: (payload = {}) => axiosClient.post('/bookings/run-noshow-sweep', payload),
  getDemoUsers: () => axiosClient.get('/auth/demo-picker'),
};

export default m2Api;
