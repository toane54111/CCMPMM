import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import axiosClient, { isSessionInvalid, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../api/axiosClient';

import { useQueryClient } from '@tanstack/react-query';
import { clearPageCache } from '../../modules/m3-digital/pageCache';

// Never reuse credentials shared between tabs by older builds.
localStorage.removeItem(TOKEN_STORAGE_KEY);
localStorage.removeItem(USER_STORAGE_KEY);

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    const raw = sessionStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

export function AuthProvider({ children }) {
  const queries = useQueryClient();
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_STORAGE_KEY) || '');
  const [user, setUser] = useState(() => readStoredUser());
  const [loading, setLoading] = useState(() => Boolean(sessionStorage.getItem(TOKEN_STORAGE_KEY)));

  const persistAuth = useCallback((nextToken, nextUser) => {
    if ((nextToken || '') !== (sessionStorage.getItem(TOKEN_STORAGE_KEY) || '')) {
      queries.clear();
      clearPageCache();
    }
    if (nextToken) {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      setToken(nextToken);
    } else {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      setToken('');
    }

    if (nextUser) {
      sessionStorage.setItem(USER_STORAGE_KEY, JSON.stringify(nextUser));
      setUser(nextUser);
    } else {
      sessionStorage.removeItem(USER_STORAGE_KEY);
      setUser(null);
    }
  }, [queries]);

  const logout = useCallback(() => {
    persistAuth('', null);
  }, [persistAuth]);

  const refreshUser = useCallback(async () => {
    const currentToken = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!currentToken) {
      setLoading(false);
      return null;
    }

    try {
      const res = await axiosClient.get('/auth/me');
      const nextUser = res?.data?.user || res?.data || null;
      if (nextUser && sessionStorage.getItem(TOKEN_STORAGE_KEY) === currentToken) {
        persistAuth(currentToken, nextUser);
      }
      return nextUser;
    } catch (err) {
      if (isSessionInvalid(err?.statusCode, err?.errorCode) && sessionStorage.getItem(TOKEN_STORAGE_KEY) === currentToken) {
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

  const enter = useCallback(
    async (method, payload) => {
      const res = await axiosClient.post('/auth/' + method, payload);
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
      enter,
      logout,
      refreshUser,
    }),
    [user, token, loading, login, enter, logout, refreshUser]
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
