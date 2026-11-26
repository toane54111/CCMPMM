import React, { useMemo } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ConfigProvider, Result, Spin, Button } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './shared/context/AuthContext';
import { SocketProvider } from './shared/context/SocketContext';
import { PdfReaderBridgeProvider } from './shared/context/PdfReaderBridgeContext';
import MainLayout from './shared/layouts/MainLayout';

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
            <Button type="primary" href="/catalog">
              Về trang chủ
            </Button>
          }
        />
      </MainLayout>
    );
  }

  return children;
}

function GuestOnlyRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Spin size="large" />
      </div>
    );
  }
  if (isAuthenticated) {
    return <Navigate to="/catalog" replace />;
  }
  return children;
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
        element={<Navigate to={hasCatalogRoute ? '/catalog' : '/profile'} replace />}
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

export default function App() {
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#4f46e5',
          borderRadius: 8,
        },
      }}
    >
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SocketProvider>
            <PdfReaderBridgeProvider>
              <BrowserRouter>
                <AppRoutes />
              </BrowserRouter>
            </PdfReaderBridgeProvider>
          </SocketProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ConfigProvider>
  );
}
