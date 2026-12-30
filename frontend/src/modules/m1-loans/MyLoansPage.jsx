import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MyDigitalLoans } from '../m3-digital/DigitalLoanControls';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Select,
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
  SearchOutlined,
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
  LOST: { label: 'Mất sách', color: 'red' },
};

const PAYMENT_METHOD_LABELS = {
  CASH: 'tiền mặt',
  VIETQR_MOCK: 'VietQR',
  WAIVED: 'miễn giảm',
};

const FINE_REASON_LABEL = {
  OVERDUE: 'Trễ hạn',
  DAMAGED: 'Hư hỏng',
  LOST: 'Mất sách',
};

const FINE_REASON_COLOR = {
  OVERDUE: 'orange',
  DAMAGED: 'gold',
  LOST: 'volcano',
};

const PAGE_SIZE = 6;

export default function MyLoansPage() {
  const [params, setParams] = useSearchParams();
  const digital = params.get('type') === 'digital';
  return (
    <div className="max-w-6xl mx-auto">
      <Title level={3} className="m-0!">Mượn sách</Title>
      <Tabs activeKey={digital ? 'digital' : 'paper'}
        onChange={key => setParams(key === 'digital' ? { type: key } : {})}
        items={[{ key: 'paper', label: 'Sách giấy' }, { key: 'digital', label: 'Tài liệu số' }]} />
      {digital ? <MyDigitalLoans /> : <PaperLoans />}
    </div>
  );
}

