import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Button,
  Card,
  Input,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  AuditOutlined,
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text } = Typography;

const ACTION_META = {
  POLICY_UPDATE: { label: 'Cập nhật chính sách', color: 'purple' },
  USER_STATUS_CHANGE: { label: 'Cập nhật tài khoản / thẻ', color: 'volcano' },
  BOOK_CREATE: { label: 'Thêm đầu sách mới', color: 'blue' },
  BOOK_UPDATE: { label: 'Chỉnh sửa đầu sách', color: 'geekblue' },
  REVIEW_HIDE: { label: 'Ẩn đánh giá tài liệu', color: 'orange' },
  REVIEW_UNHIDE: { label: 'Hiển thị lại đánh giá', color: 'lime' },
  SCHOOL_JOIN: { label: 'Cấp thẻ tự động qua Google', color: 'green' },
  SCHOOL_LINK: { label: 'Liên kết hồ sơ với Google', color: 'blue' },
  SCHOOL_FACULTY: { label: 'Cập nhật khoa sinh viên', color: 'blue' },
  SCHOOL_APPROVE: { label: 'Duyệt thẻ sinh viên', color: 'green' },
  TICKET_STATUS_UPDATE: { label: 'Xử lý yêu cầu hỗ trợ', color: 'gold' },
  DOC_UPLOAD: { label: 'Tải lên tài liệu số', color: 'cyan' },
  DOC_CREATE: { label: 'Tải lên tài liệu số', color: 'cyan' },
  DOC_UPDATE: { label: 'Cập nhật / phân quyền tài liệu', color: 'geekblue' },
  DOC_NEW_VERSION: { label: 'Cập nhật phiên bản PDF', color: 'cyan' },
  DOC_REVOKE: { label: 'Thu hồi quyền tài liệu', color: 'red' },
  DOC_UNREVOKE: { label: 'Khôi phục quyền tài liệu', color: 'lime' },
  DOC_STREAM: { label: 'Đọc trực tuyến tài liệu', color: 'cyan' },
  DOC_VIEW: { label: 'Xem tài liệu số', color: 'blue' },
  DIGITAL_BORROW: { label: 'Mượn tài liệu số', color: 'blue' },
  DIGITAL_RENEW: { label: 'Gia hạn mượn số', color: 'gold' },
  DIGITAL_RETURN: { label: 'Trả sớm tài liệu số', color: 'green' },
  DOC_DOWNLOAD: { label: 'Tải xuống (không còn hỗ trợ)', color: 'default' },
  LOAN_CHECKOUT: { label: 'Xuất phiếu mượn sách', color: 'green' },
  LOAN_RETURN: { label: 'Nhận hoàn trả sách', color: 'lime' },
  FINE_PAY_CASH: { label: 'Thu phạt tiền mặt', color: 'gold' },
  FINE_PAY_VIETQR: { label: 'Thu phạt VietQR', color: 'emerald' },
  FINE_REVERT_UNPAID: { label: 'Hoàn tác thu phạt', color: 'orange' },
  ANALYTICS_NL_QUERY: { label: 'Tra cứu dữ liệu điều hành', color: 'default' },
  ADMIN_NL_QUERY: { label: 'Tra cứu dữ liệu điều hành', color: 'default' },
};

const TARGET_LABELS = {
  SystemPolicy: 'Chính sách hệ thống',
  User: 'Người dùng',
  BookTitle: 'Đầu sách',
  BookCopy: 'Bản sao sách',
  DigitalDocument: 'Tài liệu số (PDF)',
  LoanTicket: 'Phiếu mượn',
  LoanItem: 'Chi tiết mượn',
  FineLedger: 'Sổ phạt',
  Analytics: 'Báo cáo thống kê',
  Review: 'Đánh giá tài liệu',
  SupportTicket: 'Yêu cầu hỗ trợ',
  ShelfItem: 'Tủ sách cá nhân',
};

const ROLE_TAGS = {
  ADMIN: { label: 'Quản trị viên', color: 'red' },
  LIBRARIAN: { label: 'Thủ thư', color: 'cyan' },
  READER: { label: 'Bạn đọc', color: 'blue' },
};

