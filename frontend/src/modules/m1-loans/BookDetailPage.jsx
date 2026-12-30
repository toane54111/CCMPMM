import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  Breadcrumb,
  Button,
  Card,
  Descriptions,
  Input,
  Select,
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
  FlagOutlined,
  HeartFilled,
  HeartOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import { useAuth } from '../../shared/context/AuthContext';
import { addToShelf, deleteShelfItem, lookupShelf } from '../../shared/api/engagementApi';
import BookCoverArt, { BOOK_TYPE_LABELS } from '../../shared/components/BookCoverArt';
import ReviewSection from '../../shared/components/ReviewSection';

const { Title, Text, Paragraph } = Typography;

const COPY_STATUS_META = {
  AVAILABLE: { label: 'Sẵn sàng trên kệ', color: 'green' },
  RESERVED: { label: 'Đang xử lý', color: 'orange' },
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
  const { user, isAuthenticated } = useAuth();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [copySearch, setCopySearch] = useState('');
  const [copyStatusFilter, setCopyStatusFilter] = useState('ALL');
  const [shelfItem, setShelfItem] = useState(null);
  const [shelfBusy, setShelfBusy] = useState(false);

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

  useEffect(() => {
    let active = true;
    if (!isAuthenticated || user?.role !== 'READER') {
      setShelfItem(null);
      return undefined;
    }
    lookupShelf({ itemType: 'BOOK', targetId: id })
      .then((item) => {
        if (active) setShelfItem(item);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, isAuthenticated, user?.role]);

  const handleToggleShelf = async () => {
    if (!isAuthenticated || user?.role !== 'READER') {
      message.info('Vui lòng đăng nhập bằng tài khoản bạn đọc để lưu vào tủ sách cá nhân');
      return;
    }
    setShelfBusy(true);
    try {
      if (!shelfItem) {
        const item = await addToShelf({ itemType: 'BOOK', targetId: id });
        setShelfItem(item);
        message.success('Đã lưu vào tủ sách cá nhân');
      } else {
        await deleteShelfItem(shelfItem._id);
        setShelfItem(null);
        message.success('Đã xóa khỏi tủ sách cá nhân');
      }
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật tủ sách cá nhân');
    } finally {
      setShelfBusy(false);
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
    earliestReturnDate,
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
    <div className="max-w-6xl mx-auto space-y-8 pb-6">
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-8 space-y-8">
          <Card className="shadow-sm border-slate-200 rounded-xl" styles={{ body: { padding: '28px' } }}>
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
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  {book.faculty && (
                    <Tag color="geekblue" className="m-0!">
                      {book.faculty}
                    </Tag>
                  )}
                  <span className="sl-category-pill">{book.category}</span>
                  {book.bookType && BOOK_TYPE_LABELS[book.bookType] && (
                    <Tag color="purple" className="m-0!">
                      {BOOK_TYPE_LABELS[book.bookType]}
                    </Tag>
                  )}
                  <span
                    title="Số bản sẵn sàng / tổng số bản"
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      available > 0
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {available}/{book.totalCopies}
                  </span>
                  {linkedDigitalDocument ? (
                    <Tag color="cyan" icon={<FilePdfOutlined />} className="m-0!">
                      Có bản đọc online
                    </Tag>
                  ) : (
                    <Tag className="m-0!">Chỉ có bản giấy</Tag>
                  )}
                </div>

                <Title level={3} className="mt-0! mb-2!">
                  {book.title}
                </Title>
                <Text className="block mb-3 text-sm text-slate-600 dark:text-slate-300">
                  Tác giả:{' '}
                  <Text strong>{(book.authors || []).join(', ') || 'Chưa rõ'}</Text>
                </Text>

                <Space wrap size={8} className="mb-5">
                  <Button
                    type={shelfItem ? 'default' : 'primary'}
                    ghost={!shelfItem}
                    loading={shelfBusy}
                    icon={
                      shelfItem ? (
                        <HeartFilled className="text-rose-500" />
                      ) : (
                        <HeartOutlined />
                      )
                    }
                    onClick={handleToggleShelf}
                  >
                    {shelfItem ? 'Đã lưu' : 'Lưu vào tủ sách'}
                  </Button>
                  {shelfItem && (
                    <Link to="/shelf">
                      <Button>Mở tủ sách</Button>
                    </Link>
                  )}
                  <Button
                    icon={<FlagOutlined />}
                    onClick={() =>
                      navigate(
                        `/support?type=ERROR&itemType=BOOK&targetId=${id}&title=${encodeURIComponent(
                          book.title || ''
                        )}`
                      )
                    }
                  >
                    Báo lỗi tài liệu
                  </Button>
                </Space>

                <Descriptions
                  size="small"
                  column={2}
                  colon={false}
                  className="mb-5"
                  items={[
                    {
                      key: 'publisher',
                      label: 'Nhà xuất bản',
                      children: book.publisher || 'Chưa cập nhật',
                    },
                    {
                      key: 'year',
                      label: 'Năm xuất bản',
                      children: book.publishYear || 'Chưa cập nhật',
                    },
                    {
                      key: 'isbn',
                      label: 'ISBN',
                      children: (
                        <span className="font-mono text-slate-700 dark:text-slate-100">
                          {book.isbn || 'Chưa cập nhật'}
                        </span>
                      ),
                    },
                    {
                      key: 'faculty',
                      label: 'Khoa / Bộ môn',
                      children: book.faculty || 'Chưa cập nhật',
                    },
                  ]}
                />

                {book.description && (
                  <Paragraph className="text-sm text-slate-700 dark:text-slate-200 mt-2! mb-0! leading-relaxed">
                    {book.description}
                  </Paragraph>
                )}

                {Array.isArray(book.keywords) && book.keywords.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-4">
                    {book.keywords.map((kw) => (
                      <Tag key={kw} className="bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 m-0!">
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
                <span>Bản sao sách ({copies.length})</span>
              </Space>
            }
            extra={
              <Space wrap size={8}>
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined className="text-slate-400" />}
                  placeholder="Tìm mã sách, kệ..."
                  className="w-40"
                  value={copySearch}
                  onChange={(e) => setCopySearch(e.target.value)}
                />
                <Select
                  size="small"
                  className="w-36"
                  value={copyStatusFilter}
                  onChange={setCopyStatusFilter}
                  options={[
                    { value: 'ALL', label: 'Tất cả' },
                    { value: 'AVAILABLE', label: 'Sẵn sàng' },
                    { value: 'BORROWED', label: 'Đang mượn' },
                    { value: 'MAINTENANCE', label: 'Bảo trì' },
                    { value: 'LOST', label: 'Mất sách' },
                  ]}
                />
              </Space>
            }
          >
            <Table
              rowKey="_id"
              columns={copyColumns}
              dataSource={copies.filter((c) => {
                if (copyStatusFilter !== 'ALL' && c.status !== copyStatusFilter) return false;
                const q = copySearch.trim().toLowerCase();
                if (!q) return true;
                return [c.copyCode, c.shelfLocationLabel, COPY_STATUS_META[c.status]?.label]
                  .filter(Boolean)
                  .join(' ')
                  .toLowerCase()
                  .includes(q);
              })}
              pagination={{ pageSize: 8, hideOnSinglePage: true }}
              size="small"
              scroll={{ x: 640 }}
            />
          </Card>
        </div>

        <div className="lg:col-span-4 space-y-8">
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
              {available === 0 && (
                <Descriptions.Item label="Dự kiến có sách lại">
                  <Text type="warning">{earliestReturnDate ? dayjs(earliestReturnDate).format('DD/MM/YYYY') : 'Chưa có ngày trả dự kiến'}</Text>
                </Descriptions.Item>
              )}
            </Descriptions>
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <FilePdfOutlined className="text-indigo-600" />
                <span>Tài liệu số & trạng thái mượn</span>
              </Space>
            }
          >
            <div className="space-y-3">
              {myActiveLoan && (
                <Alert
                  type="info"
                  showIcon
                  message={`Bạn đang mượn bản sao ${myActiveLoan.bookCopyId?.copyCode || ''}`}
                  description={`Hạn trả: ${dayjs(myActiveLoan.dueDate).format('DD/MM/YYYY')}`}
                />
              )}

              {linkedDigitalDocument ? (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <Text strong className="text-xs text-slate-600 block">
                    Bản PDF số liên kết:
                  </Text>
                  <Link to={`/digital/${linkedDigitalDocument._id}`}>
                    <Button
                      block
                      type="primary"
                      icon={<FilePdfOutlined />}
                      className="bg-teal-600! hover:bg-teal-500! border-teal-600! text-white!"
                    >
                      Đọc trực tuyến ({linkedDigitalDocument.pageCount || '?'} trang)
                    </Button>
                  </Link>
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <Button block disabled icon={<FilePdfOutlined />}>
                    Chưa có bản đọc trực tuyến
                  </Button>
                  <Text type="secondary" className="text-xs block">
                    Sách này hiện chỉ có bản giấy tại thư viện.
                  </Text>
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      <ReviewSection itemType="BOOK" targetId={id} />
    </div>
  );
}
