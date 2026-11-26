import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import axiosClient, { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../api/axiosClient';

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [user, setUser] = useState(() => readStoredUser());
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)));

  const persistAuth = useCallback((nextToken, nextUser) => {
    if (nextToken) {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      setToken(nextToken);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      setToken('');
    }

    if (nextUser) {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
      setUser(nextUser);
    } else {
      localStorage.removeItem(USER_STORAGE_KEY);
      setUser(null);
    }
  }, []);

  const logout = useCallback(() => {
    persistAuth('', null);
  }, [persistAuth]);

  const refreshUser = useCallback(async () => {
    const currentToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!currentToken) {
      setLoading(false);
      return null;
    }

    try {
      const res = await axiosClient.get('/auth/me');
      const nextUser = res?.data?.user || res?.data || null;
      if (nextUser) {
        persistAuth(currentToken, nextUser);
      }
      return nextUser;
    } catch (err) {
      if (err?.statusCode === 401) {
        logout();
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, [logout, persistAuth]);

  useEffect(() => {
    if (token) {
      refreshUser();
    } else {
      setLoading(false);
    }
  }, [token, refreshUser]);

  useEffect(() => {
    const handleUnauthorized = () => {
      logout();
    };
    window.addEventListener('smartlib:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('smartlib:unauthorized', handleUnauthorized);
  }, [logout]);

  const login = useCallback(
    async (credentials) => {
      const res = await axiosClient.post('/auth/login', credentials);
      const nextToken = res?.data?.token;
      const nextUser = res?.data?.user;
      persistAuth(nextToken, nextUser);
      return nextUser;
    },
    [persistAuth]
  );

  const register = useCallback(
    async (payload) => {
      const res = await axiosClient.post('/auth/register', payload);
      const nextToken = res?.data?.token;
      const nextUser = res?.data?.user;
      persistAuth(nextToken, nextUser);
      return nextUser;
    },
    [persistAuth]
  );

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      isAuthenticated: Boolean(token && user),
      login,
      register,
      logout,
      refreshUser,
    }),
    [user, token, loading, login, register, logout, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export default AuthContext;