function summarizeMetadata(meta) {
  if (!meta || typeof meta !== 'object') return 'Không có chi tiết bổ sung';
  const parts = [];
  if (meta.amount !== undefined) {
    parts.push(`Số tiền: ${Number(meta.amount).toLocaleString('vi-VN')}đ`);
  }
  if (meta.paymentMethod) {
    const pm =
      meta.paymentMethod === 'VIETQR_MOCK'
        ? 'VietQR'
        : meta.paymentMethod === 'CASH'
          ? 'Tiền mặt'
          : meta.paymentMethod === 'WAIVED'
            ? 'Miễn giảm'
            : 'Khác';
    parts.push(`PT: ${pm}`);
  }
  if (meta.finePerDay !== undefined) {
    parts.push(`Phạt/ngày: ${Number(meta.finePerDay).toLocaleString('vi-VN')}đ`);
  }
  if (meta.maxBorrowBooksStudent !== undefined) {
    parts.push(`Hạn mức: ${meta.maxBorrowBooksStudent} cuốn`);
  }
  if (meta.isbn) parts.push(`ISBN: ${meta.isbn}`);
  if (meta.fileName) parts.push(`Tệp: ${meta.fileName}`);
  if (meta.borrowerCode) parts.push(`Mã bạn đọc: ${meta.borrowerCode}`);
  if (meta.totalItems !== undefined) parts.push(`${meta.totalItems} cuốn`);
  if (meta.previousStatus) {
    const labels = { NEW: 'Mới', IN_PROGRESS: 'Đang xử lý', RESOLVED: 'Đã xử lý' };
    parts.push(labels[meta.previousStatus] + ' → ' + labels[meta.status]);
  } else if (meta.status) {
    const statusVi =
      meta.status === 'ACTIVE'
        ? 'Hoạt động'
        : meta.status === 'SUSPENDED'
          ? 'Tạm khóa'
          : 'Đã cập nhật';
    parts.push(`Trạng thái: ${statusVi}`);
  }
  if (meta.reason) parts.push(`${meta.reason}`);
  if (meta.query) parts.push(`"${meta.query}"`);
  if (meta.ticketCode) parts.push(`Mã yêu cầu: ${meta.ticketCode}`);
  if (meta.title) parts.push(`Tên: ${meta.title}`);

  if (parts.length > 0) return parts.join(' • ');
  return 'Không có chi tiết bổ sung';
}

