import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Form,
  Image,
  Input,
  Modal,
  Rate,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  CustomerServiceOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  listStaffReviews,
  listStaffTickets,
  moderateReview,
  updateSupportTicketStatus,
} from '../../shared/api/engagementApi';

const { Title, Text } = Typography;
const { TextArea } = Input;

const TICKET_TYPE_META = {
  ERROR: { label: 'Báo lỗi tài liệu', color: 'volcano' },
  SUPPORT: { label: 'Yêu cầu hỗ trợ', color: 'blue' },
};

const TICKET_STATUS_META = {
  NEW: { label: 'Mới', color: 'gold' },
  IN_PROGRESS: { label: 'Đang xử lý', color: 'blue' },
  RESOLVED: { label: 'Đã xử lý', color: 'green' },
};

const ALLOWED_NEXT_STATUSES = {
  NEW: ['NEW', 'IN_PROGRESS', 'RESOLVED'],
  IN_PROGRESS: ['IN_PROGRESS', 'RESOLVED'],
  RESOLVED: ['RESOLVED'],
};

function TicketManagementTab() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({ status: '', type: '', search: '', page: 1 });
  const [editingTicket, setEditingTicket] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const ticketsQuery = useQuery({
    queryKey: ['staff-support-tickets', filters],
    queryFn: () => listStaffTickets({ ...filters, limit: 10 }),
  });

  const data = ticketsQuery.data;
  const counts = data?.counts || { all: 0, NEW: 0, IN_PROGRESS: 0, RESOLVED: 0 };

  const openTicketModal = (ticket) => {
    setEditingTicket(ticket);
    form.setFieldsValue({
      status: ticket.status,
      resolutionNote: ticket.resolutionNote || '',
    });
  };

  const handleUpdateTicket = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      await updateSupportTicketStatus(editingTicket._id, values);
      message.success('Đã cập nhật trạng thái yêu cầu');
      setEditingTicket(null);
      await queryClient.invalidateQueries({ queryKey: ['staff-support-tickets'] });
    } catch (err) {
      if (err?.errorFields) return;
      message.error(err.message || 'Không thể cập nhật yêu cầu');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: 'Mã',
      dataIndex: 'ticketCode',
      key: 'ticketCode',
      width: 145,
      render: (val) => <span className="text-xs font-mono">{val}</span>,
    },
    {
      title: 'Người gửi',
      key: 'reader',
      width: 190,
      render: (_, record) => (
        <div>
          <Text strong className="block text-xs">
            {record.reader?.fullName || 'Bạn đọc'}
          </Text>
          <Text type="secondary" className="block text-[11px]">
            {record.reader?.studentCode || '—'}
            {record.reader?.email ? ` · ${record.reader.email}` : ''}
          </Text>
        </div>
      ),
    },
    {
      title: 'Loại',
      dataIndex: 'type',
      key: 'type',
      width: 150,
      render: (val) => {
        const meta = TICKET_TYPE_META[val] || TICKET_TYPE_META.SUPPORT;
        return (
          <Tag color={meta.color} className="m-0!">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Nội dung',
      key: 'content',
      render: (_, record) => (
        <div>
          <Text strong className="block text-xs">
            {record.title}
          </Text>
          <Text className="block text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
            {record.description}
          </Text>
          {record.relatedLabel && (
            <Text type="secondary" className="block text-[11px] mt-1">
              Tài liệu: {record.relatedLabel}
            </Text>
          )}
          {record.attachment?.dataUrl && (
            <div className="mt-1.5">
              <Image
                src={record.attachment.dataUrl}
                alt={record.attachment.fileName || 'Ảnh minh họa'}
                width={72}
                height={72}
                className="rounded-md object-cover border border-slate-200"
              />
            </div>
          )}
          {record.resolutionNote && (
            <div className="mt-1.5 p-1.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px]">
              <strong>Phản hồi:</strong> {record.resolutionNote}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (val) => {
        const meta = TICKET_STATUS_META[val] || TICKET_STATUS_META.NEW;
        return (
          <Tag color={meta.color} className="m-0!">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Ngày gửi',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 135,
      render: (val) => (
        <span className="text-xs font-mono">
          {val ? dayjs(val).format('DD/MM/YYYY HH:mm') : ''}
        </span>
      ),
    },
    {
      title: 'Thao tác',
      key: 'action',
      width: 110,
      fixed: 'right',
      render: (_, record) => (
        <Button size="small" type="primary" ghost onClick={() => openTicketModal(record)}>
          {record.status === 'RESOLVED' ? 'Chi tiết' : 'Xử lý'}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Tag color="default" className="m-0!">Tất cả: {counts.all || 0}</Tag>
        <Tag color="gold" className="m-0!">Mới: {counts.NEW || 0}</Tag>
        <Tag color="blue" className="m-0!">Đang xử lý: {counts.IN_PROGRESS || 0}</Tag>
        <Tag color="green" className="m-0!">Đã xử lý: {counts.RESOLVED || 0}</Tag>
      </div>

      <div className="flex flex-wrap gap-2">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm mã, tiêu đề, người gửi..."
          className="w-64!"
          value={filters.search}
          onChange={(e) =>
            setFilters((prev) => ({ ...prev, search: e.target.value, page: 1 }))
          }
        />
        <Select
          className="w-44!"
          value={filters.status}
          onChange={(val) => setFilters((prev) => ({ ...prev, status: val || '', page: 1 }))}
          options={[
            { value: '', label: 'Tất cả trạng thái' },
            ...Object.entries(TICKET_STATUS_META).map(([value, meta]) => ({
              value,
              label: meta.label,
            })),
          ]}
        />
        <Select
          className="w-48!"
          value={filters.type}
          onChange={(val) => setFilters((prev) => ({ ...prev, type: val || '', page: 1 }))}
          options={[
            { value: '', label: 'Tất cả loại yêu cầu' },
            ...Object.entries(TICKET_TYPE_META).map(([value, meta]) => ({
              value,
              label: meta.label,
            })),
          ]}
        />
        <Button
          icon={<ReloadOutlined />}
          loading={ticketsQuery.isFetching}
          onClick={() => ticketsQuery.refetch()}
        >
          Làm mới
        </Button>
      </div>

      <Table
        rowKey="_id"
        size="small"
        loading={ticketsQuery.isLoading}
        columns={columns}
        dataSource={data?.items || []}
        locale={{ emptyText: 'Chưa có yêu cầu hỗ trợ nào' }}
        scroll={{ x: 1050 }}
        pagination={{
          current: data?.pagination?.page || filters.page,
          pageSize: data?.pagination?.limit || 10,
          total: data?.pagination?.total || 0,
          onChange: (page) => setFilters((prev) => ({ ...prev, page })),
          showSizeChanger: false,
        }}
      />

      <Modal
        open={Boolean(editingTicket)}
        title={`Xử lý yêu cầu ${editingTicket?.ticketCode || ''}`}
        onCancel={() => setEditingTicket(null)}
        onOk={handleUpdateTicket}
        okText="Cập nhật"
        cancelText="Đóng"
        confirmLoading={saving}
        destroyOnClose
      >
        {editingTicket && (
          <div className="space-y-3">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 text-xs">
              <div className="font-semibold">{editingTicket.title}</div>
              <div className="mt-1 whitespace-pre-wrap">{editingTicket.description}</div>
              {editingTicket.relatedLabel && (
                <div className="mt-1 text-slate-500">Tài liệu: {editingTicket.relatedLabel}</div>
              )}
            </div>
            <Form form={form} layout="vertical" requiredMark={false}>
              <Form.Item
                name="status"
                label="Trạng thái xử lý"
                rules={[{ required: true, message: 'Vui lòng chọn trạng thái' }]}
              >
                <Select
                  options={(ALLOWED_NEXT_STATUSES[editingTicket.status] || ['NEW']).map(
                    (value) => ({
                      value,
                      label: TICKET_STATUS_META[value]?.label || value,
                    })
                  )}
                />
              </Form.Item>
              <Form.Item name="resolutionNote" label="Phản hồi cho bạn đọc">
                <TextArea
                  rows={3}
                  maxLength={1000}
                  showCount
                  placeholder="Nhập nội dung phản hồi hoặc ghi chú xử lý..."
                />
              </Form.Item>
            </Form>
          </div>
        )}
      </Modal>
    </div>
  );
}

function ReviewModerationTab() {
  const queryClient = useQueryClient();
  const [filters, setFilters] = useState({
    hidden: '',
    itemType: '',
    search: '',
    page: 1,
  });
  const [hidingReview, setHidingReview] = useState(null);
  const [hidingReason, setHidingReason] = useState('');
  const [saving, setSaving] = useState(false);

  const reviewsQuery = useQuery({
    queryKey: ['staff-reviews', filters],
    queryFn: () => listStaffReviews({ ...filters, limit: 10 }),
  });

  const data = reviewsQuery.data;

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['staff-reviews'] });
    await queryClient.invalidateQueries({ queryKey: ['reviews'] });
  };

  const handleUnhide = async (review) => {
    setSaving(true);
    try {
      await moderateReview(review._id, { hidden: false, reason: '' });
      message.success('Đã hiển thị lại đánh giá');
      await refreshAll();
    } catch (err) {
      message.error(err.message || 'Không thể hiển thị lại đánh giá');
    } finally {
      setSaving(false);
    }
  };

  const handleHide = async () => {
    if (!hidingReview) return;
    setSaving(true);
    try {
      await moderateReview(hidingReview._id, {
        hidden: true,
        reason: hidingReason.trim(),
      });
      message.success('Đã ẩn đánh giá');
      setHidingReview(null);
      setHidingReason('');
      await refreshAll();
    } catch (err) {
      message.error(err.message || 'Không thể ẩn đánh giá');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    {
      title: 'Người đánh giá',
      key: 'reader',
      width: 180,
      render: (_, record) => (
        <div>
          <Text strong className="block text-xs">
            {record.reader?.fullName || 'Bạn đọc'}
          </Text>
          <Text type="secondary" className="block text-[11px]">
            {record.reader?.studentCode || '—'}
          </Text>
        </div>
      ),
    },
    {
      title: 'Tài liệu',
      key: 'target',
      width: 210,
      render: (_, record) => (
        <div>
          <Tag color={record.itemType === 'DOCUMENT' ? 'cyan' : 'geekblue'} className="m-0! text-[10px]">
            {record.itemType === 'DOCUMENT' ? 'Tài liệu số' : 'Sách in'}
          </Tag>
          <div className="text-xs mt-1">{record.targetTitle}</div>
        </div>
      ),
    },
    {
      title: 'Số sao',
      dataIndex: 'rating',
      key: 'rating',
      width: 140,
      render: (val) => <Rate disabled value={val} className="text-xs!" />,
    },
    {
      title: 'Nhận xét',
      dataIndex: 'comment',
      key: 'comment',
      render: (val) => (
        <span className="text-xs whitespace-pre-wrap">
          {val || <Text type="secondary">Không có nhận xét</Text>}
        </span>
      ),
    },
    {
      title: 'Trạng thái',
      key: 'isHidden',
      width: 170,
      render: (_, record) => (
        <div>
          <Tag color={record.isHidden ? 'orange' : 'green'} className="m-0!">
            {record.isHidden ? 'Đang ẩn' : 'Đang hiển thị'}
          </Tag>
          {record.isHidden && record.hiddenReason && (
            <div className="text-[11px] text-slate-500 mt-1">Lý do: {record.hiddenReason}</div>
          )}
        </div>
      ),
    },
    {
      title: 'Ngày gửi',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 135,
      render: (val) => (
        <span className="text-xs font-mono">
          {val ? dayjs(val).format('DD/MM/YYYY HH:mm') : ''}
        </span>
      ),
    },
    {
      title: 'Thao tác',
      key: 'action',
      width: 140,
      fixed: 'right',
      render: (_, record) =>
        record.isHidden ? (
          <Button
            size="small"
            icon={<EyeOutlined />}
            loading={saving}
            onClick={() => handleUnhide(record)}
          >
            Hiển thị lại
          </Button>
        ) : (
          <Button
            size="small"
            danger
            icon={<EyeInvisibleOutlined />}
            onClick={() => {
              setHidingReview(record);
              setHidingReason('');
            }}
          >
            Ẩn
          </Button>
        ),
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Input
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Tìm tài liệu, người đánh giá, nhận xét..."
          className="w-64!"
          value={filters.search}
          onChange={(e) =>
            setFilters((prev) => ({ ...prev, search: e.target.value, page: 1 }))
          }
        />
        <Select
          className="w-44!"
          value={filters.itemType}
          onChange={(val) => setFilters((prev) => ({ ...prev, itemType: val || '', page: 1 }))}
          options={[
            { value: '', label: 'Tất cả tài liệu' },
            { value: 'BOOK', label: 'Sách in' },
            { value: 'DOCUMENT', label: 'Tài liệu số' },
          ]}
        />
        <Select
          className="w-44!"
          value={filters.hidden}
          onChange={(val) => setFilters((prev) => ({ ...prev, hidden: val || '', page: 1 }))}
          options={[
            { value: '', label: 'Tất cả trạng thái' },
            { value: 'false', label: 'Đang hiển thị' },
            { value: 'true', label: 'Đang ẩn' },
          ]}
        />
        <Button
          icon={<ReloadOutlined />}
          loading={reviewsQuery.isFetching}
          onClick={() => reviewsQuery.refetch()}
        >
          Làm mới
        </Button>
      </div>

      <Table
        rowKey="_id"
        size="small"
        loading={reviewsQuery.isLoading}
        columns={columns}
        dataSource={data?.items || []}
        locale={{ emptyText: 'Chưa có đánh giá nào' }}
        scroll={{ x: 1050 }}
        pagination={{
          current: data?.pagination?.page || filters.page,
          pageSize: data?.pagination?.limit || 10,
          total: data?.pagination?.total || 0,
          onChange: (page) => setFilters((prev) => ({ ...prev, page })),
          showSizeChanger: false,
        }}
      />

      <Modal
        open={Boolean(hidingReview)}
        title="Ẩn đánh giá tài liệu"
        onCancel={() => setHidingReview(null)}
        onOk={handleHide}
        okText="Ẩn đánh giá"
        okButtonProps={{ danger: true }}
        cancelText="Hủy"
        confirmLoading={saving}
        destroyOnClose
      >
        {hidingReview && (
          <div className="space-y-3">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 text-xs">
              <div>
                <strong>{hidingReview.reader?.fullName}</strong> · {hidingReview.rating} sao
              </div>
              <div className="mt-1 whitespace-pre-wrap">
                {hidingReview.comment || '(Không có nhận xét)'}
              </div>
            </div>
            <Input.TextArea
              rows={3}
              maxLength={300}
              showCount
              value={hidingReason}
              onChange={(e) => setHidingReason(e.target.value)}
              placeholder="Lý do ẩn (không bắt buộc), ví dụ: nội dung không phù hợp..."
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function StaffFeedbackPage() {
  const [tab, setTab] = useState('tickets');

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div>
        <Title level={3} className="m-0!">
          <CustomerServiceOutlined className="mr-2 text-indigo-600 dark:text-indigo-400" />
          Phản hồi & Hỗ trợ bạn đọc
        </Title>
        <Text type="secondary" className="text-xs">
          Tiếp nhận báo lỗi tài liệu, xử lý yêu cầu hỗ trợ và kiểm duyệt đánh giá tài liệu.
        </Text>
      </div>

      <Card className="shadow-xs border-slate-200 dark:border-slate-700 rounded-xl">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'tickets',
              label: (
                <Space size={6}>
                  <CustomerServiceOutlined />
                  <span>Yêu cầu hỗ trợ</span>
                </Space>
              ),
              children: <TicketManagementTab />,
            },
            {
              key: 'reviews',
              label: (
                <Space size={6}>
                  <CheckCircleOutlined />
                  <span>Kiểm duyệt đánh giá</span>
                </Space>
              ),
              children: <ReviewModerationTab />,
            },
          ]}
        />
      </Card>
    </div>
  );
}
