import React from 'react';
import DigitalRepoPage from './DigitalRepoPage';
import SplitPdfReaderPage from './SplitPdfReaderPage';

export const routes = [
  {
    path: '/digital',
    element: <DigitalRepoPage />,
  },
  {
    path: '/digital/:id',
    element: <SplitPdfReaderPage />,
  },
  {
    path: '/digital/read/:id',
    element: <SplitPdfReaderPage />,
  },
];

export default routes;
