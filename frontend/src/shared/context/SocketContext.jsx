import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { notification as antdNotification } from 'antd';
import axiosClient from '../api/axiosClient';
import { useAuth } from './AuthContext';

const SocketContext = createContext(null);

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

export function SocketProvider({ children }) {
  const { user, token, isAuthenticated } = useAuth();
  const socketRef = useRef(null);
  const [socketInstance, setSocketInstance] = useState(null);
  const [connected, setConnected] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const refreshNotifications = useCallback(async () => {
    if (!isAuthenticated) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    try {
      const res = await axiosClient.get('/notifications');
      const items = res?.data?.items || [];
      const count = res?.data?.unreadCount ?? items.filter((n) => !n.isRead).length;
      setNotifications(items);
      setUnreadCount(count);
    } catch (err) {
      // Ignore silent polling failure
    }
  }, [isAuthenticated]);

  useEffect(() => {
    refreshNotifications();
  }, [refreshNotifications]);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
        setSocketInstance(null);
        setConnected(false);
      }
      return undefined;
    }

    const s = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      autoConnect: true,
    });

    socketRef.current = s;
    setSocketInstance(s);

    s.on('connect', () => {
      setConnected(true);
      if (user?._id) {
        s.emit('join:user', user._id);
      }
    });

    s.on('disconnect', () => {
      setConnected(false);
    });

    s.on('notification:new', (payload) => {
      if (!payload) return;
      setNotifications((prev) => [payload, ...prev].slice(0, 50));
      setUnreadCount((prev) => prev + 1);
      antdNotification.info({
        message: payload.title || 'Thông báo mới',
        description: payload.message,
        placement: 'topRight',
        duration: 4.5,
      });
    });

    return () => {
      s.disconnect();
      socketRef.current = null;
      setSocketInstance(null);
      setConnected(false);
    };
  }, [isAuthenticated, token, user?._id]);

  const joinSpaceMap = useCallback((date, shiftId) => {
    if (socketRef.current && date && shiftId) {
      socketRef.current.emit('join:space_map', { date, shiftId });
    }
  }, []);

  const leaveSpaceMap = useCallback((date, shiftId) => {
    if (socketRef.current && date && shiftId) {
      socketRef.current.emit('leave:space_map', { date, shiftId });
    }
  }, []);

  const joinDoc = useCallback((docId) => {
    if (socketRef.current && docId) {
      socketRef.current.emit('join:doc', docId);
    }
  }, []);

  const markAsRead = useCallback(async (notificationId) => {
    try {
      await axiosClient.patch(`/notifications/${notificationId}/read`);
      setNotifications((prev) =>
        prev.map((item) => (item._id === notificationId ? { ...item, isRead: true } : item))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch (err) {
      // ignore
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    try {
      await axiosClient.patch('/notifications/read-all');
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      // ignore
    }
  }, []);

  const value = useMemo(
    () => ({
      socket: socketInstance,
      connected,
      notifications,
      unreadCount,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      joinSpaceMap,
      leaveSpaceMap,
      joinDoc,
    }),
    [
      socketInstance,
      connected,
      notifications,
      unreadCount,
      refreshNotifications,
      markAsRead,
      markAllAsRead,
      joinSpaceMap,
      leaveSpaceMap,
      joinDoc,
    ]
  );

  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used inside SocketProvider');
  }
  return ctx;
}

export default SocketContext;
