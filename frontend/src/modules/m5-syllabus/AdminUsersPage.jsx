import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  EyeOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TeamOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

const ROLE_META = {
  ADMIN: { label: 'Quản trị viên' },
  LIBRARIAN: { label: 'Thủ thư' },
  READER: { label: 'Bạn đọc' },
};

const VIOLATION_META = {
  OVERDUE: { label: 'Trễ hạn', shortLabel: 'Trễ hạn', color: 'orange' },
  DAMAGED: { label: 'Hư hỏng', shortLabel: 'Hư hỏng', color: 'gold' },
  LOST: { label: 'Mất sách', shortLabel: 'Mất sách', color: 'red' },
};

export default function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [violationReason, setViolationReason] = useState('');
  const [page, setPage] = useState(1);

  const [repModalUser, setRepModalUser] = useState(null);
  const [repForm] = Form.useForm();

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileData, setProfileData] = useState(null);

  const handleOpenProfile = async (userId) => {
    if (!userId) return;
    setProfileOpen(true);
    setProfileLoading(true);
    setProfileData(null);
    try {
      const res = await axiosClient.get(`/admin/users/${userId}/profile`);
      setProfileData(res?.data || null);
    } catch (err) {
      message.error(err.message || 'Không tải được hồ sơ người dùng');
      setProfileOpen(false);
    } finally {
      setProfileLoading(false);
    }
  };

  const usersQuery = useQuery({
    queryKey: ['admin-users', { search, role, status, violationReason, page }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (role) params.set('role', role);
      if (status) params.set('status', status);
      if (violationReason) params.set('violationReason', violationReason);
      params.set('page', String(page));
      params.set('limit', '10');
      const res = await axiosClient.get(`/admin/users?${params.toString()}`);
      return res?.data;
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ userId, nextStatus }) => {
      const res = await axiosClient.patch(`/admin/users/${userId}/status`, {
        status: nextStatus,
        reason: nextStatus === 'SUSPENDED' ? 'Quản trị viên tạm khóa tài khoản' : 'Quản trị viên mở khóa tài khoản',
      });
      return res?.data;
    },
    onSuccess: (updated) => {
      message.success(`Đã cập nhật trạng thái ${updated.fullName} -> ${updated.status === 'ACTIVE' ? 'Hoạt động' : 'Tạm khóa'}`);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể cập nhật trạng thái người dùng');
    },
  });

  const repMutation = useMutation({
    mutationFn: async ({ userId, values }) => {
      const res = await axiosClient.patch(`/admin/users/${userId}/reputation`, values);
      return res?.data;
    },
    onSuccess: (updated) => {
      message.success(
        `Đã cập nhật điểm uy tín cho ${updated.fullName}: ${updated.reputationScore}/100`
      );
      setRepModalUser(null);
      repForm.resetFields();
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể điều chỉnh điểm uy tín');
    },
  });

  const openReputationModal = (user) => {
    setRepModalUser(user);
    repForm.setFieldsValue({
      delta: 10,
      reason: 'Thủ thư / Quản trị viên điều chỉnh điểm uy tín',
      clearBan: true,
    });
  };

  const handleRenewCard = async (record) => {
    const nextYear = new Date();
    nextYear.setFullYear(nextYear.getFullYear() + 1);
    try {
      await axiosClient.patch(`/admin/users/${record._id}/status`, {
        status: record.status,
        cardExpiryDate: nextYear.toISOString(),
        reason: 'Gia hạn thẻ bạn đọc thêm 1 năm',
      });
      message.success(`Đã gia hạn thẻ bạn đọc cho ${record.fullName}`);
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (err) {
      message.error(err.message || 'Không thể gia hạn thẻ bạn đọc');
    }
  };

  const columns = [
    {
      title: 'Thành viên',
      key: 'user',
      render: (_, record) => (
        <div>
          <Text strong>{record.fullName}</Text>
          <div className="text-xs text-slate-500">
            <Tag color="geekblue" className="mr-1.5">
              {record.studentCode}
            </Tag>
            {record.email}
          </div>
          {record.department && (
            <div className="text-[11px] text-slate-400">{record.department}</div>
          )}
        </div>
      ),
    },
    {
      title: 'Vai trò',
      dataIndex: 'role',
      key: 'role',
      width: 135,
      render: (val) => {
        const meta = ROLE_META[val] || { label: val };
        return <span className="sl-category-pill">{meta.label}</span>;
      },
    },
    {
      title: 'Hạn thẻ bạn đọc',
      key: 'cardExpiryDate',
      width: 160,
      render: (_, record) => {
        if (!record.cardExpiryDate) return <Tag>Không giới hạn</Tag>;
        const expired = new Date(record.cardExpiryDate) < new Date();
        return (
          <Tag color={expired ? 'red' : 'green'}>
            {dayjs(record.cardExpiryDate).format('DD/MM/YYYY')}
            {expired ? ' (Hết hạn)' : ''}
          </Tag>
        );
      },
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (val) => (
        <Tag color={val === 'ACTIVE' ? 'green' : 'red'}>
          {val === 'ACTIVE' ? 'Hoạt động' : 'Tạm khóa'}
        </Tag>
      ),
    },
    {
      title: 'Vi phạm',
      key: 'violations',
      width: 190,
      render: (_, record) => {
        const summary = record.violationSummary;
        const reasons = summary?.reasons || [];
        if (!reasons.length) {
          return <Text type="secondary" className="text-xs">Không vi phạm</Text>;
        }
        return (
          <Space size={[4, 4]} wrap>
            {reasons.map((r) => {
              const meta = VIOLATION_META[r] || { shortLabel: r, color: 'default' };
              const count = summary?.countsByReason?.[r] || 1;
              return (
                <Tag key={r} color={meta.color} className="m-0! text-[11px]">
                  {meta.shortLabel} ({count})
                </Tag>
              );
            })}
          </Space>
        );
      },
    },
    {
      title: 'Dư nợ phạt',
      dataIndex: 'unpaidFineTotal',
      key: 'unpaidFineTotal',
      width: 145,
      render: (val) => (
        <Text strong className={val > 0 ? 'text-red-600!' : 'text-emerald-600!'}>
          {(val || 0).toLocaleString('vi-VN')} VNĐ
        </Text>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 280,
      render: (_, record) => {
        const isSuspended = record.status === 'SUSPENDED';
        return (
          <Space size="small" wrap>
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => handleOpenProfile(record._id)}
            >
              Hồ sơ
            </Button>
            <Popconfirm
              title={
                isSuspended
                  ? `Mở khóa tài khoản ${record.fullName}?`
                  : `Tạm khóa tài khoản ${record.fullName}?`
              }
              onConfirm={() =>
                statusMutation.mutate({
                  userId: record._id,
                  nextStatus: isSuspended ? 'ACTIVE' : 'SUSPENDED',
                })
              }
            >
              <Button
                size="small"
                danger={!isSuspended}
                type={isSuspended ? 'primary' : 'default'}
                icon={isSuspended ? <UnlockOutlined /> : <LockOutlined />}
                loading={statusMutation.isPending}
              >
                {isSuspended ? 'Mở khóa' : 'Khóa'}
              </Button>
            </Popconfirm>
            <Button size="small" onClick={() => handleRenewCard(record)}>
              Gia hạn thẻ
            </Button>
          </Space>
        );
      },
    },
  ];

  const data = usersQuery.data;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div>
        <Title level={3} className="m-0!">
          <TeamOutlined className="mr-2 text-indigo-600" />
          Quản lý Người dùng
        </Title>
        <Text type="secondary">
          Tra cứu tài khoản người dùng, mở khóa tài khoản và xem công nợ phạt
        </Text>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="flex flex-wrap gap-3 mb-4">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Tìm theo tên, email hoặc mã SV..."
            className="w-72!"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <Select
            className="w-48!"
            value={role}
            onChange={(v) => {
              setRole(v || '');
              setPage(1);
            }}
            options={[
              { label: 'Tất cả vai trò', value: '' },
              { label: 'Bạn đọc', value: 'READER' },
              { label: 'Thủ thư', value: 'LIBRARIAN' },
              { label: 'Quản trị viên', value: 'ADMIN' },
            ]}
          />
          <Select
            className="w-44!"
            value={status}
            onChange={(v) => {
              setStatus(v || '');
              setPage(1);
            }}
            options={[
              { label: 'Tất cả trạng thái', value: '' },
              { label: 'Hoạt động', value: 'ACTIVE' },
              { label: 'Tạm khóa', value: 'SUSPENDED' },
            ]}
          />
          <Select
            className="w-44!"
            value={violationReason}
            onChange={(v) => {
              setViolationReason(v || '');
              setPage(1);
            }}
            options={[
              { label: 'Tất cả vi phạm', value: '' },
              { label: 'Đang nợ phạt', value: 'UNPAID' },
              { label: 'Trễ hạn', value: 'OVERDUE' },
              { label: 'Hư hỏng', value: 'DAMAGED' },
              { label: 'Mất sách', value: 'LOST' },
            ]}
          />
        </div>

        <Table
          rowKey="_id"
          loading={usersQuery.isLoading}
          columns={columns}
          dataSource={data?.items || []}
          pagination={{
            current: data?.pagination?.page || page,
            pageSize: data?.pagination?.limit || 10,
            total: data?.pagination?.total || 0,
            onChange: (p) => setPage(p),
            hideOnSinglePage: true,
          }}
          scroll={{ x: 1050 }}
        />
      </Card>

      <Modal
        open={profileOpen}
        onCancel={() => setProfileOpen(false)}
        footer={null}
        width={880}
        title="Hồ sơ người đọc"
      >
        {profileLoading ? (
          <div className="py-10 flex justify-center">
            <Spin />
          </div>
        ) : profileData?.user ? (
          <div className="space-y-4">
            <Descriptions
              size="small"
              bordered
              column={2}
              items={[
                { key: 'name', label: 'Họ tên', children: profileData.user.fullName || 'Chưa cập nhật' },
                { key: 'code', label: 'Mã thư viện', children: profileData.user.studentCode || 'Chưa cập nhật' },
                { key: 'email', label: 'Email', children: profileData.user.email || 'Chưa cập nhật' },
                { key: 'dept', label: 'Khoa / Đơn vị', children: profileData.user.department || 'Chưa cập nhật' },
                {
                  key: 'fine',
                  label: 'Nợ phạt chưa đóng',
                  children: (
                    <Text strong className={profileData.user.unpaidFineTotal > 0 ? 'text-red-600!' : 'text-emerald-600!'}>
                      {(profileData.user.unpaidFineTotal || 0).toLocaleString('vi-VN')} VNĐ
                    </Text>
                  ),
                },
                {
                  key: 'card',
                  label: 'Hạn thẻ',
                  children: profileData.user.cardExpiryDate
                    ? dayjs(profileData.user.cardExpiryDate).format('DD/MM/YYYY')
                    : 'Không giới hạn',
                },
              ]}
            />

            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2">
                Sách mượn & vi phạm ({profileData.activeLoans?.length || 0})
              </div>
              <Table
                rowKey="_id"
                size="small"
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                dataSource={profileData.activeLoans || []}
                locale={{ emptyText: 'Không có sách đang mượn' }}
                columns={[
                  {
                    title: 'Đầu sách',
                    render: (_, rec) => (
                      <div className="flex items-center gap-2">
                        <BookCoverArt variant="mini" title={rec.title} category={rec.category} coverUrl={rec.coverUrl} />
                        <div>
                          <div className="text-xs font-medium">{rec.title}</div>
                          <div className="text-[11px] text-slate-500">{rec.copyCode || 'Chưa có mã'}</div>
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: 'Hạn trả',
                    dataIndex: 'dueDate',
                    width: 110,
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : 'Chưa có'),
                  },
                  {
                    title: 'Tình trạng',
                    dataIndex: 'status',
                    width: 135,
                    render: (val, rec) => {
                      if (val === 'LOST' || rec.conditionIn === 'LOST') {
                        return <Tag color="red">Mất sách</Tag>;
                      }
                      if (rec.conditionIn === 'DAMAGED') {
                        return <Tag color="gold">Hư hỏng</Tag>;
                      }
                      if (val === 'OVERDUE' || rec.daysOverdue > 0) {
                        return <Tag color="orange">Quá hạn {rec.daysOverdue || 0} ngày</Tag>;
                      }
                      return <Tag color="blue">Đang mượn</Tag>;
                    },
                  },
                ]}
              />
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2">
                Lịch sử phạt ({profileData.fines?.length || 0})
              </div>
              <Table
                rowKey="_id"
                size="small"
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                dataSource={profileData.fines || []}
                locale={{ emptyText: 'Chưa phát sinh khoản phạt nào' }}
                columns={[
                  {
                    title: 'Sách',
                    render: (_, rec) => `${rec.title}${rec.copyCode ? ` (${rec.copyCode})` : ''}`,
                  },
                  {
                    title: 'Loại vi phạm',
                    dataIndex: 'reason',
                    width: 150,
                    render: (val) => {
                      const meta = VIOLATION_META[val] || { label: val, color: 'default' };
                      return <Tag color={meta.color}>{meta.label}</Tag>;
                    },
                  },
                  {
                    title: 'Số tiền',
                    dataIndex: 'amount',
                    width: 115,
                    align: 'right',
                    render: (val) => `${(val || 0).toLocaleString('vi-VN')} đ`,
                  },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    width: 110,
                    render: (val) => (
                      <Tag color={val === 'PAID' ? 'green' : val === 'UNPAID' ? 'red' : 'default'}>
                        {val === 'PAID' ? 'Đã đóng' : val === 'UNPAID' ? 'Chưa đóng' : 'Miễn giảm'}
                      </Tag>
                    ),
                  },
                  {
                    title: 'Ngày',
                    dataIndex: 'createdAt',
                    width: 100,
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : 'Chưa có'),
                  },
                ]}
              />
            </div>
          </div>
        ) : (
          <Empty description="Không có dữ liệu hồ sơ" />
        )}
      </Modal>

      <Modal
        open={Boolean(repModalUser)}
        title={`Điều chỉnh Điểm uy tín — ${repModalUser?.fullName || ''}`}
        onCancel={() => setRepModalUser(null)}
        onOk={() => repForm.submit()}
        okText="Xác nhận Điều chỉnh"
        confirmLoading={repMutation.isPending}
        width={560}
      >
        {repModalUser && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
              <Text className="text-sm">Điểm uy tín hiện tại:</Text>
              <Tag color={repModalUser.reputationScore >= 70 ? 'blue' : 'red'} className="text-sm">
                {repModalUser.reputationScore ?? 100} / 100
              </Tag>
            </div>

            <Form
              form={repForm}
              layout="vertical"
              onFinish={(values) =>
                repMutation.mutate({ userId: repModalUser._id, values })
              }
            >
              <Form.Item
                label="Mức điều chỉnh (số dương để cộng, số âm để trừ)"
                name="delta"
                rules={[{ required: true, message: 'Nhập số điểm cộng/trừ' }]}
              >
                <InputNumber min={-100} max={100} className="w-full!" />
              </Form.Item>

              <Form.Item
                label="Lý do điều chỉnh (lưu vào lịch sử người dùng)"
                name="reason"
                rules={[{ required: true, min: 2, message: 'Vui lòng nhập lý do' }]}
              >
                <Input.TextArea rows={2} />
              </Form.Item>

              <Form.Item
                label="Gỡ lệnh khóa đặt chỗ nếu có"
                name="clearBan"
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            </Form>

            <div>
              <Text strong className="text-xs text-slate-600 block mb-1.5">
                Lịch sử biến động gần đây:
              </Text>
              <List
                size="small"
                className="max-h-40 overflow-y-auto border border-slate-100 rounded-lg px-2"
                dataSource={[...(repModalUser.reputationHistory || [])].reverse().slice(0, 8)}
                locale={{ emptyText: 'Chưa có lịch sử điều chỉnh' }}
                renderItem={(entry) => (
                  <List.Item>
                    <div className="flex items-center justify-between w-full gap-2">
                      <div className="text-xs">
                        <div>{entry.reason}</div>
                        <div className="text-[11px] text-slate-400">
                          {entry.createdAt ? dayjs(entry.createdAt).format('DD/MM/YYYY HH:mm') : ''}
                        </div>
                      </div>
                      <Tag color={entry.delta >= 0 ? 'green' : 'red'}>
                        {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                      </Tag>
                    </div>
                  </List.Item>
                )}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
