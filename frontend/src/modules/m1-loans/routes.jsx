import React from 'react';
import CatalogPage from './CatalogPage';
import BookDetailPage from './BookDetailPage';
import MyLoansPage from './MyLoansPage';
import LibrarianPosPage from './LibrarianPosPage';
import InventoryManagePage from './InventoryManagePage';

export const routes = [
  {
    path: '/catalog',
    element: <CatalogPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER'],
  },
  {
    path: '/books/:id',
    element: <BookDetailPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER'],
  },
  {
    path: '/catalog/:id',
    element: <BookDetailPage />,
    isPublic: true,
    useLayout: true,
    roles: ['READER'],
  },
  {
    path: '/my-loans',
    element: <MyLoansPage />,
    roles: ['READER'],
  },
  {
    path: '/librarian/pos',
    element: <LibrarianPosPage />,
    roles: ['LIBRARIAN'],
  },
  {
    path: '/librarian/inventory',
    element: <InventoryManagePage />,
    roles: ['LIBRARIAN'],
  },
];

export default routes;
