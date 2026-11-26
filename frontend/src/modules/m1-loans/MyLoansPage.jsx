import React, { useCallback, useEffect, useState } from 'react';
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
  QrcodeOutlined,
  ReloadOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { QRCodeCanvas } from 'qrcode.react';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import { useAuth } from '../../shared/context/AuthContext';

const { Title, Text } = Typography;

const LOAN_STATUS_META = {
  BORROWED: { label: 'Đang mượn', color: 'blue' },
  OVERDUE: { label: 'Quá hạn', color: 'red' },
  RETURNED: { label: 'Đã trả', color: 'green' },
  LOST: { label: 'Báo mất', color: 'volcano' },
};

const RES_STATUS_META = {
  HOLDING: { label: 'Đang giữ sách', color: 'green' },
  WAITLISTED: { label: 'Đang xếp hàng chờ', color: 'orange' },
  FULFILLED: { label: 'Đã nhận sách', color: 'blue' },
  EXPIRED: { label: 'Hết hạn giữ', color: 'default' },
  CANCELLED: { label: 'Đã hủy', color: 'default' },
};

const FINE_REASON_LABEL = {
  OVERDUE: 'Trả sách trễ hạn',
  DAMAGED: 'Làm hư hỏng sách',
  LOST: 'Làm mất sách',
};