export default function AdminAuditLogsPage() {
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [targetType, setTargetType] = useState('');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const logsQuery = useQuery({
    queryKey: ['admin-audit-logs', { search, action, targetType, page }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (action) params.set('action', action);
      if (targetType) params.set('targetType', targetType);
      params.set('page', String(page));
      params.set('limit', '15');
      const res = await axiosClient.get(`/admin/audit-logs?${params.toString()}`);
      return res?.data;
    },
  });

  const handleExportExcel = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const resData = await axiosClient.get('/admin/analytics/export-csv', {
        params: { type: 'audit', format: 'xlsx' },
        responseType: 'blob',
      });
      const blob =
        resData instanceof Blob
          ? resData
          : new Blob([resData], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `smartlib-audit-${dayjs().format('YYYYMMDD-HHmm')}.xlsx`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 500);
      message.success('Đã xuất Nhật ký kiểm toán hệ thống (.xlsx)');
    } catch (err) {
      message.error(err?.message || 'Không thể xuất file Excel');
    } finally {
      setExporting(false);
    }
  };

  const data = logsQuery.data;
  const actionOptions = Array.from(
    new Set([...Object.keys(ACTION_META), ...(data?.availableActions || [])])
  ).map((act) => ({
    value: act,
    label: ACTION_META[act]?.label || 'Hoạt động khác',
  }));

  const columns = [
    {
      title: 'Thời gian',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 155,
      render: (val) => (
        <span className="text-xs font-mono">
          {val ? dayjs(val).format('DD/MM/YYYY HH:mm') : 'Chưa có'}
        </span>
      ),
    },
    {
      title: 'Hành động',
      dataIndex: 'action',
      key: 'action',
      width: 210,
      render: (val) => {
        const meta = ACTION_META[val] || { label: 'Hoạt động khác', color: 'default' };
        return (
          <Tag color={meta.color === 'emerald' ? 'green' : meta.color} className="m-0! font-medium">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Người thực hiện',
      key: 'actor',
      width: 220,
      render: (_, rec) => {
        if (!rec.actorId) return <Text type="secondary">Hệ thống tự động</Text>;
        const rMeta = ROLE_TAGS[rec.actorId.role] || { label: rec.actorId.role, color: 'default' };
        return (
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Text strong className="text-xs">
                {rec.actorId.fullName}
              </Text>
              <Tag color={rMeta.color} className="m-0! text-[10px] leading-tight px-1.5">
                {rMeta.label}
              </Tag>
            </div>
            <div className="text-[11px] text-slate-500">{rec.actorId.email}</div>
          </div>
        );
      },
    },
    {
      title: 'Đối tượng',
      key: 'target',
      width: 165,
      render: (_, rec) => (
        <div>
          <div className="text-xs font-medium">
            {TARGET_LABELS[rec.targetType] || 'Hệ thống'}
          </div>
          {rec.targetId && (
            <div className="text-[10px] font-mono text-slate-400">
              #{String(rec.targetId).slice(-8)}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Chi tiết thao tác',
      key: 'metadata',
      render: (_, rec) => (
        <span className="text-xs text-slate-600 dark:text-slate-300">
          {summarizeMetadata(rec.metadata)}
        </span>
      ),
    },
    {
      title: 'IP',
      dataIndex: 'ipAddress',
      key: 'ipAddress',
      width: 125,
      render: (val) => (
        <span className="text-xs font-mono text-slate-500">{val || 'Không ghi nhận'}</span>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Title level={3} className="m-0!">
            <AuditOutlined className="mr-2 text-indigo-600 dark:text-indigo-400" />
            Nhật ký Kiểm toán Hệ thống
          </Title>
          <Text type="secondary" className="text-xs">
            Theo dõi lịch sử thao tác quản trị, cấu hình chính sách, giao dịch thu phạt và truy vết bảo mật
          </Text>
        </div>

        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={logsQuery.isFetching}
            onClick={() => logsQuery.refetch()}
          >
            Làm mới
          </Button>
          <Button
            type="primary"
            icon={<DownloadOutlined />}
            loading={exporting}
            onClick={handleExportExcel}
          >
            Xuất Excel (.xlsx)
          </Button>
        </Space>
      </div>

      <Card className="shadow-xs border-slate-200 dark:border-slate-700 rounded-xl">
        <div className="flex flex-wrap gap-3 mb-4">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Tìm theo người thực hiện, email, nội dung hoặc IP..."
            className="w-80!"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />

          <Select
            className="w-60!"
            value={action}
            onChange={(v) => {
              setAction(v || '');
              setPage(1);
            }}
            options={[
              { value: '', label: 'Tất cả hành động' },
              ...actionOptions,
            ]}
          />

          <Select
            className="w-52!"
            value={targetType}
            onChange={(v) => {
              setTargetType(v || '');
              setPage(1);
            }}
            options={[
              { value: '', label: 'Tất cả đối tượng' },
              ...Object.entries(TARGET_LABELS).map(([k, v]) => ({
                value: k,
                label: v,
              })),
            ]}
          />
        </div>

        <Table
          rowKey="_id"
          size="middle"
          loading={logsQuery.isLoading}
          columns={columns}
          dataSource={data?.items || []}
          locale={{ emptyText: 'Chưa có bản ghi nhật ký kiểm toán nào' }}
          pagination={{
            current: data?.pagination?.page || page,
            pageSize: data?.pagination?.limit || 15,
            total: data?.pagination?.total || 0,
            onChange: (p) => setPage(p),
            showSizeChanger: false,
          }}
          scroll={{ x: 960 }}
        />
      </Card>
    </div>
  );
}

