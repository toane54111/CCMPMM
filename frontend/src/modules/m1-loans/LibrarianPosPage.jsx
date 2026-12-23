import React, { useCallback, useEffect, useState } from 'react';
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

export default function LibrarianPosPage() {
  // Checkout state
  const [studentScannerOpen, setStudentScannerOpen] = useState(false);
  const [copyScannerOpen, setCopyScannerOpen] = useState(false);
  const [studentQrToken, setStudentQrToken] = useState('');
  const [studentPreview, setStudentPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [manualCopyCode, setManualCopyCode] = useState('');
  const [basketCopies, setBasketCopies] = useState([]);
  const [checkoutNotes, setCheckoutNotes] = useState('');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [lastReceipt, setLastReceipt] = useState(null);

  // Return state
  const [returnScannerOpen, setReturnScannerOpen] = useState(false);
  const [returnCopyCode, setReturnCopyCode] = useState('');
  const [returnPreview, setReturnPreview] = useState(null);
  const [returnCondition, setReturnCondition] = useState('GOOD');
  const [returnNotes, setReturnNotes] = useState('');
  const [returnLoading, setReturnLoading] = useState(false);
  const [lastReturnResult, setLastReturnResult] = useState(null);

  // Demo quick copy items
  const [demoAvailableCopies, setDemoAvailableCopies] = useState([]);
  const [demoBorrowedCopies, setDemoBorrowedCopies] = useState([]);

  // Fines & All Loans state
  const [allLoans, setAllLoans] = useState([]);
  const [allFines, setAllFines] = useState([]);
  const [loanSearch, setLoanSearch] = useState('');
  const [fineLoadingId, setFineLoadingId] = useState('');

  const loadPosLists = useCallback(async () => {
    try {
      const [loansRes, finesRes, booksRes] = await Promise.all([
        axiosClient.get('/loans/all', { params: { limit: 50, search: loanSearch || undefined } }),
        axiosClient.get('/fines/all'),
        axiosClient.get('/books', { params: { limit: 10, availableOnly: 'true' } }),
      ]);

      const loansList = loansRes?.data?.items || [];
      setAllLoans(loansList);
      setAllFines(Array.isArray(finesRes?.data) ? finesRes.data : []);

      // Build demo borrowed copies for quick 1-click return demo
      const activeLoans = loansList.filter((l) => ['BORROWED', 'OVERDUE'].includes(l.status));
      setDemoBorrowedCopies(
        activeLoans.slice(0, 8).map((l) => ({
          label: `${l.bookCopyId?.copyCode} (${l.borrowerId?.studentCode || ''})`,
          value: l.bookCopyId?.copyCode,
        }))
      );

      // Fetch a few available copy codes from top available books for 1-click checkout demo
      const topBooks = (booksRes?.data?.items || []).slice(0, 4);
      const copyDetails = await Promise.all(
        topBooks.map((b) => axiosClient.get(`/books/${b._id}`).catch(() => null))
      );
      const availDemo = [];
      for (const detail of copyDetails) {
        const copies = detail?.data?.copies || [];
        for (const c of copies) {
          if (c.status === 'AVAILABLE' && c.borrowType === 'CIRCULATING') {
            availDemo.push({
              label: `${c.copyCode} — ${(detail.data.book?.title || '').slice(0, 26)}`,
              value: c.copyCode,
            });
            break;
          }
        }
      }
      setDemoAvailableCopies(availDemo);
    } catch (err) {
      message.error(err.message || 'Không thể tải dữ liệu quầy POS');
    }
  }, [loanSearch]);

  useEffect(() => {
    loadPosLists();
  }, [loadPosLists]);

  const handleStudentQrScanned = async (token) => {
    setPreviewLoading(true);
    setLastReceipt(null);
    try {
      const res = await axiosClient.post('/loans/preview-student-qr', {
        studentQrToken: token,
      });
      setStudentQrToken(token);
      setStudentPreview(res?.data || null);
      message.success(`Đã quét thẻ: ${res?.data?.user?.fullName}`);
    } catch (err) {
      setStudentPreview(null);
      setStudentQrToken('');
      message.error(err.message || 'Mã QR sinh viên không hợp lệ hoặc đã hết hạn');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleAddCopyToBasket = async (rawCode) => {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return;
    if (basketCopies.some((c) => c.copyCode === code)) {
      message.warning(`Cuốn ${code} đã nằm trong giỏ mượn`);
      return;
    }

    try {
      const res = await axiosClient.get(`/copies/by-code/${encodeURIComponent(code)}`);
      const copy = res?.data?.copy;
      if (!copy) return;
      setBasketCopies((prev) => [...prev, copy]);
      setManualCopyCode('');
      message.success(`Đã thêm bản sao ${copy.copyCode}`);
    } catch (err) {
      message.error(err.message || `Không tìm thấy mã bản sao ${code}`);
    }
  };

  const handleCheckout = async () => {
    if (!studentQrToken || basketCopies.length === 0) return;
    setCheckoutLoading(true);
    try {
      const res = await axiosClient.post('/loans/checkout', {
        studentQrToken,
        copyCodes: basketCopies.map((c) => c.copyCode),
        notes: checkoutNotes,
      });
      setLastReceipt(res?.data || null);
      setBasketCopies([]);
      setCheckoutNotes('');
      message.success('Lập phiếu mượn thành công!');
      await handleStudentQrScanned(studentQrToken);
      await loadPosLists();
    } catch (err) {
      message.error(err.message || 'Không thể lập phiếu mượn');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const handleLookupReturnCopy = async (rawCode) => {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return;
    setReturnCopyCode(code);
    setLastReturnResult(null);
    try {
      const res = await axiosClient.get(`/copies/by-code/${encodeURIComponent(code)}`);
      setReturnPreview(res?.data || null);
      setReturnCondition('GOOD');
    } catch (err) {
      setReturnPreview(null);
      message.error(err.message || 'Không tìm thấy bản sao sách');
    }
  };

  const handleConfirmReturn = async () => {
    if (!returnCopyCode) return;
    setReturnLoading(true);
    try {
      const res = await axiosClient.post('/loans/return-copy', {
        copyCode: returnCopyCode,
        conditionIn: returnCondition,
        notes: returnNotes,
      });
      setLastReturnResult(res?.data || null);
      setReturnNotes('');
      message.success('Trả sách thành công!');
      await loadPosLists();
    } catch (err) {
      message.error(err.message || 'Không thể xử lý trả sách');
    } finally {
      setReturnLoading(false);
    }
  };

  const handleCashPay = async (fineId) => {
    setFineLoadingId(fineId);
    try {
      await axiosClient.post(`/fines/${fineId}/pay-cash`, {
        notes: 'Thu tiền mặt tại quầy POS thủ thư',
      });
      message.success('Đã xác nhận thu tiền mặt');
      await loadPosLists();
    } catch (err) {
      message.error(err.message || 'Lỗi thu phạt tiền mặt');
    } finally {
      setFineLoadingId('');
    }
  };

  const guardChecks = studentPreview
    ? [
        {
          label: 'Tài khoản đang hoạt động (ACTIVE)',
          ok: studentPreview.user?.status === 'ACTIVE',
        },
        {
          label: `Không có sách quá hạn (${studentPreview.eligibility?.overdueCount || 0} cuốn)`,
          ok: (studentPreview.eligibility?.overdueCount || 0) === 0,
        },
        {
          label: `Dư nợ phạt ${(studentPreview.user?.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ ≤ ${(studentPreview.eligibility?.maxUnpaidFineAllowed || 50000).toLocaleString('vi-VN')}đ`,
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

  const tabItems = [
    {
      key: 'checkout',
      label: (
        <Space>
          <QrcodeOutlined />
          <span>Cho mượn sách (QR)</span>
        </Space>
      ),
      children: (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 space-y-4">
            <Card
              size="small"
              title="Bước 1: Quét Thẻ QR Động Sinh viên (60s)"
              extra={
                <Button
                  type="primary"
                  icon={<ScanOutlined />}
                  loading={previewLoading}
                  onClick={() => setStudentScannerOpen(true)}
                >
                  Quét QR Sinh viên
                </Button>
              }
            >
              {!studentPreview ? (
                <Alert
                  type="info"
                  showIcon
                  message="Chưa quét thẻ sinh viên"
                  description="Nhấn 'Quét QR Sinh viên' (hỗ trợ Camera, Tải ảnh QR để test hết hạn 60s, hoặc Nạp nhanh Demo)."
                />
              ) : (
                <div className="space-y-3">
                  <Descriptions bordered size="small" column={2}>
                    <Descriptions.Item label="Họ tên">
                      <Text strong>{studentPreview.user.fullName}</Text>
                    </Descriptions.Item>
                    <Descriptions.Item label="Mã SV/CB">
                      <Tag color="geekblue">{studentPreview.user.studentCode}</Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="Vai trò">
                      <Tag color="purple">{studentPreview.user.role}</Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="Nợ phạt">
                      <Text strong className={studentPreview.user.unpaidFineTotal > 0 ? 'text-red-600' : 'text-emerald-600'}>
                        {(studentPreview.user.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ
                      </Text>
                    </Descriptions.Item>
                  </Descriptions>

                  <div className="space-y-1.5">
                    <Text strong className="text-xs uppercase text-slate-500">
                      Kiểm tra điều kiện mượn:
                    </Text>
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
              title={`Bước 2: Quét Mã Bản sao Sách (${basketCopies.length} cuốn)`}
              extra={
                <Button icon={<QrcodeOutlined />} onClick={() => setCopyScannerOpen(true)}>
                  Quét QR Sách
                </Button>
              }
            >
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    placeholder="Nhập / quét mã bản sao (VD: BC-2026-0001)"
                    value={manualCopyCode}
                    onChange={(e) => setManualCopyCode(e.target.value)}
                    onPressEnter={() => handleAddCopyToBasket(manualCopyCode)}
                  />
                  <Button type="primary" onClick={() => handleAddCopyToBasket(manualCopyCode)}>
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
                  onChange={(e) => setCheckoutNotes(e.target.value)}
                />

                <Button
                  type="primary"
                  size="large"
                  block
                  loading={checkoutLoading}
                  disabled={!studentQrToken || basketCopies.length === 0}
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
          <span>Trả lẻ theo QR Sách</span>
        </Space>
      ),
      children: (
        <div className="max-w-3xl space-y-4">
          <Alert
            type="info"
            showIcon
            message="Trả lẻ từng cuốn không cần quét QR sinh viên"
            description="Quét trực tiếp mã QR gáy sách (copyCode). Hệ thống tự xác định phiếu mượn, tính ngày trễ hạn theo ngày mở cửa và áp dụng trần phạt."
          />

          <div className="flex gap-2">
            <Input
              size="large"
              placeholder="Nhập hoặc quét mã bản sao cần trả (VD: BC-2026-0001)"
              value={returnCopyCode}
              onChange={(e) => setReturnCopyCode(e.target.value)}
              onPressEnter={() => handleLookupReturnCopy(returnCopyCode)}
            />
            <Button size="large" onClick={() => handleLookupReturnCopy(returnCopyCode)}>
              Kiểm tra
            </Button>
            <Button
              size="large"
              type="primary"
              ghost
              icon={<QrcodeOutlined />}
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
                  {returnPreview.activeLoan
                    ? dayjs(returnPreview.activeLoan.dueDate).format('DD/MM/YYYY HH:mm')
                    : '—'}
                </Descriptions.Item>
              </Descriptions>

              {returnPreview.activeLoan && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Text className="text-xs block mb-1">Tình trạng khi nhận lại:</Text>
                      <Select
                        className="w-full"
                        value={returnCondition}
                        onChange={setReturnCondition}
                        options={[
                          { value: 'GOOD', label: 'Tốt — Trả về kệ' },
                          { value: 'NEW', label: 'Mới — Trả về kệ' },
                          { value: 'WORN', label: 'Cũ nhẹ — Trả về kệ' },
                          { value: 'DAMAGED', label: 'Hư hỏng — Bảo trì + Phạt 50%' },
                          { value: 'LOST', label: 'Báo mất — Đóng bản sao + Phạt 100%' },
                        ]}
                      />
                    </div>
                    <div>
                      <Text className="text-xs block mb-1">Ghi chú kiểm tra:</Text>
                      <Input
                        placeholder="Ghi chú tình trạng sách..."
                        value={returnNotes}
                        onChange={(e) => setReturnNotes(e.target.value)}
                      />
                    </div>
                  </div>

                  <Button
                    type="primary"
                    size="large"
                    block
                    loading={returnLoading}
                    onClick={handleConfirmReturn}
                  >
                    Xác nhận Trả sách
                  </Button>
                </div>
              )}
            </Card>
          )}

          {lastReturnResult && (
            <Alert
              type={lastReturnResult.totalFineAdded > 0 ? 'warning' : 'success'}
              showIcon
              message={`Đã xử lý trả bản sao ${lastReturnResult.copy?.copyCode}`}
              description={
                <div className="space-y-1 text-xs">
                  <div>
                    Trạng thái bản sao mới:{' '}
                    <Tag>
                      {COPY_STATUS_LABELS[lastReturnResult.copy?.status] ||
                        lastReturnResult.copy?.status ||
                        'Đã cập nhật'}
                    </Tag>
                  </div>
                  {lastReturnResult.overdueDays > 0 && (
                    <div>Số ngày mở cửa trễ hạn: {lastReturnResult.overdueDays} ngày</div>
                  )}
                  {lastReturnResult.totalFineAdded > 0 && (
                    <div className="text-red-600 font-semibold">
                      Phát sinh phí phạt: {lastReturnResult.totalFineAdded.toLocaleString('vi-VN')}đ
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
      key: 'fines-loans',
      label: (
        <Space>
          <DollarOutlined />
          <span>Thu phạt & Lưu thông</span>
        </Space>
      ),
      children: (
        <div className="space-y-5">
          <div>
            <Title level={5} className="mb-2!">
              Danh sách Khoản phạt ({allFines.length})
            </Title>
            <Table
              rowKey="_id"
              size="small"
              dataSource={allFines}
              pagination={{ pageSize: 6 }}
              scroll={{ x: 760 }}
              columns={[
                {
                  title: 'Sinh viên',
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
                  title: 'Lý do',
                  dataIndex: 'reason',
                  render: (v) => <Tag color="volcano">{v}</Tag>,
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
                  render: (s, r) =>
                    s === 'UNPAID' ? (
                      <Tag color="red">Chưa đóng</Tag>
                    ) : (
                        <Tag color="green">
                          Đã đóng ({PAYMENT_METHOD_LABELS[r.paymentMethod] || 'khác'})
                        </Tag>
                    ),
                },
                {
                  title: 'Thao tác',
                  key: 'action',
                  render: (_, r) =>
                    r.status === 'UNPAID' ? (
                      <Button
                        type="primary"
                        size="small"
                        loading={fineLoadingId === r._id}
                        onClick={() => handleCashPay(r._id)}
                      >
                        Thu tiền mặt
                      </Button>
                    ) : (
                      <Text type="secondary" className="text-xs">
                        Hoàn tất
                      </Text>
                    ),
                },
              ]}
            />
          </div>

          <Divider className="my-2!" />

          <div>
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <Title level={5} className="m-0!">
                Lịch sử Mượn/Trả Toàn thư viện
              </Title>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Tìm mã SV, mã bản sao, tên sách..."
                className="w-64"
                value={loanSearch}
                onChange={(e) => setLoanSearch(e.target.value)}
              />
            </div>
            <Table
              rowKey="_id"
              size="small"
              dataSource={allLoans}
              pagination={{ pageSize: 8 }}
              scroll={{ x: 800 }}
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
                  render: (s) => (
                    <Tag color={s === 'OVERDUE' ? 'red' : s === 'BORROWED' ? 'blue' : 'green'}>
                      {s}
                    </Tag>
                  ),
                },
              ]}
            />
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div>
        <Title level={3} className="m-0!">
          Quầy POS Mượn / Trả Sách
        </Title>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <Tabs items={tabItems} />
      </Card>

      <QrScannerModal
        open={studentScannerOpen}
        onClose={() => setStudentScannerOpen(false)}
        onScanSuccess={(token) => handleStudentQrScanned(token)}
        title="Quét Thẻ QR Động Sinh viên (60s)"
      />

      <QrScannerModal
        open={copyScannerOpen}
        onClose={() => setCopyScannerOpen(false)}
        onScanSuccess={(code) => handleAddCopyToBasket(code)}
        title="Quét Mã QR Bản sao Sách (Cho mượn)"
        extraDemoItems={demoAvailableCopies}
      />

      <QrScannerModal
        open={returnScannerOpen}
        onClose={() => setReturnScannerOpen(false)}
        onScanSuccess={(code) => handleLookupReturnCopy(code)}
        title="Quét Mã QR Bản sao Sách (Trả sách)"
        extraDemoItems={demoBorrowedCopies}
      />
    </div>
  );
}
