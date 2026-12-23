import React, { useEffect, useMemo } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ConfigProvider, Result, Spin, Button, theme as antdTheme } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './shared/context/AuthContext';
import { SocketProvider } from './shared/context/SocketContext';
import { PdfReaderBridgeProvider } from './shared/context/PdfReaderBridgeContext';
import { ThemeProvider, useThemeMode } from './shared/context/ThemeContext';
import MainLayout from './shared/layouts/MainLayout';
import { getHomeRouteByRole } from './shared/utils/roleHome';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

// Dynamically collect routes from ./modules/*/routes.jsx without modifying App.jsx
const moduleRouteModules = import.meta.glob('./modules/*/routes.jsx', { eager: true });

function collectModuleRoutes() {
  const collected = [];
  for (const mod of Object.values(moduleRouteModules)) {
    const routeList = mod?.default || mod?.routes || [];
    if (Array.isArray(routeList)) {
      collected.push(...routeList);
    }
  }
  return collected;
}

function RequireAuth({ children, roles }) {
  const { isAuthenticated, user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Spin size="large" tip="Đang tải phiên làm việc..." />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (Array.isArray(roles) && roles.length > 0 && !roles.includes(user?.role)) {
    return (
      <MainLayout>
        <Result
          status="403"
          title="Không có quyền truy cập"
          subTitle="Tài khoản của bạn không được phân quyền vào khu vực này."
          extra={
            <Link to={getHomeRouteByRole(user?.role)}>
              <Button type="primary">Về trang chủ</Button>
            </Link>
          }
        />
      </MainLayout>
    );
  }

  return children;
}

function GuestOnlyRoute({ children }) {
  const { isAuthenticated, user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Spin size="large" />
      </div>
    );
  }
  if (isAuthenticated) {
    return <Navigate to={getHomeRouteByRole(user?.role)} replace />;
  }
  return children;
}

function PublicOrRoleGuard({ children, roles }) {
  const { isAuthenticated, user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Spin size="large" tip="Đang tải phiên làm việc..." />
      </div>
    );
  }

  // Unauthenticated Guest is allowed into public routes
  if (!isAuthenticated) {
    return children;
  }

  // Authenticated user must match allowed roles (so ADMIN / LIBRARIAN stay isolated from READER pages)
  if (Array.isArray(roles) && roles.length > 0 && !roles.includes(user?.role)) {
    return (
      <MainLayout>
        <Result
          status="403"
          title="Không có quyền truy cập"
          subTitle="Tài khoản của bạn không được phân quyền vào khu vực này."
          extra={
            <Link to={getHomeRouteByRole(user?.role)}>
              <Button type="primary">Về trang chủ</Button>
            </Link>
          }
        />
      </MainLayout>
    );
  }

  return children;
}

function HomeRedirect({ hasCatalogRoute }) {
  const { isAuthenticated, user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Spin size="large" />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to={hasCatalogRoute ? '/catalog' : '/login'} replace />;
  }
  const target = getHomeRouteByRole(user?.role);
  return <Navigate to={target === '/catalog' && !hasCatalogRoute ? '/profile' : target} replace />;
}

function NotFoundOrPendingFallback() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return (
    <MainLayout>
      <Result
        status="info"
        title="Trang chưa khả dụng hoặc đang được tích hợp"
        subTitle="Hãy kiểm tra lại đường dẫn hoặc truy cập Hồ sơ & Thẻ QR 60s."
        extra={
          <Button type="primary" href="/profile">
            Mở Hồ sơ & Thẻ QR
          </Button>
        }
      />
    </MainLayout>
  );
}

function AppRoutes() {
  const moduleRoutes = useMemo(() => collectModuleRoutes(), []);
  const hasCatalogRoute = moduleRoutes.some((r) => r.path === '/catalog');

  return (
    <Routes>
      <Route
        path="/"
        element={<HomeRedirect hasCatalogRoute={hasCatalogRoute} />}
      />

      {moduleRoutes.map((route) => {
        if (!route?.path || !route?.element) return null;

        let element = route.element;

        if (route.isPublic) {
          if (route.guestOnly) {
            element = <GuestOnlyRoute>{element}</GuestOnlyRoute>;
          }
          if (route.useLayout) {
            element = <MainLayout>{element}</MainLayout>;
          }
          if (!route.guestOnly && Array.isArray(route.roles) && route.roles.length > 0) {
            element = <PublicOrRoleGuard roles={route.roles}>{element}</PublicOrRoleGuard>;
          }
        } else {
          const wrappedWithLayout =
            route.useLayout === false ? element : <MainLayout>{element}</MainLayout>;
          element = <RequireAuth roles={route.roles}>{wrappedWithLayout}</RequireAuth>;
        }

        return <Route key={route.path} path={route.path} element={element} />;
      })}

      <Route path="*" element={<NotFoundOrPendingFallback />} />
    </Routes>
  );
}

function ThemedApp() {
  const { isDark } = useThemeMode();
  const { pathname } = useLocation();
  const isAuthGuestPage = pathname === '/login' || pathname === '/register';
  const effectiveDark = isDark && !isAuthGuestPage;

  useEffect(() => {
    const root = document.documentElement;
    if (effectiveDark) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
  }, [effectiveDark]);

  return (
    <ConfigProvider
      theme={{
        algorithm: effectiveDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: effectiveDark
          ? {
              colorPrimary: '#6366f1',
              colorInfo: '#6366f1',
              colorBgBase: '#0f172a',
              colorBgContainer: '#1e293b',
              colorBgElevated: '#1e293b',
              colorBorder: '#334155',
              colorBorderSecondary: '#334155',
              colorText: '#f1f5f9',
              colorTextSecondary: '#94a3b8',
              borderRadius: 10,
            }
          : {
              colorPrimary: '#4f46e5',
              colorInfo: '#4f46e5',
              colorTextSecondary: '#475569',
              borderRadius: 10,
            },
        components: {
          Card: {
            headerFontSize: 15,
          },
          Button: {
            fontWeight: 500,
          },
          Layout: {
            headerBg: effectiveDark ? '#0f172a' : '#ffffff',
            siderBg: effectiveDark ? '#0f172a' : '#ffffff',
            bodyBg: effectiveDark ? '#0b1120' : '#f8fafc',
          },
          Menu: {
            darkItemBg: '#0f172a',
            darkSubMenuItemBg: '#0f172a',
          },
        },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SocketProvider>
            <PdfReaderBridgeProvider>
              <AppRoutes />
            </PdfReaderBridgeProvider>
          </SocketProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ConfigProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <ThemedApp />
      </BrowserRouter>
    </ThemeProvider>
  );
}