function formatCountdown(expiresAt, nowMs) {
  if (!expiresAt) return '—';
  const diff = new Date(expiresAt).getTime() - nowMs;
  if (diff <= 0) return 'Đã hết hạn';
  const totalSec = Math.floor(diff / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function MyLoansPage() {
  const { refreshUser } = useAuth();

  const [loans, setLoans] = useState([]);
  const [reservations, setReservations] = useState([]);
  const [finesData, setFinesData] = useState({ items: [], unpaidFineTotal: 0 });
  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [vietQrFine, setVietQrFine] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [loansRes, resRes, finesRes] = await Promise.all([
        axiosClient.get('/loans/my'),
        axiosClient.get('/reservations/my'),
        axiosClient.get('/fines/my'),
      ]);
      setLoans(Array.isArray(loansRes?.data) ? loansRes.data : []);
      setReservations(Array.isArray(resRes?.data) ? resRes.data : []);
      setFinesData(finesRes?.data || { items: [], unpaidFineTotal: 0 });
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

  const handleCancelReservation = async (resId) => {
    setActionId(resId);
    try {
      await axiosClient.delete(`/reservations/${resId}`);
      message.success('Đã hủy phiếu đặt giữ');
      await loadAll();
    } catch (err) {
      message.error(err.message || 'Không thể hủy đặt giữ');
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
  const unpaidCount = (finesData.items || []).filter((f) => f.status === 'UNPAID').length;
  const activeResCount = reservations.filter((r) => ['HOLDING', 'WAITLISTED'].includes(r.status)).length;

  const renderLoanCard = (item) => {
    const statusMeta = LOAN_STATUS_META[item.status] || { label: item.status, color: 'default' };
    const isPastDue =
      item.status === 'OVERDUE' ||
      (item.status === 'BORROWED' && new Date(item.dueDate).getTime() < nowMs);

    let renewDisabledReason = '';
    if (isPastDue) renewDisabledReason = 'Sách đã quá hạn không thể gia hạn';
    else if (item.renewalCount >= (item.maxRenewals ?? 2))
      renewDisabledReason = 'Đã đạt số lần gia hạn tối đa';
    else if (item.waitlistCount > 0)
      renewDisabledReason = `Đang có ${item.waitlistCount} người xếp hàng chờ đầu sách này`;

    return (
      <Card key={item._id} size="small" className="border-slate-200 rounded-xl shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <Space size={[6, 4]} wrap>
              <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
              <Tag color="geekblue" className="font-mono">
                {item.bookCopyId?.copyCode}
              </Tag>
              {item.ticketId?.ticketCode && <Tag>{item.ticketId.ticketCode}</Tag>}
            </Space>
            <div>
              <Link
                to={`/books/${item.bookTitleId?._id || item.bookTitleId}`}
                className="font-semibold text-slate-900 hover:text-indigo-600"
              >
                {item.bookTitleId?.title || 'Đầu sách'}
              </Link>
            </div>
            <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
              <span>Ngày mượn: {dayjs(item.borrowedAt).format('DD/MM/YYYY')}</span>
              <span className={isPastDue ? 'text-red-600 font-semibold' : ''}>
                Hạn trả: {dayjs(item.dueDate).format('DD/MM/YYYY HH:mm')}
              </span>
              {item.returnedAt && (
                <span>Đã trả: {dayjs(item.returnedAt).format('DD/MM/YYYY HH:mm')}</span>
              )}
              <span>
                Gia hạn: {item.renewalCount}/{item.maxRenewals ?? 2}
              </span>
            </div>
          </div>

          {['BORROWED', 'OVERDUE'].includes(item.status) && (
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
      key: 'loans',
      label: (
        <Space>
          <BookOutlined />
          <span>Sách mượn ({activeLoans.length} đang giữ / {loans.length} tổng)</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {loans.length === 0 ? (
            <Empty description="Bạn chưa có giao dịch mượn sách nào" />
          ) : (
            loans.map(renderLoanCard)
          )}
        </div>
      ),
    },
    {
      key: 'reservations',
      label: (
        <Space>
          <ClockCircleOutlined />
          <span>Đặt giữ & Hàng chờ ({activeResCount})</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {reservations.length === 0 ? (
            <Empty description="Bạn chưa có phiếu đặt giữ sách nào" />
          ) : (
            reservations.map((res) => {
              const meta = RES_STATUS_META[res.status] || { label: res.status, color: 'default' };
              const isActive = ['HOLDING', 'WAITLISTED'].includes(res.status);
              return (
                <Card key={res._id} size="small" className="border-slate-200 rounded-xl">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <Space wrap>
                        <Tag color={meta.color}>{meta.label}</Tag>
                        {res.assignedCopyId?.copyCode && (
                          <Tag color="geekblue" className="font-mono">
                            {res.assignedCopyId.copyCode}
                          </Tag>
                        )}
                        {res.status === 'WAITLISTED' && (
                          <Tag color="orange">Hàng chờ #{res.queuePosition}</Tag>
                        )}
                      </Space>
                      <div>
                        <Link
                          to={`/books/${res.bookTitleId?._id || res.bookTitleId}`}
                          className="font-semibold text-slate-900 hover:text-indigo-600"
                        >
                          {res.bookTitleId?.title || 'Đầu sách'}
                        </Link>
                      </div>
                      <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                        {res.shelfLocationLabel && <span>Kệ: {res.shelfLocationLabel}</span>}
                        {res.status === 'HOLDING' && res.expiresAt && (
                          <span className="text-emerald-700 font-semibold">
                            Còn lại: {formatCountdown(res.expiresAt, nowMs)} (đến{' '}
                            {dayjs(res.expiresAt).format('DD/MM HH:mm')})
                          </span>
                        )}
                        <span>Đặt lúc: {dayjs(res.createdAt).format('DD/MM/YYYY HH:mm')}</span>
                      </div>
                    </div>

                    {isActive && (
                      <Popconfirm
                        title="Xác nhận hủy phiếu đặt giữ sách này?"
                        onConfirm={() => handleCancelReservation(res._id)}
                        okText="Hủy phiếu"
                        cancelText="Đóng"
                      >
                        <Button danger size="small" loading={actionId === res._id}>
                          Hủy đặt giữ
                        </Button>
                      </Popconfirm>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </div>
      ),
    },
    {
      key: 'fines',
      label: (
        <Space>
          <WalletOutlined />
          <span>Phí phạt & Thanh toán ({unpaidCount} chưa đóng)</span>
        </Space>
      ),
      children: (
        <div className="space-y-4">
          <Alert
            type={finesData.unpaidFineTotal > 0 ? 'warning' : 'success'}
            showIcon
            message={`Tổng dư nợ phạt chưa thanh toán: ${(finesData.unpaidFineTotal || 0).toLocaleString('vi-VN')} VNĐ`}
            description={
              finesData.unpaidFineTotal > 0
                ? 'Bạn có thể thanh toán trực tuyến bằng mã VietQR mô phỏng ngay bên dưới hoặc đóng tiền mặt tại quầy thủ thư.'
                : 'Tài khoản của bạn hiện không có khoản nợ phạt nào.'
            }
          />

          {(finesData.items || []).length === 0 ? (
            <Empty description="Không có lịch sử phí phạt" />
          ) : (
            <div className="space-y-3">
              {finesData.items.map((fine) => (
                <Card key={fine._id} size="small" className="border-slate-200 rounded-xl">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <Space wrap>
                        <Tag color={fine.status === 'UNPAID' ? 'red' : 'green'}>
                          {fine.status === 'UNPAID' ? 'Chưa thanh toán' : 'Đã thanh toán'}
                        </Tag>
                        <Tag color="volcano">
                          {FINE_REASON_LABEL[fine.reason] || fine.reason}
                        </Tag>
                        {fine.loanItemId?.bookCopyId?.copyCode && (
                          <Tag className="font-mono">{fine.loanItemId.bookCopyId.copyCode}</Tag>
                        )}
                      </Space>
                      <div className="font-semibold text-slate-900">
                        {fine.loanItemId?.bookTitleId?.title || 'Khoản phạt thư viện'} —{' '}
                        <span className="text-red-600">
                          {(fine.amount || 0).toLocaleString('vi-VN')}đ
                        </span>
                      </div>
                      <Text type="secondary" className="text-xs block">
                        {fine.notes}
                        {fine.paidAt
                          ? ` • Đã thanh toán (${fine.paymentMethod}) lúc ${dayjs(fine.paidAt).format('DD/MM/YYYY HH:mm')}`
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
        <div>
          <Title level={3} className="m-0!">
            Mượn sách, Đặt giữ & Công nợ Cá nhân
          </Title>
          <Text type="secondary">
            Theo dõi hạn trả, gia hạn Online, đếm ngược thời gian giữ sách và thanh toán phí phạt VietQR
          </Text>
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={loadAll}>
          Làm mới
        </Button>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <Tabs items={tabItems} />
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
                <Text strong className="text-red-600">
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
