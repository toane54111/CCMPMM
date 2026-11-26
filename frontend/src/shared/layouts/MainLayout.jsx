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
  Typography,
} from 'antd';
import {
  BarChartOutlined,
  BellOutlined,
  BookOutlined,
  CalendarOutlined,
  CompassOutlined,
  DatabaseOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  QrcodeOutlined,
  ReadOutlined,
  ScanOutlined,
  SettingOutlined,
  ShopOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import DynamicStudentQrCard from '../components/DynamicStudentQrCard';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const ROLE_LABELS = {
  ADMIN: { label: 'Quản trị viên', color: 'purple' },
  LIBRARIAN: { label: 'Thủ thư', color: 'cyan' },
  LECTURER: { label: 'Giảng viên', color: 'blue' },
  STUDENT: { label: 'Sinh viên', color: 'green' },
};

export default function MainLayout({ children }) {
  const { user, logout } = useAuth();
  const { connected, notifications, unreadCount, markAsRead, markAllAsRead } = useSocket();
  const location = useLocation();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const role = user?.role || 'STUDENT';
  const isStaff = role === 'LIBRARIAN' || role === 'ADMIN';
  const isAdmin = role === 'ADMIN';

  const navItems = useMemo(() => {
    const items = [
      {
        key: '/catalog',
        icon: <BookOutlined />,
        label: <Link to="/catalog">Tra cứu Kho sách</Link>,
      },
      {
        key: '/my-loans',
        icon: <ReadOutlined />,
        label: <Link to="/my-loans">Mượn & Đặt giữ sách</Link>,
      },
      {
        key: '/spaces',
        icon: <CompassOutlined />,
        label: <Link to="/spaces">Đặt chỗ Tự học</Link>,
      },
      {
        key: '/my-bookings',
        icon: <CalendarOutlined />,
        label: <Link to="/my-bookings">Lịch đặt chỗ của tôi</Link>,
      },
      {
        key: '/digital',
        icon: <FilePdfOutlined />,
        label: <Link to="/digital">Tài liệu số & AI Đọc hiểu</Link>,
      },
      {
        key: '/syllabus',
        icon: <FileSearchOutlined />,
        label: <Link to="/syllabus">AI Gợi ý theo Đề cương</Link>,
      },
    ];

    if (isStaff) {
      items.push(
        {
          type: 'divider',
        },
        {
          key: '/librarian/pos',
          icon: <ShopOutlined />,
          label: <Link to="/librarian/pos">Quầy POS Mượn/Trả</Link>,
        },
        {
          key: '/librarian/inventory',
          icon: <DatabaseOutlined />,
          label: <Link to="/librarian/inventory">Quản lý Đầu sách & Tem QR</Link>,
        },
        {
          key: '/spaces/kiosk',
          icon: <ScanOutlined />,
          label: <Link to="/spaces/kiosk">Kiosk Check-in Không gian</Link>,
        },
        {
          key: '/admin/analytics',
          icon: <BarChartOutlined />,
          label: <Link to="/admin/analytics">Thống kê Điều hành</Link>,
        },
        {
          key: '/admin/policies',
          icon: <SettingOutlined />,
          label: <Link to="/admin/policies">Chính sách Hệ thống</Link>,
        }
      );
    }

    if (isAdmin) {
      items.push(
        {
          key: '/admin/users',
          icon: <TeamOutlined />,
          label: <Link to="/admin/users">Quản lý Người dùng</Link>,
        }
      );
    }

    items.push(
      { type: 'divider' },
      {
        key: '/profile',
        icon: <UserOutlined />,
        label: <Link to="/profile">Hồ sơ & Thẻ QR 60s</Link>,
      }
    );

    return items;
  }, [isAdmin, isStaff]);

  const selectedKey = useMemo(() => {
    const matches = navItems.filter(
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

  const userMenuItems = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: 'Hồ sơ & Thẻ QR',
      onClick: () => navigate('/profile'),
    },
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

  const roleMeta = ROLE_LABELS[role] || { label: role, color: 'default' };
  const reputation = user?.reputationScore ?? 100;
  const unpaidFine = user?.unpaidFineTotal ?? 0;

  return (
    <Layout className="min-h-screen">
      <Sider
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint="lg"
        width={256}
        theme="light"
        className="border-r border-slate-200 shadow-xs"
      >
        <div
          className="h-16 flex items-center gap-2.5 px-4 border-b border-slate-100 cursor-pointer"
          onClick={() => navigate('/catalog')}
        >
          <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold shrink-0">
            SL
          </div>
          {!collapsed && (
            <div className="leading-tight overflow-hidden">
              <div className="font-bold text-slate-900 text-base truncate">SmartLib AI</div>
              <div className="text-[11px] text-slate-500 truncate">Thư viện Số & Không gian</div>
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
        <Header className="bg-white! px-4! h-16! border-b border-slate-200 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((prev) => !prev)}
            />
            <Tag color={connected ? 'success' : 'default'} className="hidden sm:inline-flex">
              {connected ? 'Realtime Online' : 'Đang kết nối...'}
            </Tag>
          </div>

          <Space size="middle" wrap>
            <Tag color={reputation >= 70 ? 'blue' : 'red'} className="m-0!">
              Uy tín: {reputation}/100
            </Tag>
            {unpaidFine > 0 && (
              <Tag color="volcano" className="m-0! cursor-pointer" onClick={() => navigate('/my-loans')}>
                Nợ phạt: {unpaidFine.toLocaleString('vi-VN')}đ
              </Tag>
            )}

            <Button
              type="primary"
              ghost
              icon={<QrcodeOutlined />}
              onClick={() => setQrModalOpen(true)}
            >
              <span className="hidden sm:inline">Thẻ QR 60s</span>
            </Button>

            <Popover
              content={notificationContent}
              trigger="click"
              placement="bottomRight"
            >
              <Badge count={unreadCount} size="small">
                <Button shape="circle" icon={<BellOutlined />} />
              </Badge>
            </Popover>

            <Dropdown menu={{ items: userMenuItems }} placement="bottomRight">
              <Space className="cursor-pointer pl-1">
                <Avatar className="bg-indigo-600!" icon={<UserOutlined />} />
                <div className="hidden md:flex flex-col leading-tight text-left">
                  <Text strong className="text-xs">
                    {user?.fullName || 'Người dùng'}
                  </Text>
                  <Space size={4}>
                    <Tag color={roleMeta.color} className="m-0! text-[10px]! leading-tight!">
                      {roleMeta.label}
                    </Tag>
                    <Text type="secondary" className="text-[11px]">
                      {user?.studentCode}
                    </Text>
                  </Space>
                </div>
              </Space>
            </Dropdown>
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
