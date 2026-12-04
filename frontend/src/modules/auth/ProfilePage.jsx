import React, { useState } from 'react';
import {
  Avatar,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  List,
  Modal,
  Space,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  CameraOutlined,
  EditOutlined,
  KeyOutlined,
  SafetyCertificateOutlined,
  UserOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import { useAuth } from '../../shared/context/AuthContext';
import DynamicStudentQrCard from '../../shared/components/DynamicStudentQrCard';

const { Title, Text } = Typography;

const ROLE_LABELS = {
  ADMIN: 'Quản trị viên',
  LIBRARIAN: 'Thủ thư',
  LECTURER: 'Giảng viên',
  STUDENT: 'Sinh viên',
};

const STATUS_LABELS = {
  ACTIVE: 'Đang hoạt động',
  LOCKED: 'Đã khóa',
  SUSPENDED: 'Tạm ngưng',
};

export default function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [form] = Form.useForm();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdForm] = Form.useForm();

  if (!user) return null;

  const reputationHistory = Array.isArray(user.reputationHistory)
    ? [...user.reputationHistory].reverse()
    : [];

  const initials = (user.fullName || 'U').trim().split(/\s+/).slice(-1)[0]?.[0]?.toUpperCase();

  const handleUploadAvatar = async ({ file, onSuccess, onError }) => {
    setUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append('avatar', file);
      const res = await axiosClient.post('/auth/avatar', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      await refreshUser();
      message.success('Đã cập nhật ảnh đại diện!');
      onSuccess?.(res?.data);
    } catch (err) {
      message.error(err.message || 'Không thể tải ảnh đại diện');
      onError?.(err);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const openEditModal = () => {
    form.setFieldsValue({
      fullName: user.fullName || '',
      department: user.department || '',
    });
    setEditOpen(true);
  };

  const handleSaveProfile = async (values) => {
    setSavingProfile(true);
    try {
      await axiosClient.patch('/auth/me', values);
      await refreshUser();
      message.success('Đã cập nhật thông tin cá nhân');
      setEditOpen(false);
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật thông tin');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (values) => {
    setSavingPwd(true);
    try {
      await axiosClient.patch('/auth/change-password', {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      message.success('Đổi mật khẩu thành công!');
      pwdForm.resetFields();
      setPwdOpen(false);
    } catch (err) {
      message.error(err.message || 'Không thể đổi mật khẩu');
    } finally {
      setSavingPwd(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <Title level={3} className="m-0!">
          Hồ sơ & Thẻ QR
        </Title>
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
            extra={
              <Space size="small">
                <Button size="small" icon={<KeyOutlined />} onClick={() => setPwdOpen(true)}>
                  Đổi mật khẩu
                </Button>
                <Button size="small" icon={<EditOutlined />} onClick={openEditModal}>
                  Sửa
                </Button>
              </Space>
            }
          >
            {/* Avatar Header Strip */}
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-4 border-b border-slate-100">
              <div className="flex items-center gap-3.5">
                <Avatar
                  size={64}
                  src={user.avatarUrl || undefined}
                  className="bg-indigo-600! text-xl font-bold shrink-0 border border-slate-200"
                >
                  {initials}
                </Avatar>
                <div>
                  <div className="font-semibold text-base text-slate-900">{user.fullName}</div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="sl-category-pill">
                      {ROLE_LABELS[user.role] || user.role}
                    </span>
                    <span className="text-xs text-slate-500 font-mono">{user.studentCode}</span>
                  </div>
                </div>
              </div>

              <Upload
                accept="image/png,image/jpeg,image/webp"
                showUploadList={false}
                customRequest={handleUploadAvatar}
              >
                <Button size="small" icon={<CameraOutlined />} loading={uploadingAvatar}>
                  Đổi ảnh đại diện
                </Button>
              </Upload>
            </div>

            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="Email">{user.email}</Descriptions.Item>
              <Descriptions.Item label="Khoa / Đơn vị">{user.department || '—'}</Descriptions.Item>
              <Descriptions.Item label="Trạng thái">
                <Tag color={user.status === 'ACTIVE' ? 'success' : 'error'} className="m-0!">
                  {STATUS_LABELS[user.status] || user.status}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Điểm uy tín">
                <Space>
                  <SafetyCertificateOutlined className="text-indigo-600" />
                  <Tag color={(user.reputationScore ?? 100) >= 70 ? 'blue' : 'red'} className="m-0!">
                    {user.reputationScore ?? 100} / 100
                  </Tag>
                  {user.bookingBanUntil && new Date(user.bookingBanUntil) > new Date() && (
                    <Tag color="red" className="m-0!">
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

      <Modal
        open={editOpen}
        onCancel={() => !savingProfile && setEditOpen(false)}
        title="Chỉnh sửa Thông tin Cá nhân"
        onOk={() => form.submit()}
        confirmLoading={savingProfile}
        okText="Lưu thay đổi"
        cancelText="Hủy"
        destroyOnClose
      >
        <Form form={form} layout="vertical" onFinish={handleSaveProfile}>
          <Form.Item
            name="fullName"
            label="Họ và tên"
            rules={[{ required: true, message: 'Vui lòng nhập họ tên' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="department" label="Khoa / Đơn vị">
            <Input placeholder="VD: Khoa Công nghệ Thông tin" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={pwdOpen}
        onCancel={() => !savingPwd && setPwdOpen(false)}
        title="Đổi mật khẩu Tài khoản"
        onOk={() => pwdForm.submit()}
        confirmLoading={savingPwd}
        okText="Cập nhật mật khẩu"
        cancelText="Hủy"
        destroyOnClose
      >
        <Form form={pwdForm} layout="vertical" onFinish={handleChangePassword}>
          <Form.Item
            name="currentPassword"
            label="Mật khẩu hiện tại"
            rules={[{ required: true, message: 'Vui lòng nhập mật khẩu hiện tại' }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="Mật khẩu mới (tối thiểu 6 ký tự)"
            rules={[
              { required: true, message: 'Vui lòng nhập mật khẩu mới' },
              { min: 6, message: 'Mật khẩu mới phải có ít nhất 6 ký tự' },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="Xác nhận mật khẩu mới"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: 'Vui lòng xác nhận mật khẩu mới' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue('newPassword') === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                },
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
