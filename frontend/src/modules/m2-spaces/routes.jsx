import React from 'react';
import SpaceBookingMapPage from './SpaceBookingMapPage';
import MyBookingsPage from './MyBookingsPage';
import CheckinKioskPage from './CheckinKioskPage';

export const routes = [
  {
    path: '/spaces',
    element: <SpaceBookingMapPage />,
  },
  {
    path: '/my-bookings',
    element: <MyBookingsPage />,
  },
  {
    path: '/spaces/kiosk',
    element: <CheckinKioskPage />,
    roles: ['LIBRARIAN', 'ADMIN'],
  },
];

export default routes;
