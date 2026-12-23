import React from 'react';
import SyllabusMatcherPage from './SyllabusMatcherPage';
import AdminPolicyPage from './AdminPolicyPage';
import AdminUsersPage from './AdminUsersPage';
import AdminAuditLogsPage from './AdminAuditLogsPage';
import AnalyticsDashboardPage from './AnalyticsDashboardPage';

export const routes = [
  {
    path: '/syllabus',
    element: <SyllabusMatcherPage />,
    roles: ['READER'],
  },
  {
    path: '/admin/analytics',
    element: <AnalyticsDashboardPage />,
    roles: ['ADMIN', 'LIBRARIAN'],
  },
  {
    path: '/admin/policies',
    element: <AdminPolicyPage />,
    roles: ['ADMIN'],
  },
  {
    path: '/admin/users',
    element: <AdminUsersPage />,
    roles: ['ADMIN'],
  },
  {
    path: '/admin/audit-logs',
    element: <AdminAuditLogsPage />,
    roles: ['ADMIN'],
  },
];

export default routes;