function PaperLoans() {
  const { refreshUser } = useAuth();

  const [loans, setLoans] = useState([]);
  const [finesData, setFinesData] = useState({ items: [], unpaidFineTotal: 0 });
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('active');
  const [actionId, setActionId] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [vietQrFine, setVietQrFine] = useState(null);
  const [searchText, setSearchText] = useState('');
  const [fineReasonFilter, setFineReasonFilter] = useState('ALL');
  const [fineStatusFilter, setFineStatusFilter] = useState('ALL');
  const [activePage, setActivePage] = useState(1);
  const [returnedPage, setReturnedPage] = useState(1);
  const [finesPage, setFinesPage] = useState(1);
  const didAutoPickTab = useRef(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [loansRes, finesRes] = await Promise.all([
        axiosClient.get('/loans/my'),
        axiosClient.get('/fines/my'),
        refreshUser(),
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
  }, [refreshUser]);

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
      if (err.errorCode === 'LOAN_TIME_CONFLICT') await loadAll();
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
      await loadAll();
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

  const q = searchText.trim().toLowerCase();
  const matchLoanQuery = (item) => {
    if (!q) return true;
    const hay = [
      item.bookTitleId?.title,
      ...(item.bookTitleId?.authors || []),
      item.bookTitleId?.category,
      item.bookCopyId?.copyCode,
      item.ticketId?.ticketCode,
      LOAN_STATUS_META[item.status]?.label,
      item.conditionIn === 'DAMAGED' ? 'hư hỏng' : '',
      item.status === 'LOST' || item.conditionIn === 'LOST' ? 'mất sách báo mất' : '',
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  };

  const filteredActiveLoans = activeLoans.filter(matchLoanQuery);
  const filteredReturnedLoans = returnedLoans.filter(matchLoanQuery);
  const filteredFines = (finesData.items || []).filter((fine) => {
    if (fineReasonFilter !== 'ALL' && fine.reason !== fineReasonFilter) return false;
    if (fineStatusFilter !== 'ALL' && fine.status !== fineStatusFilter) return false;
    if (!q) return true;
    const hay = [
      fine.loanItemId?.bookTitleId?.title,
      ...(fine.loanItemId?.bookTitleId?.authors || []),
      fine.loanItemId?.bookCopyId?.copyCode,
      FINE_REASON_LABEL[fine.reason],
      fine.notes,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  const pagedActiveLoans = filteredActiveLoans.slice(
    (activePage - 1) * PAGE_SIZE,
    activePage * PAGE_SIZE
  );
  const pagedReturnedLoans = filteredReturnedLoans.slice(
    (returnedPage - 1) * PAGE_SIZE,
    returnedPage * PAGE_SIZE
  );
  const pagedFines = filteredFines.slice((finesPage - 1) * PAGE_SIZE, finesPage * PAGE_SIZE);

  const renderLoanCard = (item) => {
    const statusMeta = LOAN_STATUS_META[item.status] || { label: item.status, color: 'default' };
    const isActive = ['BORROWED', 'OVERDUE'].includes(item.status);
    const isLost = item.status === 'LOST' || item.conditionIn === 'LOST';
    const isDamaged = item.conditionIn === 'DAMAGED';
    const isPastDue =
      item.status === 'OVERDUE' ||
      (item.status === 'BORROWED' && new Date(item.dueDate).getTime() < nowMs);

    const renewDisabledReason = item.renewDisabledReason || '';

    return (
      <Card
        key={item._id}
        size="small"
        className={`rounded-xl shadow-2xs ${
          isPastDue || isLost
            ? 'border-rose-200 bg-rose-50/20'
            : isDamaged
              ? 'border-amber-200 bg-amber-50/20'
              : 'border-slate-200'
        }`}
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Space size={[6, 4]} wrap>
              <Tag color={statusMeta.color} className="m-0!">
                {statusMeta.label}
              </Tag>
              {isDamaged && (
                <Tag color="gold" className="m-0!">
                  Hư hỏng
                </Tag>
              )}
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
            {isActive && item.renewDisabledCode === 'LOAN_TIME_CONFLICT' && (
              <Alert type="warning" showIcon message={renewDisabledReason}
                description="Vui lòng liên hệ thủ thư kiểm tra giờ máy chủ, sau đó bấm Làm mới." />
            )}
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
          ) : filteredActiveLoans.length === 0 ? (
            <Empty className="py-8" description="Không tìm thấy sách đang mượn khớp từ khóa" />
          ) : (
            <>
              {pagedActiveLoans.map(renderLoanCard)}
              <div className="flex justify-end pt-2">
                <Pagination
                  current={activePage}
                  pageSize={PAGE_SIZE}
                  total={filteredActiveLoans.length}
                  onChange={setActivePage}
                  showSizeChanger={false}
                  hideOnSinglePage
                />
              </div>
            </>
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
          ) : filteredReturnedLoans.length === 0 ? (
            <Empty className="py-8" description="Không tìm thấy lịch sử mượn trả khớp từ khóa" />
          ) : (
            <>
              {pagedReturnedLoans.map(renderLoanCard)}
              <div className="flex justify-end pt-2">
                <Pagination
                  current={returnedPage}
                  pageSize={PAGE_SIZE}
                  total={filteredReturnedLoans.length}
                  onChange={setReturnedPage}
                  showSizeChanger={false}
                  hideOnSinglePage
                />
              </div>
            </>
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
            type={unpaidTotal > 0 || overdueLoansCount > 0 ? 'warning' : 'info'}
            showIcon
            message={`Tổng dư nợ phí phạt chưa thanh toán: ${unpaidTotal.toLocaleString('vi-VN')} VNĐ`}
            description={
              unpaidTotal > 0
                ? 'Các khoản phạt của sách đã trả có thể thanh toán trực tuyến qua VietQR hoặc tại quầy. Riêng sách đang quá hạn chưa trả sẽ tiếp tục cộng dồn theo ngày cho đến khi hoàn trả sách tại quầy.'
                : overdueLoansCount > 0
                  ? `Bạn đang có ${overdueLoansCount} cuốn sách quá hạn chưa hoàn trả. Vui lòng mang sách đến quầy để hoàn trả sớm.`
                  : 'Tài khoản của bạn hiện không có khoản nợ phí phạt nào.'
            }
          />

          <div className="flex flex-wrap gap-2.5">
            <Select
              className="w-40"
              value={fineReasonFilter}
              onChange={(v) => {
                setFineReasonFilter(v);
                setFinesPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả vi phạm' },
                { value: 'OVERDUE', label: 'Trễ hạn' },
                { value: 'DAMAGED', label: 'Hư hỏng' },
                { value: 'LOST', label: 'Mất sách' },
              ]}
            />
            <Select
              className="w-40"
              value={fineStatusFilter}
              onChange={(v) => {
                setFineStatusFilter(v);
                setFinesPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả trạng thái' },
                { value: 'UNPAID', label: 'Chưa đóng' },
                { value: 'PAID', label: 'Đã đóng' },
              ]}
            />
          </div>

          {filteredFines.length === 0 ? (
            <Empty className="py-6" description="Không có khoản phí phạt nào phù hợp bộ lọc" />
          ) : (
            <div className="space-y-3">
              {pagedFines.map((fine) => {
                const isAccruing =
                  fine.status === 'UNPAID' &&
                  ['BORROWED', 'OVERDUE'].includes(fine.loanItemId?.status) &&
                  !fine.loanItemId?.returnedAt;

                return (
                <Card key={fine._id} size="small" className="border-slate-200 rounded-xl">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <Space wrap size={6}>
                        <Tag
                          color={
                            fine.status !== 'UNPAID'
                              ? 'green'
                              : isAccruing
                                ? 'volcano'
                                : 'error'
                          }
                          className="m-0!"
                        >
                          {fine.status !== 'UNPAID'
                            ? 'Đã thanh toán'
                            : isAccruing
                              ? 'Đang cộng dồn (chưa trả sách)'
                              : 'Chưa thanh toán'}
                        </Tag>
                        <Tag color={FINE_REASON_COLOR[fine.reason] || 'default'} className="m-0!">
                          {FINE_REASON_LABEL[fine.reason] || 'Vi phạm khác'}
                        </Tag>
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

                    {fine.status === 'UNPAID' &&
                      (isAccruing ? (
                        <Tooltip title="Khoản phạt đang tăng theo ngày mở cửa. Vui lòng mang sách đến quầy hoàn trả để chốt số tiền trước khi thanh toán.">
                          <Button disabled icon={<ClockCircleOutlined />}>
                            Trả sách để chốt phạt
                          </Button>
                        </Tooltip>
                      ) : (
                        <Button
                          type="primary"
                          icon={<QrcodeOutlined />}
                          onClick={() => setVietQrFine(fine)}
                        >
                          Thanh toán VietQR
                        </Button>
                      ))}
                  </div>
                </Card>
              );
              })}
              <div className="flex justify-end pt-2">
                <Pagination
                  current={finesPage}
                  pageSize={PAGE_SIZE}
                  total={filteredFines.length}
                  onChange={setFinesPage}
                  showSizeChanger={false}
                  hideOnSinglePage
                />
              </div>
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Title level={4} className="m-0!">Phiếu mượn sách giấy</Title>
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
            {unpaidCount > 0
              ? `${unpaidCount} khoản chưa thanh toán`
              : overdueLoansCount > 0
                ? 'Đang có sách trễ hạn chờ hoàn trả'
                : 'Hiện không có nợ phí phạt'}
          </div>
        </button>
      </div>

      <Card className="shadow-xs border-slate-200 rounded-xl">
        <div className="mb-3">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Tìm sách, mã sách, mã phiếu..."
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setActivePage(1);
              setReturnedPage(1);
              setFinesPage(1);
            }}
          />
        </div>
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
            Xác nhận đã chuyển khoản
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
              <Descriptions.Item label="Thụ hưởng">Thư viện SmartLib AI</Descriptions.Item>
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
