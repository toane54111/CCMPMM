import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Pagination,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  BookOutlined,
  EnvironmentOutlined,
  FilePdfOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text, Paragraph } = Typography;

export default function CatalogPage() {
  const [books, setBooks] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, limit: 12 });

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      setSearchQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    async function fetchBooks() {
      setLoading(true);
      try {
        const res = await axiosClient.get('/books', {
          params: {
            search: searchQuery || undefined,
            category: category !== 'ALL' ? category : undefined,
            availableOnly: availableOnly ? 'true' : undefined,
            page,
            limit: 12,
          },
        });
        if (!active) return;
        const data = res?.data || {};
        setBooks(Array.isArray(data.items) ? data.items : []);
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setPagination(data.pagination || { total: 0, limit: 12 });
      } catch (err) {
        if (active) {
          message.error(err.message || 'Không thể tải danh mục sách');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    fetchBooks();
    return () => {
      active = false;
    };
  }, [searchQuery, category, availableOnly, page]);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <Title level={3} className="m-0!">
            Tra cứu Kho sách Thư viện
          </Title>
          <Text type="secondary">
            Tìm kiếm đầu sách, xem vị trí kệ theo thời gian thực, đặt giữ Online hoặc đọc bản PDF liên kết
          </Text>
        </div>
        <Link to="/my-loans">
          <Button type="primary" ghost icon={<BookOutlined />}>
            Phiếu mượn & Đặt giữ của tôi
          </Button>
        </Link>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-6">
            <Input
              allowClear
              size="large"
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm theo tên sách, tác giả, ISBN, từ khóa..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="md:col-span-3">
            <Select
              size="large"
              className="w-full"
              value={category}
              onChange={(val) => {
                setCategory(val);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả thể loại' },
                ...categories.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>
          <div className="md:col-span-3 flex items-center justify-end gap-2">
            <Switch
              checked={availableOnly}
              onChange={(checked) => {
                setAvailableOnly(checked);
                setPage(1);
              }}
            />
            <Text className="text-sm">Chỉ hiện sách còn trên kệ</Text>
          </div>
        </div>
      </Card>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Spin size="large" tip="Đang tìm kiếm kho sách..." />
        </div>
      ) : books.length === 0 ? (
        <Card className="rounded-xl border-slate-200 py-10">
          <Empty description="Không tìm thấy đầu sách phù hợp với bộ lọc hiện tại" />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {books.map((book) => {
              const available = Number(book.availableCopies) || 0;
              const total = Number(book.totalCopies) || 0;
              const hasStock = available > 0;

              return (
                <Badge.Ribbon
                  key={book._id}
                  text={hasStock ? `Còn ${available}/${total} bản` : `Hết bản (0/${total})`}
                  color={hasStock ? 'green' : 'volcano'}
                >
                  <Card
                    hoverable
                    className="h-full flex flex-col justify-between shadow-sm border-slate-200 rounded-xl"
                    styles={{
                      body: {
                        display: 'flex',
                        flexDirection: 'column',
                        height: '100%',
                        padding: '16px',
                      },
                    }}
                  >
                    <div className="space-y-2.5 flex-1 pr-6">
                      <Space size={[4, 4]} wrap>
                        <Tag color="indigo">{book.category}</Tag>
                        {book.linkedDigitalDocument && (
                          <Tag color="cyan" icon={<FilePdfOutlined />}>
                            Có PDF
                          </Tag>
                        )}
                      </Space>

                      <Link to={`/books/${book._id}`} className="block group">
                        <Title
                          level={5}
                          className="m-0! text-slate-900 group-hover:text-indigo-600 transition line-clamp-2"
                        >
                          {book.title}
                        </Title>
                      </Link>

                      <Text type="secondary" className="text-xs block truncate">
                        {(book.authors || []).join(', ') || 'Chưa rõ tác giả'}
                        {book.publishYear ? ` • ${book.publishYear}` : ''}
                      </Text>

                      {book.description && (
                        <Paragraph
                          type="secondary"
                          ellipsis={{ rows: 2 }}
                          className="text-xs mb-0!"
                        >
                          {book.description}
                        </Paragraph>
                      )}
                    </div>

                    <div className="pt-3 mt-3 border-t border-slate-100 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600">
                        <EnvironmentOutlined className="text-indigo-500 shrink-0" />
                        <span className="truncate">
                          {book.shelfLocationLabel || 'Chưa gán vị trí kệ'}
                        </span>
                      </div>

                      {!hasStock && book.earliestReturnDate && (
                        <Text type="warning" className="text-[11px] block">
                          Dự kiến có lại: {dayjs(book.earliestReturnDate).format('DD/MM/YYYY')}
                        </Text>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <Text type="secondary" className="text-[11px]">
                          Lượt mượn: {book.borrowCount || 0}
                        </Text>
                        <Link to={`/books/${book._id}`}>
                          <Button type="primary" size="small">
                            Chi tiết & Đặt giữ
                          </Button>
                        </Link>
                      </div>
                    </div>
                  </Card>
                </Badge.Ribbon>
              );
            })}
          </div>

          <div className="flex justify-center pt-2">
            <Pagination
              current={page}
              pageSize={pagination.limit || 12}
              total={pagination.total || 0}
              showSizeChanger={false}
              onChange={(p) => setPage(p)}
            />
          </div>
        </>
      )}
    </div>
  );
}
