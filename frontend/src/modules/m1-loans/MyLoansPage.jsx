import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Modal,
  Popconfirm,
  Space,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  BookOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  HistoryOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { QRCodeCanvas } from 'qrcode.react';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookInlineTitle from '../../shared/components/BookInlineTitle';
import { useAuth } from '../../shared/context/AuthContext';

const { Title, Text } = Typography;

const LOAN_STATUS_META = {
  BORROWED: { label: 'Đang mượn', color: 'processing' },
  OVERDUE: { label: 'Quá hạn', color: 'error' },
  RETURNED: { label: 'Đã trả', color: 'default' },
  LOST: { label: 'Báo mất', color: 'volcano' },
};

const PAYMENT_METHOD_LABELS = {
  CASH: 'tiền mặt',
  VIETQR_MOCK: 'VietQR',
  WAIVED: 'miễn giảm',
};

const FINE_REASON_LABEL = {
  OVERDUE: 'Trả sách trễ hạn',
  DAMAGED: 'Làm hư hỏng sách',
  LOST: 'Làm mất sách',
};

export default function MyLoansPage() {
  const { refreshUser } = useAuth();

  const [loans, setLoans] = useState([]);
  const [finesData, setFinesData] = useState({ items: [], unpaidFineTotal: 0 });
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('active');
  const [actionId, setActionId] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [vietQrFine, setVietQrFine] = useState(null);
  const didAutoPickTab = useRef(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [loansRes, finesRes] = await Promise.all([
        axiosClient.get('/loans/my'),
        axiosClient.get('/fines/my'),
      ]);
      const nextLoans = Array.isArray(loansRes?.data) ? loansRes.data : [];
      const nextFines = finesRes?.data || { items: [], unpaidFineTotal: 0 };

      setLoans(nextLoans);
      setFinesData(nextFines);

      if (!didAutoPickTab.current) {
        didAutoPickTab.current = true;
        const activeL = nextLoans.filter((l) => ['BORROWED', 'OVERDUE'].includes(l.status));
        const unpaidF = (nextFines.items || []).filter((f) => f.status === 'UNPAID');
        const returnedL = nextLoans.filter((l) => !['BORROWED', 'OVERDUE'].includes(l.status));

        if (activeL.length > 0) setActiveTab('active');
        else if (unpaidF.length > 0) setActiveTab('fines');
        else if (returnedL.length > 0) setActiveTab('returned');
      }
    } catch (err) {
      message.error(err.message || 'Không thể tải dữ liệu mượn trả');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleRenew = async (itemId) => {
    setActionId(itemId);
    try {
      await axiosClient.post(`/loans/items/${itemId}/renew`);
      message.success('Gia hạn mượn sách thành công');
      await loadAll();
    } catch (err) {
      message.error(err.message || 'Không thể gia hạn');
    } finally {
      setActionId('');
    }
  };

  const handleConfirmVietQrMock = async () => {
    if (!vietQrFine) return;
    setActionId(vietQrFine._id);
    try {
      await axiosClient.post(`/fines/${vietQrFine._id}/pay-vietqr-mock`, {
        notes: 'Thanh toán qua VietQR mô phỏng bởi sinh viên',
      });
      message.success('Thanh toán VietQR thành công! Dư nợ phạt đã được cập nhật.');
      setVietQrFine(null);
      await Promise.all([loadAll(), refreshUser()]);
    } catch (err) {
      message.error(err.message || 'Không thể thanh toán khoản phạt');
    } finally {
      setActionId('');
    }
  };

  const activeLoans = loans.filter((l) => ['BORROWED', 'OVERDUE'].includes(l.status));
  const returnedLoans = loans.filter((l) => !['BORROWED', 'OVERDUE'].includes(l.status));
  const dueSoonOrOverdueLoans = activeLoans.filter((l) => {
    if (l.status === 'OVERDUE') return true;
    const diffMs = new Date(l.dueDate).getTime() - nowMs;
    return diffMs <= 3 * 24 * 3600 * 1000;
  });
  const overdueLoansCount = activeLoans.filter(
    (l) => l.status === 'OVERDUE' || new Date(l.dueDate).getTime() < nowMs
  ).length;
  const unpaidCount = (finesData.items || []).filter((f) => f.status === 'UNPAID').length;
  const unpaidTotal = finesData.unpaidFineTotal || 0;

  const renderLoanCard = (item) => {
    const statusMeta = LOAN_STATUS_META[item.status] || { label: item.status, color: 'default' };
    const isActive = ['BORROWED', 'OVERDUE'].includes(item.status);
    const isPastDue =
      item.status === 'OVERDUE' ||
      (item.status === 'BORROWED' && new Date(item.dueDate).getTime() < nowMs);

    let renewDisabledReason = '';
    if (isPastDue) renewDisabledReason = 'Sách đã quá hạn không thể gia hạn';
    else if (item.renewalCount >= (item.maxRenewals ?? 2))
      renewDisabledReason = 'Đã đạt số lần gia hạn tối đa';
    

    return (
      <Card
        key={item._id}
        size="small"
        className={`rounded-xl shadow-2xs ${
          isPastDue ? 'border-rose-200 bg-rose-50/20' : 'border-slate-200'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Space size={[6, 4]} wrap>
              <Tag color={statusMeta.color} className="m-0!">
                {statusMeta.label}
              </Tag>
              <span className="sl-category-pill font-mono text-slate-700!">
                {item.bookCopyId?.copyCode}
              </span>
              {item.ticketId?.ticketCode && (
                <span className="text-xs text-slate-500 font-mono">
                  Phiếu: {item.ticketId.ticketCode}
                </span>
              )}
            </Space>
            <div className="flex items-center gap-2">
              <BookInlineTitle
                title={item.bookTitleId?.title || 'Đầu sách'}
                authors={item.bookTitleId?.authors}
                category={item.bookTitleId?.category}
                coverUrl={item.bookTitleId?.coverUrl}
              />
              <Link
                to={`/books/${item.bookTitleId?._id || item.bookTitleId}`}
                className="text-xs text-indigo-600 hover:underline shrink-0"
              >
                Xem sách
              </Link>
            </div>
            <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
              <span>Ngày mượn: {dayjs(item.borrowedAt).format('DD/MM/YYYY')}</span>
              <span className={isPastDue ? 'text-rose-600 font-semibold' : ''}>
                Hạn trả: {dayjs(item.dueDate).format('DD/MM/YYYY HH:mm')}
              </span>
              {item.returnedAt && (
                <span className="text-slate-700 font-medium">
                  Hoàn trả: {dayjs(item.returnedAt).format('DD/MM/YYYY HH:mm')}
                </span>
              )}
              <span>
                Gia hạn: {item.renewalCount}/{item.maxRenewals ?? 2}
              </span>
            </div>
          </div>

          {isActive && (
            <div className="shrink-0">
              <Tooltip title={renewDisabledReason || 'Gia hạn thêm 1 chu kỳ mượn'}>
                <Button
                  type="primary"
                  ghost
                  disabled={!item.canRenew}
                  loading={actionId === item._id}
                  icon={<ReloadOutlined />}
                  onClick={() => handleRenew(item._id)}
                >
                  Gia hạn
                </Button>
              </Tooltip>
            </div>
          )}
        </div>
      </Card>
    );
  };

  const tabItems = [
    {
      key: 'active',
      label: (
        <Space size={6}>
          <BookOutlined />
          <span>Đang mượn ({activeLoans.length})</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {activeLoans.length === 0 ? (
            <Empty
              className="py-8"
              description={
                <div className="space-y-1">
                  <div className="font-medium text-slate-700">
                    Hiện tại bạn không có cuốn sách nào đang mượn
                  </div>
                  <div className="text-xs text-slate-500">
                    Tra cứu kho sách hoặc mang Thẻ QR 60s tới quầy Thủ thư để mượn sách
                  </div>
                </div>
              }
            >
              <Space wrap>
                <Link to="/catalog">
                  <Button type="primary">Tra cứu Kho sách</Button>
                </Link>
                {returnedLoans.length > 0 && (
                  <Button onClick={() => setActiveTab('returned')}>
                    Xem lịch sử đã trả ({returnedLoans.length})
                  </Button>
                )}
              </Space>
            </Empty>
          ) : (
            activeLoans.map(renderLoanCard)
          )}
        </div>
      ),
    },
    {
      key: 'returned',
      label: (
        <Space size={6}>
          <HistoryOutlined />
          <span>Đã trả ({returnedLoans.length})</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {returnedLoans.length === 0 ? (
            <Empty className="py-8" description="Chưa có lịch sử sách đã hoàn trả" />
          ) : (
            returnedLoans.map(renderLoanCard)
          )}
        </div>
      ),
    },
    {
      key: 'fines',
      label: (
        <Space size={6}>
          <WalletOutlined />
          <span>Phí phạt ({unpaidCount})</span>
        </Space>
      ),
      children: (
        <div className="space-y-4">
          <Alert
            type={unpaidTotal > 0 ? 'warning' : 'info'}
            showIcon
            message={`Tổng dư nợ phí phạt chưa thanh toán: ${unpaidTotal.toLocaleString('vi-VN')} VNĐ`}
            description={
              unpaidTotal > 0
                ? 'Bạn có thể thanh toán trực tuyến bằng mã VietQR bên dưới hoặc nộp tại quầy Thủ thư.'
                : 'Tài khoản của bạn hoàn toàn sạch nợ phí phạt.'
            }
          />

          {(finesData.items || []).length === 0 ? (
            <Empty className="py-6" description="Không có lịch sử phí phạt nào" />
          ) : (
            <div className="space-y-3">
              {finesData.items.map((fine) => (
                <Card key={fine._id} size="small" className="border-slate-200 rounded-xl">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <Space wrap size={6}>
                        <Tag color={fine.status === 'UNPAID' ? 'error' : 'default'} className="m-0!">
                          {fine.status === 'UNPAID' ? 'Chưa thanh toán' : 'Đã thanh toán'}
                        </Tag>
                        <span className="sl-category-pill">
                          {FINE_REASON_LABEL[fine.reason] || fine.reason}
                        </span>
                        {fine.loanItemId?.bookCopyId?.copyCode && (
                          <span className="sl-category-pill font-mono">
                            {fine.loanItemId.bookCopyId.copyCode}
                          </span>
                        )}
                      </Space>
                      <div className="flex items-center gap-2 flex-wrap">
                        <BookInlineTitle
                          title={fine.loanItemId?.bookTitleId?.title || 'Khoản phạt thư viện'}
                          authors={fine.loanItemId?.bookTitleId?.authors}
                          category={fine.loanItemId?.bookTitleId?.category}
                          coverUrl={fine.loanItemId?.bookTitleId?.coverUrl}
                        />
                        <span className="font-semibold text-rose-600">
                          {(fine.amount || 0).toLocaleString('vi-VN')}đ
                        </span>
                      </div>
                      <Text className="text-xs text-slate-600 block">
                        {fine.notes}
                        {fine.paidAt
                          ? ` • Đã đóng (${PAYMENT_METHOD_LABELS[fine.paymentMethod] || 'khác'}) lúc ${dayjs(fine.paidAt).format('DD/MM/YYYY HH:mm')}`
                          : ''}
                      </Text>
                    </div>

                    {fine.status === 'UNPAID' && (
                      <Button
                        type="primary"
                        icon={<QrcodeOutlined />}
                        onClick={() => setVietQrFine(fine)}
                      >
                        Thanh toán VietQR
                      </Button>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Title level={3} className="m-0!">
          Mượn sách
        </Title>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={loadAll}>
          Làm mới
        </Button>
      </div>

      {/* 4 Overview Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => setActiveTab('active')}
          className={`text-left p-4 rounded-xl bg-white border transition cursor-pointer shadow-2xs ${
            activeTab === 'active'
              ? 'border-indigo-400 ring-2 ring-indigo-500/10'
              : 'border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>ĐANG MƯỢN</span>
            <BookOutlined className="text-indigo-600 text-base" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {activeLoans.length} <span className="text-sm font-normal text-slate-500">cuốn</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Đã hoàn trả trước đó: {returnedLoans.length} cuốn
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('active')}
          className={`text-left p-4 rounded-xl border transition cursor-pointer shadow-2xs ${
            dueSoonOrOverdueLoans.length > 0
              ? 'bg-amber-50/50 border-amber-300'
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>SẮP ĐẾN HẠN / QUÁ HẠN</span>
            <ExclamationCircleOutlined
              className={`text-base ${
                overdueLoansCount > 0
                  ? 'text-rose-600'
                  : dueSoonOrOverdueLoans.length > 0
                    ? 'text-amber-600'
                    : 'text-slate-400'
              }`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              overdueLoansCount > 0
                ? 'text-rose-600'
                : dueSoonOrOverdueLoans.length > 0
                  ? 'text-amber-700'
                  : 'text-slate-900'
            }`}
          >
            {dueSoonOrOverdueLoans.length}{' '}
            <span className="text-sm font-normal text-slate-500">cuốn</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {overdueLoansCount > 0
              ? `${overdueLoansCount} cuốn đã quá hạn trả`
              : 'Không có sách nào bị trễ hạn'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('fines')}
          className={`text-left p-4 rounded-xl border transition cursor-pointer shadow-2xs ${
            unpaidTotal > 0
              ? 'bg-rose-50/50 border-rose-300'
              : activeTab === 'fines'
                ? 'bg-white border-indigo-400 ring-2 ring-indigo-500/10'
                : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>PHÍ PHẠT CHƯA ĐÓNG</span>
            <WalletOutlined
              className={`text-base ${unpaidTotal > 0 ? 'text-rose-600' : 'text-slate-400'}`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              unpaidTotal > 0 ? 'text-rose-600' : 'text-slate-900'
            }`}
          >
            {unpaidTotal.toLocaleString('vi-VN')}đ
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {unpaidCount > 0 ? `${unpaidCount} khoản chờ thanh toán` : 'Tài khoản không nợ phí phạt'}
          </div>
        </button>
      </div>

      <Card className="shadow-xs border-slate-200 rounded-xl">
        <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />
      </Card>

      <Modal
        open={Boolean(vietQrFine)}
        onCancel={() => setVietQrFine(null)}
        title="Thanh toán Phí phạt qua VietQR (Mô phỏng)"
        footer={[
          <Button key="close" onClick={() => setVietQrFine(null)}>
            Đóng
          </Button>,
          <Button
            key="confirm"
            type="primary"
            icon={<CheckCircleOutlined />}
            loading={actionId === vietQrFine?._id}
            onClick={handleConfirmVietQrMock}
          >
            Xác nhận đã chuyển khoản (Demo)
          </Button>,
        ]}
        destroyOnClose
      >
        {vietQrFine && (
          <div className="flex flex-col items-center gap-4 py-2">
            <div className="p-3 bg-white border-2 border-indigo-100 rounded-xl">
              <QRCodeCanvas
                value={`VIETQR|SMARTLIB|${vietQrFine._id}|${vietQrFine.amount}|SLFINE-${vietQrFine._id.slice(-6).toUpperCase()}`}
                size={200}
                level="M"
                includeMargin
              />
            </div>
            <Descriptions bordered size="small" column={1} className="w-full">
              <Descriptions.Item label="Thụ hưởng">Thư viện SmartLib AI (VietQR Demo)</Descriptions.Item>
              <Descriptions.Item label="Số tiền">
                <Text strong className="text-rose-600">
                  {(vietQrFine.amount || 0).toLocaleString('vi-VN')} VNĐ
                </Text>
              </Descriptions.Item>
              <Descriptions.Item label="Nội dung CK">
                <Tag color="blue" className="font-mono">
                  SLFINE-{vietQrFine._id.slice(-6).toUpperCase()}
                </Tag>
              </Descriptions.Item>
            </Descriptions>
          </div>
        )}
      </Modal>
    </div>
  );
}
