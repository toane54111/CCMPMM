import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Card,
  Empty,
  Input,
  Pagination,
  Select,
  Spin,
  Switch,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  BookOutlined,
  ClockCircleOutlined,
  EnvironmentOutlined,
  FilePdfOutlined,
  ReloadOutlined,
  SearchOutlined,
  SortAscendingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

const SORT_OPTIONS = [
  { value: 'popular', label: 'Phổ biến nhất' },
  { value: 'available', label: 'Còn trên kệ' },
  { value: 'newest', label: 'Mới xuất bản' },
  { value: 'title', label: 'Tên sách (A → Z)' },
];

export default function CatalogPage() {
  const [books, setBooks] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [sortBy, setSortBy] = useState('popular');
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
            sort: sortBy,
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
  }, [searchQuery, category, availableOnly, sortBy, page]);

  const hasActiveFilter =
    Boolean(searchInput.trim()) || category !== 'ALL' || availableOnly || sortBy !== 'popular';

  const handleResetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setCategory('ALL');
    setSortBy('popular');
    setAvailableOnly(false);
    setPage(1);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <Title level={3} className="m-0!">
          Kho sách Thư viện
        </Title>
        <Link to="/my-loans">
          <Button icon={<BookOutlined />} className="border-indigo-200 text-indigo-700 bg-indigo-50/50 hover:bg-indigo-50">
            Phiếu mượn của tôi
          </Button>
        </Link>
      </div>

      {/* 2-row responsive search, filter & sort bar */}
      <Card className="shadow-xs border-slate-200 rounded-xl" styles={{ body: { padding: '16px' } }}>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6">
            <Input
              allowClear
              size="large"
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm tên sách, tác giả, ISBN hoặc chủ đề môn học..."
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
                { value: 'ALL', label: 'Tất cả chuyên ngành' },
                ...categories.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>
          <div className="md:col-span-3">
            <Select
              size="large"
              className="w-full"
              suffixIcon={<SortAscendingOutlined className="text-slate-400" />}
              value={sortBy}
              onChange={(val) => {
                setSortBy(val);
                setPage(1);
              }}
              options={SORT_OPTIONS}
            />
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <Switch
                size="small"
                checked={availableOnly}
                onChange={(checked) => {
                  setAvailableOnly(checked);
                  setPage(1);
                }}
              />
              <span className="text-sm text-slate-700 font-medium">
                Còn trên kệ
              </span>
            </label>

            {hasActiveFilter && (
              <Button
                type="link"
                size="small"
                icon={<ReloadOutlined />}
                className="p-0! text-xs"
                onClick={handleResetFilters}
              >
                Đặt lại bộ lọc
              </Button>
            )}
          </div>

          <span className="text-xs text-slate-500">
            Tìm thấy <strong className="text-slate-800">{pagination.total || 0}</strong> đầu sách
          </span>
        </div>
      </Card>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Spin size="large" tip="Đang tải danh mục sách..." />
        </div>
      ) : books.length === 0 ? (
        <Card className="rounded-xl border-slate-200 py-10">
          <Empty description="Không tìm thấy đầu sách phù hợp với bộ lọc hiện tại">
            {hasActiveFilter && (
              <Button onClick={handleResetFilters}>Xóa bộ lọc tìm kiếm</Button>
            )}
          </Empty>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {books.map((book) => {
              const available = Number(book.availableCopies) || 0;
              const total = Number(book.totalCopies) || 0;
              const hasStock = available > 0;
              const authorsText = (book.authors || []).join(', ') || 'Chưa rõ tác giả';

              const statusBadge = hasStock ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-600 text-white shadow-2xs">
                  Còn {available}/{total} bản
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-600 text-white shadow-2xs">
                  Hết bản (0/{total})
                </span>
              );

              const formatBadge = book.linkedDigitalDocument ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/95 text-slate-700 border border-slate-200 shadow-2xs">
                  <FilePdfOutlined className="text-indigo-600" />
                  <span>Có PDF</span>
                </span>
              ) : null;

              return (
                <Card
                  key={book._id}
                  hoverable
                  className="h-full overflow-hidden rounded-xl border-slate-200 hover:border-indigo-300 shadow-xs transition-all group"
                  styles={{
                    body: {
                      padding: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      height: '100%',
                    },
                  }}
                >
                  <Link to={`/books/${book._id}`} className="block">
                    <BookCoverArt
                      variant="studio"
                      title={book.title}
                      authors={book.authors}
                      category={book.category}
                      coverUrl={book.coverUrl}
                      publishYear={book.publishYear}
                      topLeftBadge={statusBadge}
                      topRightBadge={formatBadge}
                    />
                  </Link>

                  <div className="p-4 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="sl-category-pill truncate max-w-full" title={book.category}>
                          {book.category}
                        </span>
                      </div>

                      <Tooltip title={book.title} mouseEnterDelay={0.5}>
                        <Link
                          to={`/books/${book._id}`}
                          className="block mt-2 font-semibold text-[15px] leading-[1.35] text-slate-900 hover:text-indigo-600 transition line-clamp-2 min-h-[2.7rem]"
                        >
                          {book.title}
                        </Link>
                      </Tooltip>

                      <Tooltip title={authorsText} mouseEnterDelay={0.5}>
                        <div className="mt-1 text-xs text-slate-600 truncate">
                          {authorsText}
                          {book.publishYear ? ` • ${book.publishYear}` : ''}
                        </div>
                      </Tooltip>
                    </div>

                    <div className="mt-3.5 pt-3 border-t border-slate-100 space-y-2.5">
                      {/* Prominent shelf location line */}
                      <div
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs font-medium text-slate-700"
                        title={book.shelfLocationLabel || 'Chưa gán vị trí kệ'}
                      >
                        <EnvironmentOutlined className="text-indigo-600 shrink-0 text-sm" />
                        <span className="truncate">
                          {book.shelfLocationLabel || 'Chưa gán vị trí kệ'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {!hasStock && book.earliestReturnDate ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                            <ClockCircleOutlined />
                            <span>Có lại: {dayjs(book.earliestReturnDate).format('DD/MM')}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">
                            {book.borrowCount || 0} lượt mượn
                          </span>
                        )}

                        <div className="flex items-center gap-1.5 shrink-0">
                          {book.linkedDigitalDocument?._id && (
                            <Tooltip title="Đọc PDF & AI ngay">
                              <Link to={`/digital/${book.linkedDigitalDocument._id}`}>
                                <Button size="small" icon={<FilePdfOutlined className="text-indigo-600" />}>
                                  PDF
                                </Button>
                              </Link>
                            </Tooltip>
                          )}
                          <Link to={`/books/${book._id}`}>
                            {hasStock ? (
                              <Button type="primary" size="small">
                                Đặt giữ
                              </Button>
                            ) : (
                              <Button
                                size="small"
                                className="border-amber-300! text-amber-800! bg-amber-50! hover:bg-amber-100! font-medium"
                              >
                                Đặt giữ chờ
                              </Button>
                            )}
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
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
