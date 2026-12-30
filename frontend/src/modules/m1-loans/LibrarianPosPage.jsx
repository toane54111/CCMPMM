import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Divider,
  Input,
  List,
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
  CloseCircleOutlined,
  DeleteOutlined,
  DollarOutlined,
  HistoryOutlined,
  QrcodeOutlined,
  RollbackOutlined,
  ScanOutlined,
  SearchOutlined,
  UserOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookInlineTitle from '../../shared/components/BookInlineTitle';
import QrScannerModal from '../../shared/components/QrScannerModal';

const { Title, Text } = Typography;

function CardCountdown({expiresAt}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  return <Tag color={seconds <= 10 ? 'orange' : 'green'}>QR còn {seconds} giây</Tag>;
}

const COPY_STATUS_LABELS = {
  AVAILABLE: 'Sẵn sàng',
  RESERVED: 'Đang xử lý',
  BORROWED: 'Đang mượn',
  MAINTENANCE: 'Bảo trì / Hư hỏng',
  LOST: 'Đã báo mất',
  DAMAGED: 'Hư hỏng',
};

const BORROW_TYPE_LABELS = {
  CIRCULATING: 'Mượn về',
  REFERENCE_ONLY: 'Đọc tại chỗ',
};

const PAYMENT_METHOD_LABELS = {
  CASH: 'tiền mặt',
  VIETQR_MOCK: 'VietQR',
  WAIVED: 'miễn giảm',
};

const FINE_REASON_META = {
  OVERDUE: { label: 'Trễ hạn', color: 'orange' },
  DAMAGED: { label: 'Hư hỏng', color: 'gold' },
  LOST: { label: 'Mất sách', color: 'red' },
};

const LOAN_STATUS_META = {
  BORROWED: { label: 'Đang mượn', color: 'blue' },
  OVERDUE: { label: 'Quá hạn', color: 'orange' },
  RETURNED: { label: 'Đã trả', color: 'green' },
  LOST: { label: 'Mất sách', color: 'red' },
};

const ROLE_LABELS = {
  READER: 'Bạn đọc',
  LIBRARIAN: 'Thủ thư',
  ADMIN: 'Quản trị viên',
};

