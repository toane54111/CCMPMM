import React from 'react';
import SyllabusMatcherPage from './SyllabusMatcherPage';
import AdminPolicyPage from './AdminPolicyPage';
import AdminUsersPage from './AdminUsersPage';
import AdminAuditLogsPage from './AdminAuditLogsPage';
import AnalyticsDashboardPage from './AnalyticsDashboardPage';
import PersonalShelfPage from './PersonalShelfPage';
import ReaderSupportPage from './ReaderSupportPage';
import StaffFeedbackPage from './StaffFeedbackPage';

export const routes = [
  {
    path: '/syllabus',
    element: <SyllabusMatcherPage />,
    roles: ['READER'],
  },
  {
    path: '/shelf',
    element: <PersonalShelfPage />,
    roles: ['READER'],
  },
  {
    path: '/support',
    element: <ReaderSupportPage />,
    roles: ['READER'],
  },
  {
    path: '/staff/feedback',
    element: <StaffFeedbackPage />,
    roles: ['LIBRARIAN', 'ADMIN'],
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
