import React from 'react';
import LoginPage from './LoginPage';
import RegisterPage from './RegisterPage';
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
    element: <RegisterPage />,
    isPublic: true,
    guestOnly: true,
  },
  {
    path: '/profile',
    element: <ProfilePage />,
  },
];

export default routes;