export default function LibrarianPosPage() {
  const [activeTab, setActiveTab] = useState('checkout');

  // Checkout state
  const [studentScannerOpen, setStudentScannerOpen] = useState(false);
  const [copyScannerOpen, setCopyScannerOpen] = useState(false);
  const [studentQrToken, setStudentQrToken] = useState('');
  const [studentPreview, setStudentPreview] = useState(null);
  const previewRequest = useRef(0);
  const activeCard = useRef(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [manualCopyCode, setManualCopyCode] = useState('');
  const [basketCopies, setBasketCopies] = useState([]);
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [lastReceipt, setLastReceipt] = useState(null);

  // Return state
  const lookupId = useRef(0);
  const [returnScannerOpen, setReturnScannerOpen] = useState(false);
  const [returnCopyCode, setReturnCopyCode] = useState('');
  const [returnPreview, setReturnPreview] = useState(null);
  const [returnCondition, setReturnCondition] = useState('GOOD');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnLoading, setReturnLoading] = useState(false);
  const [lastReturnResult, setLastReturnResult] = useState(null);

  // Fines & All Loans state
  const listRequest = useRef(0);
  const [loanPage, setLoanPage] = useState(1);
  const [loanTotal, setLoanTotal] = useState(0);
  const [allLoans, setAllLoans] = useState([]);
  const [allFines, setAllFines] = useState([]);
  const [loanSearch, setLoanSearch] = useState('');
  const [loanStatusFilter, setLoanStatusFilter] = useState('ALL');
  const [fineSearch, setFineSearch] = useState('');
  const [fineReasonFilter, setFineReasonFilter] = useState('ALL');
  const [fineStatusFilter, setFineStatusFilter] = useState('ALL');
  const [fineLoadingId, setFineLoadingId] = useState('');

  const loadPosLists = useCallback(async () => {
    const id = ++listRequest.current;
    try {
      const [loansRes, finesRes] = await Promise.all([
        axiosClient.get('/loans/all', { params: { page: loanPage, limit: 8, status: loanStatusFilter, search: loanSearch || undefined } }),
        axiosClient.get('/fines/all'),
      ]);

      if (id !== listRequest.current) return;
      setLoanTotal(loansRes?.data?.pagination?.total || 0);
      const loansList = loansRes?.data?.items || [];
      setAllLoans(loansList);
      setAllFines(Array.isArray(finesRes?.data) ? finesRes.data : []);
    } catch (err) {
      message.error(err.message || 'Không thể tải dữ liệu quầy mượn trả');
    }
  }, [loanSearch, loanStatusFilter, loanPage]);

  useEffect(() => {
    loadPosLists();
  }, [loadPosLists]);

  const clearBasket = () => {
    setBasketCopies([]);
    setManualCopyCode('');
    setCheckoutNotes('');
  };

  const handleStudentQrScanned = async (token, refresh = false) => {
    if (refresh && activeCard.current?.token !== token) return;
    const requestId = ++previewRequest.current;
    setPreviewLoading(true);
    if (!refresh) {
      // Invalidate the old token synchronously, even if a previous payment is still refreshing.
      if (activeCard.current) activeCard.current = { readerId: activeCard.current.readerId };
      setLastReceipt(null);
    }
    try {
      const res = await axiosClient.post('/loans/preview-student-qr', { studentQrToken: token });
      if (requestId !== previewRequest.current) return;
      const readerId = res?.data?.user?._id;
      if (!readerId) throw new Error('Không xác định được bạn đọc.');
      if (activeCard.current?.readerId !== readerId) {
        clearBasket();
        if (activeCard.current) message.info('Đã đổi bạn đọc. Vui lòng quét lại sách.');
      }
      activeCard.current = { readerId, token };
      setStudentQrToken(token);
      setStudentPreview(res.data);
      if (!refresh) message.success(`Đã quét thẻ: ${res.data.user.fullName}`);
    } catch (err) {
      if (requestId !== previewRequest.current) return;
      activeCard.current = null;
      clearBasket();
      setStudentPreview(null);
      setStudentQrToken('');
      message.error(err.message || 'Mã QR bạn đọc không hợp lệ hoặc đã hết hạn');
    } finally {
      if (requestId === previewRequest.current) setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (!studentPreview?.expiresAt || !studentQrToken) return;
    const timer = setTimeout(() => {
      if (activeCard.current?.token !== studentQrToken) return;
      activeCard.current = { readerId: activeCard.current.readerId };
      setStudentQrToken('');
      setStudentPreview(null);
      message.warning('QR hết hạn. Quét lại thẻ để tiếp tục.');
    }, Math.max(0, Date.parse(studentPreview.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [studentPreview, studentQrToken]);

  const eligibility = studentPreview?.eligibility;
  const basketLocked = previewLoading || checkoutLoading || !studentQrToken;
  const overQuota = basketCopies.length > (eligibility?.remainingQuota ?? 0);
  const canCheckout = !basketLocked && eligibility?.eligible && !overQuota && basketCopies.length > 0;

  const handleAddCopyToBasket = async (rawCode) => {
    if (basketLocked) return;
    const requestId = previewRequest.current;
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return;
    if (basketCopies.some((c) => c.copyCode === code)) {
      message.warning(`Cuốn ${code} đã nằm trong giỏ mượn`);
      return;
    }

    try {
      const res = await axiosClient.get(`/copies/by-code/${encodeURIComponent(code)}`);
      const copy = res?.data?.copy;
      if (!copy || requestId !== previewRequest.current) return;
      setBasketCopies((prev) => prev.some(c => c.copyCode === code) ? prev : [...prev, copy]);
      setManualCopyCode('');
      message.success(`Đã thêm bản sao ${copy.copyCode}`);
    } catch (err) {
      message.error(err.message || `Không tìm thấy mã bản sao ${code}`);
    }
  };

  const handleCheckout = async () => {
    if (!canCheckout || activeCard.current?.token !== studentQrToken ||
        activeCard.current.readerId !== studentPreview.user._id) return;
    ++previewRequest.current;
    setCheckoutLoading(true);
    try {
      const res = await axiosClient.post('/loans/checkout', {
        studentQrToken,
        copyCodes: basketCopies.map((c) => c.copyCode),
        notes: checkoutNotes,
      });
      setLastReceipt(res?.data || null);
      clearBasket();
      message.success('Lập phiếu mượn thành công!');
      await handleStudentQrScanned(studentQrToken, true);
      await loadPosLists();
    } catch (err) {
      message.error(err.message || 'Không thể lập phiếu mượn');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const resetReturn = (code) => {
    lookupId.current += 1;
    setReturnCopyCode(code);
    setReturnPreview(null);
    setLastReturnResult(null);
    setReturnCondition('GOOD');
    setReturnNotes('');
  };

  const handleLookupReturnCopy = async (rawCode) => {
    const code = String(rawCode || '').trim().toUpperCase();
    if (returnLoading) return;
    resetReturn(code);
    if (!code) return;
    const id = lookupId.current;
    try {
      const res = await axiosClient.get(`/copies/by-code/${encodeURIComponent(code)}`);
      if (lookupId.current === id) setReturnPreview(res?.data || null);
    } catch (err) {
      if (lookupId.current !== id) return;
      setReturnPreview(null);
      message.error(err.message || 'Không tìm thấy bản sao sách');
    }
  };

  const handleConfirmReturn = async () => {
    if (returnLoading || !returnPreview?.activeLoan?._id || returnPreview.returnDisabledReason ||
        returnCopyCode.trim().toUpperCase() !== returnPreview.copy?.copyCode) return;
    setReturnLoading(true);
    try {
      const res = await axiosClient.post('/loans/return-copy', {
        copyCode: returnPreview.copy.copyCode,
        loanItemId: returnPreview.activeLoan._id,
        expectedConditionFine: estimatedConditionFine,
        conditionIn: returnCondition,
        notes: returnNotes,
      });
      resetReturn('');
      setLastReturnResult(res?.data || null);
      message.success('Trả sách thành công!');
      if (studentQrToken) await handleStudentQrScanned(studentQrToken, true);
      await loadPosLists();
    } catch (err) {
      if (err.errorCode === 'LOAN_TIME_CONFLICT') {
        setReturnPreview(previous => previous && { ...previous, returnDisabledReason: err.message });
      } else if (err.statusCode === 409 || err.errorCode === 'ACTIVE_LOAN_NOT_FOUND') {
        resetReturn(returnCopyCode);
      }
      message.error(err.message || 'Không thể xử lý trả sách');
    } finally {
      setReturnLoading(false);
    }
  };

  const handleCashPay = async (fineId) => {
    setFineLoadingId(fineId);
    try {
      await axiosClient.post(`/fines/${fineId}/pay-cash`, {
        notes: 'Đã thu tiền tại quầy thư viện',
      });
      message.success('Đã xác nhận thu tiền');
      await loadPosLists();
      if (studentQrToken && !previewLoading && !checkoutLoading) {
        await handleStudentQrScanned(studentQrToken, true);
      }
    } catch (err) {
      message.error(err.message || 'Lỗi xác nhận thu tiền');
    } finally {
      setFineLoadingId('');
    }
  };

  const handleRevertUnpaid = async ({ _id: fineId, paymentRevision = 0 }) => {
    setFineLoadingId(fineId);
    try {
      await axiosClient.post(`/fines/${fineId}/revert-unpaid`, {
        expectedRevision: paymentRevision,
        notes: 'Hoàn tác về chưa thu tiền tại quầy',
      });
      message.success('Đã chuyển về chưa thu tiền');
      await loadPosLists();
      if (studentQrToken && !previewLoading && !checkoutLoading) {
        await handleStudentQrScanned(studentQrToken, true);
      }
    } catch (err) {
      if (err.statusCode === 409) await loadPosLists();
      message.error(err.message || 'Không thể chuyển về chưa thu tiền');
    } finally {
      setFineLoadingId('');
    }
  };

  const handleJumpToStudentFines = (codeOrEmail) => {
    setFineSearch(codeOrEmail || '');
    setFineReasonFilter('ALL');
    setFineStatusFilter('UNPAID');
    setActiveTab('fines');
  };

  const handleQuickJumpReturn = (copyCode) => {
    if (!copyCode) return;
    setActiveTab('return');
    handleLookupReturnCopy(copyCode);
  };

  const unpaidFinesCount = allFines.filter((f) => f.status === 'UNPAID').length;
  const previewPrice = Number(returnPreview?.copy?.price) || 0;
  const lostRate = returnPreview?.lostFinePercent ?? 100;
  const damageRate = returnPreview?.damagedFinePercent ?? 50;
  const conditionRate = returnCondition === 'LOST' ? lostRate : returnCondition === 'DAMAGED' ? damageRate : 0;
  const estimatedConditionFine = Math.round((previewPrice * conditionRate) / 100);
  const isReturnLoanPastDue = Boolean(
    returnPreview?.activeLoan?.dueDate &&
      new Date(returnPreview.activeLoan.dueDate).getTime() < Date.now()
  );

  const guardChecks = studentPreview
    ? [
        {
          label: 'Tài khoản đang hoạt động',
          ok: studentPreview.user?.status === 'ACTIVE',
        },
        {
          label: 'Thẻ bạn đọc còn hiệu lực',
          ok: !eligibility?.reasons?.some(reason => reason.code === 'CARD_EXPIRED'),
        },
        {
          label: `Không có sách quá hạn (${studentPreview.eligibility?.overdueCount || 0} cuốn)`,
          ok: (studentPreview.eligibility?.overdueCount || 0) === 0,
        },
        {
          label: `Dư nợ phạt ${(studentPreview.user?.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ ≤ ${(studentPreview.eligibility?.maxUnpaidFineAllowed ?? 50000).toLocaleString('vi-VN')}đ`,
          ok:
            (studentPreview.user?.unpaidFineTotal || 0) <=
            (studentPreview.eligibility?.maxUnpaidFineAllowed ?? 50000),
        },
        {
          label: `Hạn mức mượn: ${studentPreview.eligibility?.activeLoanCount || 0}/${studentPreview.eligibility?.maxBorrowBooks || 5} cuốn`,
          ok: (studentPreview.eligibility?.remainingQuota || 0) > 0,
        },
      ]
    : [];

  const sortedFilteredFines = [...allFines]
    .filter((r) => {
      if (fineReasonFilter !== 'ALL' && r.reason !== fineReasonFilter) return false;
      if (fineStatusFilter !== 'ALL' && r.status !== fineStatusFilter) return false;
      const q = fineSearch.trim().toLowerCase();
      if (!q) return true;
      const hay = [
        r.userId?.fullName,
        r.userId?.studentCode,
        r.userId?.email,
        r.loanItemId?.bookTitleId?.title,
        r.loanItemId?.bookCopyId?.copyCode,
        FINE_REASON_META[r.reason]?.label,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      if (a.status === 'UNPAID' && b.status !== 'UNPAID') return -1;
      if (a.status !== 'UNPAID' && b.status === 'UNPAID') return 1;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });

  const tabItems = [
    {
      key: 'checkout',
      label: (
        <Space>
          <QrcodeOutlined />
          <span>Cho mượn</span>
        </Space>
      ),
      children: (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 space-y-4">
            <Card
              size="small"
              title="Bước 1: Quét thẻ bạn đọc (QR 60s)"
              extra={
                <Button
                  type="primary"
                  icon={<ScanOutlined />}
                  loading={previewLoading}
                  disabled={checkoutLoading}
                  onClick={() => setStudentScannerOpen(true)}
                >
                  Quét QR Bạn đọc
                </Button>
              }
            >
              {!studentPreview ? (
                <Alert
                  type="info"
                  showIcon
                  message="Chưa quét thẻ bạn đọc"
                  description="Nhấn “Quét QR Bạn đọc” để xác thực bạn đọc trước khi lập phiếu mượn."
                />
              ) : (
                <div className="space-y-3">
                  <Descriptions bordered size="small" column={2}>
                    <Descriptions.Item label="Họ tên">
                      <Text strong>{studentPreview.user.fullName}</Text>
                    </Descriptions.Item>
                    <Descriptions.Item label="Mã SV/CB">
                      <Tag color="geekblue">{studentPreview.user.studentCode}</Tag>
                      <CardCountdown expiresAt={studentPreview.expiresAt} />
                    </Descriptions.Item>
                    <Descriptions.Item label="Vai trò">
                      <Tag color="purple">
                        {ROLE_LABELS[studentPreview.user.role] || 'Thành viên'}
                      </Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="Nợ phạt">
                      <Space size={6} wrap>
                        <Text
                          strong
                          className={
                            studentPreview.user.unpaidFineTotal > 0
                              ? 'text-red-600'
                              : 'text-emerald-600'
                          }
                        >
                          {(studentPreview.user.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ
                        </Text>
                        {studentPreview.user.unpaidFineTotal > 0 && (
                          <Button
                            size="small"
                            type="primary"
                            danger={
                              studentPreview.user.unpaidFineTotal >
                              (studentPreview.eligibility?.maxUnpaidFineAllowed ?? 50000)
                            }
                            ghost={
                              studentPreview.user.unpaidFineTotal <=
                              (studentPreview.eligibility?.maxUnpaidFineAllowed ?? 50000)
                            }
                            onClick={() =>
                              handleJumpToStudentFines(
                                studentPreview.user.studentCode || studentPreview.user.email
                              )
                            }
                          >
                            Thu phạt ngay
                          </Button>
                        )}
                      </Space>
                    </Descriptions.Item>
                  </Descriptions>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Text strong className="text-xs uppercase text-slate-500">
                        Điều kiện mượn:
                      </Text>
                      {(studentPreview.eligibility?.overdueCount || 0) > 0 && (
                        <Button
                          size="small"
                          type="link"
                          className="p-0! h-auto! text-xs"
                          onClick={() => {
                            setLoanPage(1);
                            setLoanSearch(studentPreview.user.studentCode || '');
                            setLoanStatusFilter('OVERDUE');
                            setActiveTab('loans');
                          }}
                        >
                          Xem sách quá hạn →
                        </Button>
                      )}
                    </div>
                    {!eligibility?.eligible && (
                      <Alert type="error" showIcon message="Chưa đủ điều kiện mượn"
                        description={eligibility?.reasons?.map(r => r.message).join(' ')} />
                    )}
                    {guardChecks.map((g) => (
                      <div key={g.label} className="flex items-center gap-2 text-xs">
                        {g.ok ? (
                          <CheckCircleOutlined className="text-emerald-600" />
                        ) : (
                          <CloseCircleOutlined className="text-red-600" />
                        )}
                        <span className={g.ok ? 'text-slate-700' : 'text-red-600 font-semibold'}>
                          {g.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>

          <div className="lg:col-span-6 space-y-4">
            <Card
              size="small"
              title={`Bước 2: Chọn sách cho mượn (${basketCopies.length} cuốn)`}
              extra={
                <Button disabled={basketLocked} icon={<QrcodeOutlined />} onClick={() => setCopyScannerOpen(true)}>
                  Quét QR Sách
                </Button>
              }
            >
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    placeholder="Nhập / quét mã bản sao (VD: BC-2026-0001)"
                    value={manualCopyCode}
                    disabled={basketLocked}
                    onChange={(e) => setManualCopyCode(e.target.value)}
                    onPressEnter={() => handleAddCopyToBasket(manualCopyCode)}
                  />
                  <Button type="primary" disabled={basketLocked} onClick={() => handleAddCopyToBasket(manualCopyCode)}>
                    Thêm
                  </Button>
                </div>

                <List
                  size="small"
                  bordered
                  dataSource={basketCopies}
                  locale={{ emptyText: 'Chưa có bản sao nào trong giỏ mượn' }}
                  renderItem={(copy) => (
                    <List.Item
                      actions={[
                        <Button
                          key="del"
                          disabled={basketLocked}
                          type="text"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() =>
                            setBasketCopies((prev) =>
                              prev.filter((item) => item.copyCode !== copy.copyCode)
                            )
                          }
                        />,
                      ]}
                    >
                      <List.Item.Meta
                        title={
                          <Space wrap>
                            <Tag color="geekblue" className="font-mono">
                              {copy.copyCode}
                            </Tag>
                            <BookInlineTitle
                              title={copy.bookTitleId?.title}
                              authors={copy.bookTitleId?.authors}
                              category={copy.bookTitleId?.category}
                              coverUrl={copy.bookTitleId?.coverUrl}
                            />
                          </Space>
                        }
                        description={
                          <Space size={6}>
                            <Tag color={copy.borrowType === 'CIRCULATING' ? 'cyan' : 'purple'}>
                              {BORROW_TYPE_LABELS[copy.borrowType] || 'Khác'}
                            </Tag>
                            <Tag color={copy.status === 'AVAILABLE' ? 'green' : 'orange'}>
                              {COPY_STATUS_LABELS[copy.status] || 'Khác'}
                            </Tag>
                          </Space>
                        }
                      />
                    </List.Item>
                  )}
                />

                <Input
                  placeholder="Ghi chú phiếu mượn (tùy chọn)"
                  value={checkoutNotes}
                  disabled={basketLocked}
                  onChange={(e) => setCheckoutNotes(e.target.value)}
                />

                {overQuota && <Alert type="warning" message="Giỏ sách vượt hạn mức còn lại của bạn đọc." />}
                <Button
                  type="primary"
                  size="large"
                  block
                  loading={checkoutLoading}
                  disabled={!canCheckout}
                  onClick={handleCheckout}
                >
                  Xác nhận Lập Phiếu Mượn ({basketCopies.length} cuốn)
                </Button>

                {lastReceipt && (
                  <Alert
                    type="success"
                    showIcon
                    message={`Đã lập phiếu ${lastReceipt.ticket?.ticketCode}`}
                    description={`Hạn trả: ${dayjs(lastReceipt.items?.[0]?.dueDate).format('DD/MM/YYYY HH:mm')}`}
                  />
                )}
              </div>
            </Card>
          </div>
        </div>
      ),
    },
    {
      key: 'return',
      label: (
        <Space>
          <RollbackOutlined />
          <span>Nhận trả</span>
        </Space>
      ),
      children: (
        <div className="max-w-3xl space-y-4">
          <div className="flex gap-2">
            <Input
              size="large"
              placeholder="Nhập hoặc quét mã sách cần trả (VD: BC-2026-0001)"
              value={returnCopyCode}
              disabled={returnLoading}
              onChange={(e) => resetReturn(e.target.value)}
              onPressEnter={() => handleLookupReturnCopy(returnCopyCode)}
            />
            <Button size="large" disabled={returnLoading} onClick={() => handleLookupReturnCopy(returnCopyCode)}>
              Kiểm tra
            </Button>
            <Button
              size="large"
              type="primary"
              ghost
              icon={<QrcodeOutlined />}
              disabled={returnLoading}
              onClick={() => setReturnScannerOpen(true)}
            >
              Quét QR Sách
            </Button>
          </div>

          {returnPreview && (
            <Card size="small" className="border-slate-200 rounded-xl">
              <Descriptions bordered size="small" column={2} className="mb-4">
                <Descriptions.Item label="Đầu sách" span={2}>
                  <BookInlineTitle
                    title={returnPreview.copy?.bookTitleId?.title}
                    authors={returnPreview.copy?.bookTitleId?.authors}
                    category={returnPreview.copy?.bookTitleId?.category}
                    coverUrl={returnPreview.copy?.bookTitleId?.coverUrl}
                  />
                </Descriptions.Item>
                <Descriptions.Item label="Mã bản sao">
                  <Tag color="geekblue" className="font-mono">{returnPreview.copy?.copyCode}</Tag>
                </Descriptions.Item>
                <Descriptions.Item label="Giá bìa">
                  {(returnPreview.copy?.price || 0).toLocaleString('vi-VN')}đ
                </Descriptions.Item>
                <Descriptions.Item label="Người đang mượn">
                  {returnPreview.activeLoan ? (
                    <Space>
                      <UserOutlined />
                      <span>
                        {returnPreview.activeLoan.borrowerId?.fullName} (
                        {returnPreview.activeLoan.borrowerId?.studentCode})
                      </span>
                    </Space>
                  ) : (
                    <Tag color="default">Không có phiếu mượn mở</Tag>
                  )}
                </Descriptions.Item>
                <Descriptions.Item label="Hạn trả">
                  {returnPreview.activeLoan ? (
                    <Space size={6}>
                      <span>{dayjs(returnPreview.activeLoan.dueDate).format('DD/MM/YYYY HH:mm')}</span>
                      {isReturnLoanPastDue && <Tag color="orange">Quá hạn</Tag>}
                    </Space>
                  ) : (
                    'Chưa có'
                  )}
                </Descriptions.Item>
              </Descriptions>

              {returnPreview.activeLoan && (
                <div className="space-y-3">
                  {returnPreview.returnDisabledReason && (
                    <Alert type="warning" showIcon message={returnPreview.returnDisabledReason}
                      description="Sau khi giờ máy chủ được điều chỉnh, bấm Kiểm tra để tra lại phiếu." />
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Text className="text-xs block mb-1">Tình trạng sách khi nhận:</Text>
                      <Select
                        className="w-full"
                        value={returnCondition}
                        onChange={setReturnCondition}
                        options={[
                          { value: 'GOOD', label: 'Tốt — Trả về kệ' },
                          { value: 'NEW', label: 'Mới — Trả về kệ' },
                          { value: 'WORN', label: 'Cũ nhẹ — Trả về kệ' },
                          { value: 'DAMAGED', label: `Hư hỏng — Phạt ${damageRate}% giá bìa` },
                          { value: 'LOST', label: `Mất sách — Phạt ${lostRate}% giá bìa` },
                        ]}
                      />
                    </div>
                    <div>
                      <Text className="text-xs block mb-1">Ghi chú:</Text>
                      <Input
                        placeholder="Ghi chú tình trạng sách (tùy chọn)..."
                        value={returnNotes}
                        onChange={(e) => setReturnNotes(e.target.value)}
                      />
                    </div>
                  </div>

                  {(estimatedConditionFine > 0 || isReturnLoanPastDue) && (
                    <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {estimatedConditionFine > 0
                          ? `Dự kiến phạt ${returnCondition === 'LOST' ? 'mất sách' : 'hư hỏng'} (${conditionRate}%): ${estimatedConditionFine.toLocaleString('vi-VN')}đ`
                          : 'Không phạt hư hỏng/mất'}
                        {isReturnLoanPastDue ? ' • Cộng thêm phí trễ hạn theo ngày mở cửa' : ''}
                      </span>
                    </div>
                  )}

                  <Button
                    type="primary"
                    size="large"
                    block
                    loading={returnLoading}
                    disabled={Boolean(returnPreview.returnDisabledReason)}
                    onClick={handleConfirmReturn}
                  >
                    Xác nhận nhận trả
                  </Button>
                </div>
              )}
            </Card>
          )}

          {lastReturnResult && (
            <Alert
              type={lastReturnResult.totalFineAdded > 0 ? 'warning' : 'success'}
              showIcon
              message={`Đã nhận trả cuốn ${lastReturnResult.copy?.copyCode}`}
              description={
                <div className="space-y-1.5 text-xs">
                  <div>
                    Trạng thái mới:{' '}
                    <Tag>
                      {COPY_STATUS_LABELS[lastReturnResult.copy?.status] ||
                        lastReturnResult.copy?.status ||
                        'Đã cập nhật'}
                    </Tag>
                  </div>
                  {lastReturnResult.overdueDays > 0 && (
                    <div>Trễ hạn: {lastReturnResult.overdueDays} ngày mở cửa</div>
                  )}
                  {lastReturnResult.totalFineAdded > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-red-600 font-semibold">
                        Phát sinh phí phạt: {lastReturnResult.totalFineAdded.toLocaleString('vi-VN')}đ
                      </span>
                      <Button
                        size="small"
                        type="primary"
                        onClick={() =>
                          handleJumpToStudentFines(lastReturnResult.copy?.copyCode || '')
                        }
                      >
                        Sang Thu phạt →
                      </Button>
                    </div>
                  )}
                </div>
              }
            />
          )}
        </div>
      ),
    },
    {
      key: 'fines',
      label: (
        <Space>
          <DollarOutlined />
          <span>Thu phạt{unpaidFinesCount > 0 ? ` (${unpaidFinesCount})` : ''}</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Text type="secondary" className="text-xs">
              Các khoản chưa đóng được đưa lên đầu để thu tiền nhanh tại quầy
            </Text>
            <Space wrap>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Tìm SV, sách, mã sách..."
                className="w-56"
                value={fineSearch}
                onChange={(e) => setFineSearch(e.target.value)}
              />
              <Select
                className="w-36"
                value={fineReasonFilter}
                onChange={setFineReasonFilter}
                options={[
                  { value: 'ALL', label: 'Tất cả vi phạm' },
                  { value: 'OVERDUE', label: 'Trễ hạn' },
                  { value: 'DAMAGED', label: 'Hư hỏng' },
                  { value: 'LOST', label: 'Mất sách' },
                ]}
              />
              <Select
                className="w-36"
                value={fineStatusFilter}
                onChange={setFineStatusFilter}
                options={[
                  { value: 'ALL', label: 'Tất cả trạng thái' },
                  { value: 'UNPAID', label: 'Chưa đóng' },
                  { value: 'PAID', label: 'Đã đóng' },
                ]}
              />
            </Space>
          </div>
          <Table
            rowKey="_id"
            size="small"
            dataSource={sortedFilteredFines}
            pagination={{ pageSize: 8, hideOnSinglePage: true }}
            scroll={{ x: 760 }}
            columns={[
              {
                title: 'Bạn đọc',
                key: 'user',
                render: (_, r) => (
                  <span>
                    <Text strong>{r.userId?.fullName}</Text>{' '}
                    <Tag>{r.userId?.studentCode}</Tag>
                  </span>
                ),
              },
              {
                title: 'Sách / Mã bản sao',
                key: 'book',
                render: (_, r) => (
                  <div className="flex items-center gap-2 min-w-[200px]">
                    <BookInlineTitle
                      title={r.loanItemId?.bookTitleId?.title}
                      authors={r.loanItemId?.bookTitleId?.authors}
                      category={r.loanItemId?.bookTitleId?.category}
                      coverUrl={r.loanItemId?.bookTitleId?.coverUrl}
                    />
                    <Tag className="font-mono shrink-0">{r.loanItemId?.bookCopyId?.copyCode}</Tag>
                  </div>
                ),
              },
              {
                title: 'Vi phạm',
                dataIndex: 'reason',
                render: (v) => {
                  const meta = FINE_REASON_META[v] || { label: v, color: 'volcano' };
                  return <Tag color={meta.color}>{meta.label}</Tag>;
                },
              },
              {
                title: 'Số tiền',
                dataIndex: 'amount',
                render: (v) => (
                  <Text strong className="text-red-600">
                    {(v || 0).toLocaleString('vi-VN')}đ
                  </Text>
                ),
              },
              {
                title: 'Trạng thái',
                dataIndex: 'status',
                render: (s, r) => {
                  const isAccruing =
                    s === 'UNPAID' &&
                    ['BORROWED', 'OVERDUE'].includes(r.loanItemId?.status) &&
                    !r.loanItemId?.returnedAt;
                  if (s === 'UNPAID') {
                    return isAccruing ? (
                      <Tag color="volcano">Đang cộng dồn (chưa trả)</Tag>
                    ) : (
                      <Tag color="red">Chưa đóng</Tag>
                    );
                  }
                  return (
                    <Tag color="green">
                      Đã đóng ({PAYMENT_METHOD_LABELS[r.paymentMethod] || 'khác'})
                    </Tag>
                  );
                },
              },
              {
                title: 'Thao tác',
                key: 'action',
                render: (_, r) => {
                  const isAccruing =
                    r.status === 'UNPAID' &&
                    ['BORROWED', 'OVERDUE'].includes(r.loanItemId?.status) &&
                    !r.loanItemId?.returnedAt;
                  if (r.status === 'UNPAID') {
                    return isAccruing ? (
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        onClick={() => handleQuickJumpReturn(r.loanItemId?.bookCopyId?.copyCode)}
                      >
                        Nhận trả trước
                      </Button>
                    ) : (
                      <Button
                        type="primary"
                        size="small"
                        loading={fineLoadingId === r._id}
                        onClick={() => handleCashPay(r._id)}
                      >
                        Đã thu tiền
                      </Button>
                    );
                  }
                  return (
                    <Button
                      size="small"
                      loading={fineLoadingId === r._id}
                      onClick={() => handleRevertUnpaid(r)}
                    >
                      Chưa thu tiền
                    </Button>
                  );
                },
              },
            ]}
          />
        </div>
      ),
    },
    {
      key: 'loans',
      label: (
        <Space>
          <HistoryOutlined />
          <span>Lịch sử mượn</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Text type="secondary" className="text-xs">
              Tra cứu phiếu mượn hoặc bấm “Nhận trả” để chuyển nhanh cuốn đang mượn sang quầy trả
            </Text>
            <Space wrap>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Tìm SV, mã sách, tên sách..."
                className="w-56"
                value={loanSearch}
                onChange={(e) => { setLoanPage(1); setLoanSearch(e.target.value); }}
              />
              <Select
                className="w-36"
                value={loanStatusFilter}
                onChange={(value) => { setLoanPage(1); setLoanStatusFilter(value); }}
                options={[
                  { value: 'ALL', label: 'Tất cả trạng thái' },
                  { value: 'BORROWED', label: 'Đang mượn' },
                  { value: 'OVERDUE', label: 'Quá hạn' },
                  { value: 'RETURNED', label: 'Đã trả' },
                  { value: 'DAMAGED', label: 'Hư hỏng' },
                  { value: 'LOST', label: 'Mất sách' },
                ]}
              />
            </Space>
          </div>
          <Table
            rowKey="_id"
            size="small"
            dataSource={allLoans}
            pagination={{
              pageSize: 8, current: loanPage, total: loanTotal, hideOnSinglePage: true,
              showSizeChanger: false, onChange: setLoanPage,
            }}
            scroll={{ x: 860 }}
            columns={[
              {
                title: 'Phiếu / Bản sao',
                key: 'code',
                render: (_, r) => (
                  <Space size={4}>
                    <Tag>{r.ticketId?.ticketCode}</Tag>
                    <Tag color="geekblue" className="font-mono">
                      {r.bookCopyId?.copyCode}
                    </Tag>
                  </Space>
                ),
              },
              {
                title: 'Người mượn',
                key: 'borrower',
                render: (_, r) => `${r.borrowerId?.fullName} (${r.borrowerId?.studentCode})`,
              },
              {
                title: 'Đầu sách',
                dataIndex: ['bookTitleId', 'title'],
              },
              {
                title: 'Hạn trả',
                dataIndex: 'dueDate',
                render: (d) => dayjs(d).format('DD/MM/YYYY'),
              },
              {
                title: 'Trạng thái',
                dataIndex: 'status',
                render: (s, r) => {
                  const meta = LOAN_STATUS_META[s] || { label: 'Khác', color: 'default' };
                  return (
                    <Space size={4} wrap>
                      <Tag color={meta.color} className="m-0!">
                        {meta.label}
                      </Tag>
                      {r.conditionIn === 'DAMAGED' && (
                        <Tag color="gold" className="m-0!">
                          Hư hỏng
                        </Tag>
                      )}
                    </Space>
                  );
                },
              },
              {
                title: 'Thao tác',
                key: 'action',
                width: 105,
                render: (_, r) =>
                  ['BORROWED', 'OVERDUE'].includes(r.status) ? (
                    <Button
                      size="small"
                      type="primary"
                      ghost
                      onClick={() => handleQuickJumpReturn(r.bookCopyId?.copyCode)}
                    >
                      Nhận trả
                    </Button>
                  ) : (
                    <Text type="secondary" className="text-xs">
                      Đã hoàn tất
                    </Text>
                  ),
              },
            ]}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div>
        <Title level={3} className="m-0!">
          Quầy Mượn / Trả Sách
        </Title>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />
      </Card>

      <QrScannerModal
        open={studentScannerOpen}
        onClose={() => setStudentScannerOpen(false)}
        onScanSuccess={(token) => handleStudentQrScanned(token)}
        title="Quét Thẻ QR Động Bạn đọc (60s)"
        mode="student"
      />

      <QrScannerModal
        open={copyScannerOpen}
        onClose={() => setCopyScannerOpen(false)}
        onScanSuccess={(code) => handleAddCopyToBasket(code)}
        title="Quét Mã QR Bản sao Sách (Cho mượn)"
        mode="book"
        bookScope="checkout"
        excludeCodes={basketCopies.map((c) => c.copyCode)}
      />

      <QrScannerModal
        open={returnScannerOpen}
        onClose={() => setReturnScannerOpen(false)}
        onScanSuccess={(code) => handleLookupReturnCopy(code)}
        title="Quét Mã QR Bản sao Sách (Trả sách)"
        mode="book"
        bookScope="return"
      />
    </div>
  );
}
