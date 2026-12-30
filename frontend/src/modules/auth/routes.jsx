import React from 'react';
import LoginPage from './LoginPage';
import { Navigate } from 'react-router-dom';
import ProfilePage from './ProfilePage';

export const routes = [
  {
    path: '/login',
    element: <LoginPage />,
    isPublic: true,
    guestOnly: true,
  },
  {
    path: '/register',
    element: <Navigate to="/login" replace />,
    isPublic: true,
    guestOnly: true,
  },
  {
    path: '/profile',
    element: <ProfilePage />,
  },
];

export default routes;
