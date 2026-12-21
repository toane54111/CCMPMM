import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  LockOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  TeamOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text } = Typography;

const ROLE_META = {
  ADMIN: { label: 'Quản trị viên' },
  LIBRARIAN: { label: 'Thủ thư' },
  READER: { label: 'Reader' },
};

export default function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const [repModalUser, setRepModalUser] = useState(null);
  const [repForm] = Form.useForm();

  const usersQuery = useQuery({
    queryKey: ['admin-users', { search, role, status, page }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (role) params.set('role', role);
      if (status) params.set('status', status);
      params.set('page', String(page));
      params.set('limit', '15');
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
      message.success(`Đã cập nhật trạng thái ${updated.fullName} -> ${updated.status}`);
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
      reason: 'Thủ thư / Admin điều chỉnh điểm uy tín',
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
      title: 'Dư nợ phạt',
      dataIndex: 'unpaidFineTotal',
      key: 'unpaidFineTotal',
      width: 150,
      render: (val) => (
        <Text strong className={val > 0 ? 'text-red-600!' : 'text-emerald-600!'}>
          {(val || 0).toLocaleString('vi-VN')} VNĐ
        </Text>
      ),
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 240,
      render: (_, record) => {
        const isSuspended = record.status === 'SUSPENDED';
        return (
          <Space size="small">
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
            allowClear
            placeholder="Lọc theo vai trò"
            className="w-44!"
            value={role || undefined}
            onChange={(v) => {
              setRole(v || '');
              setPage(1);
            }}
            options={[
              { label: 'Reader', value: 'READER' },
              { label: 'Thủ thư (LIBRARIAN)', value: 'LIBRARIAN' },
              { label: 'Quản trị (ADMIN)', value: 'ADMIN' },
            ]}
          />
          <Select
            allowClear
            placeholder="Trạng thái"
            className="w-40!"
            value={status || undefined}
            onChange={(v) => {
              setStatus(v || '');
              setPage(1);
            }}
            options={[
              { label: 'Hoạt động', value: 'ACTIVE' },
              { label: 'Tạm khóa', value: 'SUSPENDED' },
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
            pageSize: data?.pagination?.limit || 15,
            total: data?.pagination?.total || 0,
            onChange: (p) => setPage(p),
          }}
          scroll={{ x: 900 }}
        />
      </Card>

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
                label="Mức điều chỉnh (Delta: số dương để cộng, số âm để trừ)"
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
                label="Gỡ lệnh khóa đặt chỗ (bookingBanUntil) nếu có"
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
