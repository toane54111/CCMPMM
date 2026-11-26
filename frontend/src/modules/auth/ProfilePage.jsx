import React from 'react';
import { Card, Descriptions, List, Space, Tag, Typography } from 'antd';
import { SafetyCertificateOutlined, UserOutlined, WalletOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useAuth } from '../../shared/context/AuthContext';
import DynamicStudentQrCard from '../../shared/components/DynamicStudentQrCard';

const { Title, Text } = Typography;

export default function ProfilePage() {
  const { user } = useAuth();

  if (!user) return null;

  const reputationHistory = Array.isArray(user.reputationHistory)
    ? [...user.reputationHistory].reverse()
    : [];

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Title level={3} className="m-0!">
          Hồ sơ Cá nhân & Thẻ Thư viện Điện tử
        </Title>
        <Text type="secondary">
          Quản lý thông tin tài khoản, điểm uy tín đặt chỗ, dư nợ phạt và mã QR động 60 giây
        </Text>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5">
          <DynamicStudentQrCard />
        </div>

        <div className="lg:col-span-7 space-y-6">
          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <UserOutlined className="text-indigo-600" />
                <span>Thông tin Thành viên</span>
              </Space>
            }
          >
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="Họ và tên">
                <Text strong>{user.fullName}</Text>
              </Descriptions.Item>
              <Descriptions.Item label="Mã sinh viên / Cán bộ">
                <Tag color="geekblue">{user.studentCode}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Email">{user.email}</Descriptions.Item>
              <Descriptions.Item label="Khoa / Đơn vị">{user.department || '—'}</Descriptions.Item>
              <Descriptions.Item label="Vai trò">
                <Tag color="purple">{user.role}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Trạng thái">
                <Tag color={user.status === 'ACTIVE' ? 'green' : 'red'}>{user.status}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Điểm uy tín">
                <Space>
                  <SafetyCertificateOutlined className="text-indigo-600" />
                  <Tag color={(user.reputationScore ?? 100) >= 70 ? 'blue' : 'red'}>
                    {user.reputationScore ?? 100} / 100
                  </Tag>
                  {user.bookingBanUntil && new Date(user.bookingBanUntil) > new Date() && (
                    <Tag color="red">
                      Khóa đặt chỗ đến {dayjs(user.bookingBanUntil).format('DD/MM/YYYY HH:mm')}
                    </Tag>
                  )}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="Tổng nợ phạt chưa thanh toán">
                <Space>
                  <WalletOutlined className="text-amber-600" />
                  <Text strong className={user.unpaidFineTotal > 0 ? 'text-red-600!' : 'text-emerald-600!'}>
                    {(user.unpaidFineTotal || 0).toLocaleString('vi-VN')} VNĐ
                  </Text>
                </Space>
              </Descriptions.Item>
            </Descriptions>
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title="Lịch sử Biến động Điểm uy tín"
          >
            <List
              size="small"
              dataSource={reputationHistory.slice(0, 10)}
              locale={{ emptyText: 'Chưa có biến động điểm uy tín nào' }}
              renderItem={(entry) => (
                <List.Item>
                  <div className="flex items-center justify-between w-full gap-2">
                    <div>
                      <Text className="text-sm block">{entry.reason}</Text>
                      <Text type="secondary" className="text-xs">
                        {entry.createdAt ? dayjs(entry.createdAt).format('DD/MM/YYYY HH:mm') : ''}
                      </Text>
                    </div>
                    <Tag color={entry.delta >= 0 ? 'green' : 'red'}>
                      {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                    </Tag>
                  </div>
                </List.Item>
              )}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
