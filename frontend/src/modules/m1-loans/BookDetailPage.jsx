import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Descriptions,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  BookOutlined,
  ClockCircleOutlined,
  EnvironmentOutlined,
  FilePdfOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text, Paragraph } = Typography;

const COPY_STATUS_META = {
  AVAILABLE: { label: 'Sẵn sàng trên kệ', color: 'green' },
  RESERVED: { label: 'Đang được giữ chỗ', color: 'orange' },
  BORROWED: { label: 'Đang được mượn', color: 'blue' },
  MAINTENANCE: { label: 'Bảo trì / Hư hỏng', color: 'volcano' },
  LOST: { label: 'Đã báo mất', color: 'red' },
};

const CONDITION_LABELS = {
  NEW: 'Mới 100%',
  GOOD: 'Tốt',
  WORN: 'Cũ nhẹ',
  DAMAGED: 'Hư hỏng',
  LOST: 'Mất',
};

export default function BookDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get(`/books/${id}`);
      setDetail(res?.data || null);
    } catch (err) {
      message.error(err.message || 'Không tải được thông tin đầu sách');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleReserve = async () => {
    setSubmitting(true);
    try {
      const res = await axiosClient.post('/reservations', { bookTitleId: id });
      message.success(res?.message || 'Đặt giữ sách thành công');
      await loadDetail();
    } catch (err) {
      message.error(err.message || 'Không thể đặt giữ sách');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelReservation = async (resId) => {
    setSubmitting(true);
    try {
      await axiosClient.delete(`/reservations/${resId}`);
      message.success('Đã hủy phiếu đặt giữ sách');
      await loadDetail();
    } catch (err) {
      message.error(err.message || 'Không thể hủy đặt giữ');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex justify-center">
        <Spin size="large" tip="Đang tải chi tiết đầu sách..." />
      </div>
    );
  }

  if (!detail?.book) {
    return (
      <Card className="max-w-3xl mx-auto rounded-xl">
        <Alert type="error" showIcon message="Không tìm thấy đầu sách" />
        <Button className="mt-4" onClick={() => navigate('/catalog')}>
          Quay lại Kho sách
        </Button>
      </Card>
    );
  }

  const {
    book,
    copies = [],
    linkedDigitalDocument,
    waitlistCount = 0,
    earliestReturnDate,
    myReservation,
    myActiveLoan,
  } = detail;

  const available = Number(book.availableCopies) || 0;
  const loc = book.defaultShelfLocation || {};

  const copyColumns = [
    {
      title: 'Mã bản sao (QR)',
      dataIndex: 'copyCode',
      key: 'copyCode',
      render: (code) => <Tag color="geekblue" className="font-mono">{code}</Tag>,
    },
    {
      title: 'Loại lưu thông',
      dataIndex: 'borrowType',
      key: 'borrowType',
      render: (t) =>
        t === 'REFERENCE_ONLY' ? (
          <Tag color="purple">Đọc tại chỗ</Tag>
        ) : (
          <Tag color="cyan">Cho mượn về</Tag>
        ),
    },
    {
      title: 'Tình trạng',
      dataIndex: 'condition',
      key: 'condition',
      render: (c) => CONDITION_LABELS[c] || c,
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      render: (s) => {
        const meta = COPY_STATUS_META[s] || { label: s, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'Vị trí kệ',
      dataIndex: 'shelfLocationLabel',
      key: 'shelfLocationLabel',
    },
    {
      title: 'Giá bìa',
      dataIndex: 'price',
      key: 'price',
      render: (p) => `${(Number(p) || 0).toLocaleString('vi-VN')}đ`,
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Breadcrumb
          items={[
            { title: <Link to="/catalog">Kho sách</Link> },
            { title: book.category },
            { title: book.title },
          ]}
        />
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('/catalog')}>
          Quay lại
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          <Card className="shadow-sm border-slate-200 rounded-xl">
            <div className="flex flex-col sm:flex-row gap-6 items-start">
              <BookCoverArt
                variant="portrait"
                title={book.title}
                authors={book.authors}
                category={book.category}
                coverUrl={book.coverUrl}
                publishYear={book.publishYear}
                className="mx-auto sm:mx-0"
              />

              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-2.5">
                  <span className="sl-category-pill">{book.category}</span>
                  {book.isbn && (
                    <span className="sl-category-pill font-mono text-slate-600!">
                      ISBN: {book.isbn}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      available > 0
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {available > 0
                      ? `Còn ${available} / ${book.totalCopies} bản sẵn sàng`
                      : `Hết bản cho mượn (0 / ${book.totalCopies})`}
                  </span>
                </div>

                <Title level={3} className="mt-1! mb-2!">
                  {book.title}
                </Title>
                <Text className="block mb-3 text-slate-600">
                  Tác giả: <Text strong>{(book.authors || []).join(', ') || 'Chưa rõ'}</Text>
                  {book.publisher ? ` • NXB ${book.publisher}` : ''}
                  {book.publishYear ? ` (${book.publishYear})` : ''}
                </Text>

                {book.description && (
                  <Paragraph className="text-slate-700 mb-0!">{book.description}</Paragraph>
                )}

                {Array.isArray(book.keywords) && book.keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {book.keywords.map((kw) => (
                      <Tag key={kw} className="bg-slate-50 border-slate-200 text-slate-600 m-0!">
                        #{kw}
                      </Tag>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {book.tableOfContents && (
              <div className="mt-5 p-3.5 bg-slate-50 rounded-lg border border-slate-200">
                <Text strong className="block mb-1.5 text-xs uppercase text-slate-600">
                  Mục lục tóm tắt
                </Text>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-700 m-0 leading-relaxed">
                  {book.tableOfContents}
                </pre>
              </div>
            )}
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <BookOutlined className="text-indigo-600" />
                <span>Danh sách Bản sao Vật lý ({copies.length})</span>
              </Space>
            }
          >
            <Table
              rowKey="_id"
              columns={copyColumns}
              dataSource={copies}
              pagination={false}
              size="small"
              scroll={{ x: 640 }}
            />
          </Card>
        </div>

        <div className="lg:col-span-4 space-y-5">
          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <EnvironmentOutlined className="text-indigo-600" />
                <span>Sơ đồ Vị trí Kệ sách</span>
              </Space>
            }
          >
            <div className="grid grid-cols-2 gap-2.5 mb-3">
              <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-100 text-center">
                <Text type="secondary" className="text-[11px] block">
                  Tầng
                </Text>
                <Text strong className="text-indigo-700 text-base">
                  Tầng {loc.floor ?? 1}
                </Text>
              </div>
              <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-100 text-center">
                <Text type="secondary" className="text-[11px] block">
                  Khu vực
                </Text>
                <Text strong className="text-indigo-700 text-sm">
                  {loc.zone || 'Khu A'}
                </Text>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
                <Text type="secondary" className="text-[11px] block">
                  Giá / Kệ
                </Text>
                <Text strong className="text-sm">
                  {loc.rack || 'Kệ 01'}
                </Text>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-center">
                <Text type="secondary" className="text-[11px] block">
                  Ngăn
                </Text>
                <Text strong className="text-sm">
                  {loc.shelf || 'Ngăn 1'}
                </Text>
              </div>
            </div>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Vị trí đầy đủ">
                <Text strong>{book.shelfLocationLabel}</Text>
              </Descriptions.Item>
              <Descriptions.Item label="Hàng chờ hiện tại">
                <Tag color={waitlistCount > 0 ? 'orange' : 'default'}>{waitlistCount} người</Tag>
              </Descriptions.Item>
              {earliestReturnDate && available === 0 && (
                <Descriptions.Item label="Dự kiến có sách lại">
                  <Text type="warning">{dayjs(earliestReturnDate).format('DD/MM/YYYY')}</Text>
                </Descriptions.Item>
              )}
            </Descriptions>
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <ClockCircleOutlined className="text-indigo-600" />
                <span>Đặt giữ sách & Tài liệu số</span>
              </Space>
            }
          >
            <div className="space-y-3">
              {myActiveLoan ? (
                <Alert
                  type="info"
                  showIcon
                  message={`Bạn đang mượn bản sao ${myActiveLoan.bookCopyId?.copyCode || ''}`}
                  description={`Hạn trả: ${dayjs(myActiveLoan.dueDate).format('DD/MM/YYYY')}`}
                />
              ) : myReservation ? (
                <div className="space-y-2.5">
                  <Alert
                    type={myReservation.status === 'HOLDING' ? 'success' : 'warning'}
                    showIcon
                    message={
                      myReservation.status === 'HOLDING'
                        ? `Đang giữ bản sao ${myReservation.assignedCopyId?.copyCode || ''}`
                        : `Đang xếp hàng chờ ở vị trí #${myReservation.queuePosition}`
                    }
                    description={
                      myReservation.status === 'HOLDING' && myReservation.expiresAt
                        ? `Hết hạn giữ lúc: ${dayjs(myReservation.expiresAt).format('DD/MM/YYYY HH:mm')}. Hãy mang thẻ QR 60s tới quầy POS để nhận sách.`
                        : 'Hệ thống sẽ gửi thông báo ngay khi có người trả bản sao sạch.'
                    }
                  />
                  <Button
                    danger
                    block
                    loading={submitting}
                    onClick={() => handleCancelReservation(myReservation._id)}
                  >
                    Hủy đặt giữ
                  </Button>
                </div>
              ) : (
                <>
                  <Button
                    type="primary"
                    size="large"
                    block
                    loading={submitting}
                    icon={<SafetyCertificateOutlined />}
                    onClick={handleReserve}
                  >
                    {available > 0 ? 'Đặt giữ sách Online (4h)' : 'Đăng ký Hàng chờ (Waitlist)'}
                  </Button>
                  <Text type="secondary" className="text-xs block">
                    {available > 0
                      ? 'Nếu đặt ngoài giờ mở cửa (07:30–20:30), thời gian giữ 4h sẽ tính từ giờ mở cửa hợp lệ kế tiếp.'
                      : 'Sách tạm hết bản cho mượn. Khi có bản sao được trả, bạn sẽ được tự động đôn lên giữ chỗ.'}
                  </Text>
                </>
              )}

              {linkedDigitalDocument && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <Text strong className="text-xs text-slate-600 block">
                    Bản PDF số liên kết:
                  </Text>
                  <Link to={`/digital/${linkedDigitalDocument._id}`}>
                    <Button block icon={<FilePdfOutlined />} className="border-cyan-500 text-cyan-700">
                      Đọc bản PDF trực tuyến ({linkedDigitalDocument.pageCount || '?'} trang)
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
