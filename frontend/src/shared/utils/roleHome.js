export function getHomeRouteByRole(role) {
  if (role === 'ADMIN') return '/admin/analytics';
  if (role === 'LIBRARIAN') return '/librarian/pos';
  return '/catalog';
}

export function isPathAllowedForRole(pathname = '', role = 'READER') {
  if (!pathname || pathname === '/' || pathname === '/login' || pathname === '/register') {
    return false;
  }
  if (pathname.startsWith('/profile')) return true;

  if (role === 'ADMIN') {
    return pathname.startsWith('/admin/');
  }
  if (role === 'LIBRARIAN') {
    return (
      pathname.startsWith('/librarian/') || pathname === '/digital' || pathname.startsWith('/digital/') ||
      pathname.startsWith('/admin/analytics')
    );
  }
  return (
    !pathname.startsWith('/admin/') &&
    !pathname.startsWith('/librarian/')
  );
}

