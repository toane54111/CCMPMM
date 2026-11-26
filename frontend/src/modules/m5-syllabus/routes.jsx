import React from 'react';
import SyllabusMatcherPage from './SyllabusMatcherPage';
import AdminPolicyPage from './AdminPolicyPage';
import AdminUsersPage from './AdminUsersPage';
import AnalyticsDashboardPage from './AnalyticsDashboardPage';

export const routes = [
  {
    path: '/syllabus',
    element: <SyllabusMatcherPage />,
  },
  {
    path: '/admin/analytics',
    element: <AnalyticsDashboardPage />,
    roles: ['ADMIN', 'LIBRARIAN'],
  },
  {
    path: '/admin/policies',
    element: <AdminPolicyPage />,
    roles: ['ADMIN', 'LIBRARIAN'],
  },
  {
    path: '/admin/users',
    element: <AdminUsersPage />,
    roles: ['ADMIN'],
  },
];

export default routes;
