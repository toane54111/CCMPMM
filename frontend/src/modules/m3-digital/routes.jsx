import React from 'react';
import DigitalRepoPage from './DigitalRepoPage';
import SplitPdfReaderPage from './SplitPdfReaderPage';

export const routes = [
  {
    path: '/digital',
    element: <DigitalRepoPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER', 'LIBRARIAN'],
  },
  {
    path: '/digital/:id',
    element: <SplitPdfReaderPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER', 'LIBRARIAN'],
  },
  {
    path: '/digital/read/:id',
    element: <SplitPdfReaderPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER', 'LIBRARIAN'],
  },
];

export default routes;
