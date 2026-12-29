import axios from 'axios';

export const TOKEN_STORAGE_KEY = 'smartlib_access_token';
export const USER_STORAGE_KEY = 'smartlib_user';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

const axiosClient = axios.create({
  baseURL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

axiosClient.interceptors.request.use(
  (config) => {
    const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

export function isSessionInvalid(status, code) {
  return status === 401 || (status === 403 && code === 'ACCOUNT_SUSPENDED');
}

axiosClient.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const payload = error?.response?.data;
    const status = error?.response?.status;
    const message =
      payload?.message ||
      error?.message ||
      'Không thể kết nối tới máy chủ SmartLib AI';

    const wrappedError = new Error(message);
    wrappedError.statusCode = status || 500;
    wrappedError.errorCode = payload?.errorCode || 'REQUEST_FAILED';
    wrappedError.details = payload?.details;
    wrappedError.response = error?.response;

    const current = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (isSessionInvalid(status, wrappedError.errorCode) && current && error.config?.headers?.Authorization === 'Bearer ' + current) {
      window.dispatchEvent(new CustomEvent('smartlib:unauthorized'));
    }

    return Promise.reject(wrappedError);
  }
);

export function getApiBaseUrl() {
  return baseURL;
}

export default axiosClient;
