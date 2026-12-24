import React, { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Button,
  Dropdown,
  Layout,
  List,
  Menu,
  Modal,
  Popover,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  AuditOutlined,
  BarChartOutlined,
  BellOutlined,
  BookOutlined,
  CalendarOutlined,
  CompassOutlined,
  DatabaseOutlined,
  EyeOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  LoginOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoonOutlined,
  QrcodeOutlined,
  ReadOutlined,
  ScanOutlined,
  SettingOutlined,
  ShopOutlined,
  SunOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useThemeMode } from '../context/ThemeContext';
import DynamicStudentQrCard from '../components/DynamicStudentQrCard';
import { getHomeRouteByRole } from '../utils/roleHome';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const ROLE_LABELS = {
  ADMIN: { label: 'Quản trị viên', className: 'bg-slate-800 text-white' },
  LIBRARIAN: { label: 'Thủ thư', className: 'bg-slate-200 text-slate-800' },
  READER: { label: 'Reader', className: 'bg-slate-100 text-slate-700 border border-slate-200' },
  GUEST: { label: 'Khách', className: 'bg-slate-100 text-slate-700 border border-slate-200' },
};

export default function MainLayout({ children }) {
  const { user, isAuthenticated, logout } = useAuth();
  const { connected, notifications, unreadCount, markAsRead, markAllAsRead } = useSocket();
  const { isDark, toggleTheme } = useThemeMode();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const isGuest = !isAuthenticated || !user;
  const role = isGuest ? 'GUEST' : user?.role || 'READER';
  const isStaff = role === 'LIBRARIAN' || role === 'ADMIN';
  const isAdmin = role === 'ADMIN';

  const navItems = useMemo(() => {
    const guestItems = [
      {
        key: '/catalog',
        icon: <BookOutlined />,
        label: <Link to="/catalog">Kho sách</Link>,
      },
      {
        key: '/digital',
        icon: <FilePdfOutlined />,
        label: <Link to="/digital">Tài liệu số</Link>,
      },
    ];

    const readerItems = [
      {
        key: '/catalog',
        icon: <BookOutlined />,
        label: <Link to="/catalog">Kho sách</Link>,
      },
      {
        key: '/my-loans',
        icon: <ReadOutlined />,
        label: <Link to="/my-loans">Mượn sách</Link>,
      },
      {
        key: '/digital',
        icon: <FilePdfOutlined />,
        label: <Link to="/digital">Tài liệu số</Link>,
      },
      {
        key: '/syllabus',
        icon: <FileSearchOutlined />,
        label: <Link to="/syllabus">Gợi ý theo đề cương của bạn</Link>,
      },
    ];

    const libraryOpsItems = [
      {
        key: '/librarian/pos',
        icon: <ShopOutlined />,
        label: <Link to="/librarian/pos">Quầy POS Mượn/Trả</Link>,
      },
      {
        key: '/librarian/inventory',
        icon: <DatabaseOutlined />,
        label: <Link to="/librarian/inventory">Đầu sách & Tem QR</Link>,
      },
    ];

    const systemAdminItems = [
      {
        key: '/admin/analytics',
        icon: <BarChartOutlined />,
        label: <Link to="/admin/analytics">Thống kê Điều hành</Link>,
      },
    ];

    if (isAdmin) {
      systemAdminItems.push(
        {
          key: '/admin/policies',
          icon: <SettingOutlined />,
          label: <Link to="/admin/policies">Chính sách Hệ thống</Link>,
        },
        {
          key: '/admin/users',
          icon: <TeamOutlined />,
          label: <Link to="/admin/users">Quản lý Người dùng</Link>,
        },
        {
          key: '/admin/audit-logs',
          icon: <AuditOutlined />,
          label: <Link to="/admin/audit-logs">Nhật ký Kiểm toán</Link>,
        }
      );
    }

    const items = isGuest
      ? [
          ...guestItems,
          { type: 'divider' },
          {
            key: '/login',
            icon: <LoginOutlined />,
            label: <Link to="/login">Đăng nhập / Đăng ký</Link>,
          },
        ]
      : isAdmin
        ? [
            {
              type: 'group',
              label: collapsed ? null : 'Quản trị Hệ thống',
              children: systemAdminItems,
            },
          ]
        : isStaff
          ? [
              {
                type: 'group',
                label: collapsed ? null : 'Nghiệp vụ Thư viện',
                children: libraryOpsItems,
              },
              { type: 'divider' },
              {
                type: 'group',
                label: collapsed ? null : 'Quản trị Hệ thống',
                children: systemAdminItems,
              },
            ]
          : [...readerItems];

    if (!isGuest) {
      items.push(
        { type: 'divider' },
        {
          key: '/profile',
          icon: <UserOutlined />,
          label: <Link to="/profile">{isStaff ? 'Hồ sơ' : 'Hồ sơ & QR'}</Link>,
        }
      );
    }

    return items;
  }, [isGuest, isAdmin, isStaff, collapsed]);

  const selectedKey = useMemo(() => {
    const flatItems = [];
    for (const item of navItems) {
      if (Array.isArray(item?.children)) {
        flatItems.push(...item.children);
      } else {
        flatItems.push(item);
      }
    }
    const matches = flatItems.filter(
      (item) => item?.key && (location.pathname === item.key || location.pathname.startsWith(`${item.key}/`))
    );
    if (matches.length === 0) return [];
    matches.sort((a, b) => b.key.length - a.key.length);
    return [matches[0].key];
  }, [location.pathname, navItems]);

  const notificationContent = (
    <div className="w-[340px] max-w-[90vw]">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
        <Text strong>Thông báo ({unreadCount} chưa đọc)</Text>
        {unreadCount > 0 && (
          <Button type="link" size="small" onClick={markAllAsRead}>
            Đọc tất cả
          </Button>
        )}
      </div>
      <List
        size="small"
        dataSource={notifications.slice(0, 12)}
        locale={{ emptyText: 'Chưa có thông báo mới' }}
        className="max-h-[340px] overflow-y-auto"
        renderItem={(item) => (
          <List.Item
            className={`cursor-pointer rounded px-2 transition ${
              item.isRead ? 'opacity-70' : 'bg-indigo-50/60'
            }`}
            onClick={() => {
              if (!item.isRead) markAsRead(item._id);
              if (item.link) navigate(item.link);
            }}
          >
            <List.Item.Meta
              title={
                <div className="flex items-center justify-between gap-2">
                  <Text strong className="text-xs">
                    {item.title}
                  </Text>
                  {!item.isRead && <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0" />}
                </div>
              }
              description={<Text className="text-xs text-slate-600">{item.message}</Text>}
            />
          </List.Item>
        )}
      />
    </div>
  );

  const roleMeta = ROLE_LABELS[role] || { label: role, className: 'bg-slate-100 text-slate-700' };
  const unpaidFine = user?.unpaidFineTotal ?? 0;

  const userMenuItems = [
    {
      key: 'user-summary',
      type: 'group',
      label: (
        <div className="py-1 min-w-[210px]">
          <div className="font-semibold text-slate-900 text-sm">{user?.fullName || 'Người dùng'}</div>
          <div className="flex items-center gap-1.5 mt-1">
            <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${roleMeta.className}`}>
              {roleMeta.label}
            </span>
            {user?.studentCode && (
              <span className="text-xs text-slate-500 font-mono">{user.studentCode}</span>
            )}
          </div>
          </div>
      ),
    },
    { type: 'divider' },
    ...(!isStaff
      ? [
          {
            key: 'quick-qr',
            icon: <QrcodeOutlined />,
            label: 'Mở Thẻ QR',
            onClick: () => setQrModalOpen(true),
          },
        ]
      : []),
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: 'Hồ sơ cá nhân',
      onClick: () => navigate('/profile'),
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      danger: true,
      label: 'Đăng xuất',
      onClick: () => {
        logout();
        navigate('/login');
      },
    },
  ];

  return (
    <Layout className="min-h-screen">
      <Sider
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint="lg"
        width={256}
        theme={isDark ? 'dark' : 'light'}
        className={`border-r shadow-xs ${isDark ? 'border-slate-800 bg-slate-900!' : 'border-slate-200 bg-white!'}`}
      >
        <div
          className={`h-16 flex items-center gap-2.5 px-4 border-b cursor-pointer ${
            isDark ? 'border-slate-800' : 'border-slate-100'
          }`}
          onClick={() => navigate(getHomeRouteByRole(role))}
        >
          <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold shrink-0">
            SL
          </div>
          {!collapsed && (
            <div className="leading-tight overflow-hidden">
              <div className={`font-bold text-base truncate ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                SmartLib AI
              </div>
              <div className={`text-[11px] truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                Thư viện Thông minh
              </div>
            </div>
          )}
        </div>

        <Menu
          mode="inline"
          selectedKeys={selectedKey}
          items={navItems}
          className="border-none py-2"
        />
      </Sider>

      <Layout>
        <Header
          className={`px-4! md:px-6! h-16! border-b flex items-center justify-between sticky top-0 z-20 ${
            isDark ? 'bg-slate-900! border-slate-800!' : 'bg-white! border-slate-200'
          }`}
        >
          <div className="flex items-center gap-3">
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((prev) => !prev)}
            />
            {!isGuest && (
              <span
                className={`hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded-full border text-xs leading-none ${
                  isDark
                    ? 'bg-slate-800 border-slate-700 text-slate-300'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    connected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                <span>{connected ? 'Kết nối trực tuyến' : 'Đang kết nối...'}</span>
              </span>
            )}
          </div>

          <Space size={12} align="center">
            {!isGuest && !isStaff && unpaidFine > 0 && (
              <Tag
                color="error"
                className="m-0! cursor-pointer font-medium"
                onClick={() => navigate('/my-loans')}
              >
                Nợ phạt: {unpaidFine.toLocaleString('vi-VN')}đ
              </Tag>
            )}
            {!isGuest && !isStaff && (
              <Button
                size="middle"
                icon={<QrcodeOutlined className={isDark ? 'text-indigo-400' : 'text-indigo-600'} />}
                className={
                  isDark
                    ? 'border-slate-700! bg-slate-800! text-slate-200! hover:border-indigo-400!'
                    : 'border-slate-200 text-slate-700 hover:border-indigo-400 hover:text-indigo-600'
                }
                onClick={() => setQrModalOpen(true)}
              >
                <span className="hidden md:inline" title="Mã QR tự làm mới mỗi 60 giây">Thẻ QR</span>
              </Button>
            )}

            <Tooltip title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}>
              <Button
                shape="circle"
                icon={isDark ? <SunOutlined className="text-amber-400" /> : <MoonOutlined />}
                onClick={toggleTheme}
                className={isDark ? 'border-slate-700! bg-slate-800!' : 'border-slate-200'}
                aria-label="Đổi giao diện sáng tối"
              />
            </Tooltip>

            {isGuest ? (
              <Button
                type="primary"
                icon={<LoginOutlined />}
                onClick={() => navigate('/login')}
              >
                Đăng nhập
              </Button>
            ) : (
              <>
                <Popover
                  content={notificationContent}
                  trigger="click"
                  placement="bottomRight"
                >
                  <Badge count={unreadCount} size="small">
                    <Button
                      shape="circle"
                      icon={<BellOutlined />}
                      className={isDark ? 'border-slate-700! bg-slate-800! text-slate-200!' : 'border-slate-200'}
                    />
                  </Badge>
                </Popover>

                <Dropdown menu={{ items: userMenuItems }} placement="bottomRight" trigger={['click', 'hover']}>
                  <div
                    className={`flex items-center gap-2.5 cursor-pointer pl-2 pr-1 py-1 rounded-lg transition ${
                      isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'
                    }`}
                  >
                    <Avatar
                      size={34}
                      src={user?.avatarUrl || undefined}
                      className="bg-indigo-600! shrink-0 font-semibold"
                    >
                      {(user?.fullName || 'U').trim().split(/\s+/).slice(-1)[0]?.[0]?.toUpperCase()}
                    </Avatar>
                    <div className="hidden sm:flex flex-col leading-tight text-left">
                      <span
                        className={`font-semibold text-xs max-w-[140px] truncate ${
                          isDark ? 'text-slate-100' : 'text-slate-800'
                        }`}
                      >
                        {user?.fullName || 'Người dùng'}
                      </span>
                      <span className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                        {user?.studentCode || roleMeta.label}
                      </span>
                    </div>
                  </div>
                </Dropdown>
              </>
            )}
          </Space>
        </Header>

        <Content className="p-4 md:p-6 bg-slate-50 min-h-[calc(100vh-64px)]">
          {children}
        </Content>
      </Layout>

      <Modal
        open={qrModalOpen}
        onCancel={() => setQrModalOpen(false)}
        footer={null}
        title="Thẻ Thư viện Điện tử"
        width={420}
        destroyOnClose
      >
        <DynamicStudentQrCard compact />
      </Modal>
    </Layout>
  );
}

