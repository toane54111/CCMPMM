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
  },
  {
    path: '/books/:id',
    element: <BookDetailPage />,
  },
  {
    path: '/catalog/:id',
    element: <BookDetailPage />,
  },
  {
    path: '/my-loans',
    element: <MyLoansPage />,
    roles: ['READER'],
  },
  {
    path: '/librarian/pos',
    element: <LibrarianPosPage />,
    roles: ['LIBRARIAN', 'ADMIN'],
  },
  {
    path: '/librarian/inventory',
    element: <InventoryManagePage />,
    roles: ['LIBRARIAN', 'ADMIN'],
  },
];

export default routes;
