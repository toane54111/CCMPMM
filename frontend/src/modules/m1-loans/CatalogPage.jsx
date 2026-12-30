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
  Tag,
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
  RobotOutlined,
  SearchOutlined,
  SortAscendingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import { useAuth } from '../../shared/context/AuthContext';
import { useThemeMode } from '../../shared/context/ThemeContext';
import BookCoverArt, { BOOK_TYPE_LABELS } from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

const SORT_OPTIONS = [
  { value: 'popular', label: 'Phổ biến nhất' },
  { value: 'available', label: 'Còn trên kệ' },
  { value: 'newest', label: 'Mới xuất bản' },
  { value: 'title', label: 'Tên sách (A → Z)' },
];

export default function CatalogPage() {
  const { isAuthenticated } = useAuth();
  const { isDark } = useThemeMode();
  const [books, setBooks] = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [recSignals, setRecSignals] = useState([]);
  const [showRecs, setShowRecs] = useState(true);
  const [categories, setCategories] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [taxonomy, setTaxonomy] = useState({});
  const [loading, setLoading] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [faculty, setFaculty] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [bookType, setBookType] = useState('ALL');
  const [sortBy, setSortBy] = useState('popular');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, limit: 12 });

  useEffect(() => {
    if (!isAuthenticated) {
      setRecommendations([]);
      return;
    }
    let active = true;
    axiosClient
      .get('/books/recommendations', { params: { limit: 6 } })
      .then((res) => {
        if (!active) return;
        setRecommendations(Array.isArray(res?.data?.items) ? res.data.items : []);
        setRecSignals(Array.isArray(res?.data?.basedOn?.signals) ? res.data.basedOn.signals : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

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
            faculty: faculty !== 'ALL' ? faculty : undefined,
            category: category !== 'ALL' ? category : undefined,
            bookType: bookType !== 'ALL' ? bookType : undefined,
            availableOnly: availableOnly ? 'true' : undefined,
            sort: sortBy,
            page,
            limit: 12,
          },
        });
        if (!active) return;
        const data = res?.data || {};
        setBooks(Array.isArray(data.items) ? data.items : []);
        setFaculties(Array.isArray(data.faculties) ? data.faculties : []);
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setTaxonomy(data.taxonomy && typeof data.taxonomy === 'object' ? data.taxonomy : {});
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
  }, [searchQuery, faculty, category, bookType, availableOnly, sortBy, page]);

  const visibleCategories =
    faculty !== 'ALL' && Array.isArray(taxonomy[faculty])
      ? taxonomy[faculty]
      : categories;

  const hasActiveFilter =
    Boolean(searchInput.trim()) ||
    faculty !== 'ALL' ||
    category !== 'ALL' ||
    bookType !== 'ALL' ||
    availableOnly ||
    sortBy !== 'popular';

  const handleResetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setFaculty('ALL');
    setCategory('ALL');
    setBookType('ALL');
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
        {isAuthenticated && (
          <Link to="/my-loans">
            <Button
              icon={<BookOutlined />}
              className={
                isDark
                  ? 'border-indigo-500/40 text-indigo-300 bg-indigo-950/50 hover:bg-indigo-900/60'
                  : 'border-indigo-200 text-indigo-700 bg-indigo-50/50 hover:bg-indigo-50'
              }
            >
              Phiếu mượn của tôi
            </Button>
          </Link>
        )}
      </div>

      {/* Personalized AI Recommendations Strip */}
      {isAuthenticated && recommendations.length > 0 && !hasActiveFilter && (
        <Card
          className={`shadow-none border-0 rounded-lg ${
            isDark ? 'bg-slate-800/50' : 'bg-slate-50/70'
          }`}
          size="small"
          title={
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">Gợi ý</span>
            </div>
          }
          extra={
            <Button type="link" size="small" onClick={() => setShowRecs((v) => !v)}>
              {showRecs ? 'Thu gọn' : 'Mở rộng'}
            </Button>
          }
        >
          {showRecs && (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {recommendations.slice(0, 3).map((rec) => (
                <Link
                  key={rec._id}
                  to={`/books/${rec._id}`}
                  className={`flex items-center gap-3 p-2.5 rounded-lg border overflow-hidden hover:border-indigo-400 transition-colors min-w-[280px] flex-1 bg-white dark:bg-slate-800/70 ${
                    isDark ? 'border-slate-700' : 'border-slate-200'
                  }`}
                >
                  <div className="shrink-0">
                    <BookCoverArt
                      variant="thumbnail"
                      title={rec.title}
                      authors={rec.authors}
                      category={rec.category}
                      coverUrl={rec.coverUrl}
                    />
                  </div>
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <div
                      className={`text-sm font-semibold line-clamp-2 ${
                        isDark ? 'text-slate-100' : 'text-slate-900'
                      } dark:text-slate-100`}
                    >
                      {rec.title}
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {(rec.authors || []).join(', ') || rec.category}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5 max-w-full">
                      {rec.reasonTag && (
                        <Tag
                          color="default"
                          className="m-0! text-[10px] max-w-full truncate"
                          style={{ maxWidth: '100%' }}
                        >
                          {rec.reasonTag}
                        </Tag>
                      )}
                      <Tag
                        color={rec.availableCopies > 0 ? 'green' : 'orange'}
                        className="m-0! text-[10px] shrink-0"
                      >
                        {rec.availableCopies > 0 ? `Còn ${rec.availableCopies}/${rec.totalCopies}` : 'Tạm hết'}
                      </Tag>
                    </div>
                    <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-300 mt-1.5 inline-block">
                      Xem chi tiết →
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 2-row responsive search, filter & sort bar */}
      <Card className="shadow-none border-0 rounded-lg bg-slate-50/70 dark:bg-slate-800/50" styles={{ body: { padding: '16px' } }}>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <Input
              allowClear
              size="large"
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm tên sách, tác giả, ISBN, môn học..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="md:col-span-3">
            <Select
              size="large"
              className="w-full"
              value={faculty}
              onChange={(val) => {
                setFaculty(val);
                if (val !== 'ALL' && Array.isArray(taxonomy[val]) && !taxonomy[val].includes(category)) {
                  setCategory('ALL');
                }
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả Khoa / Ngành' },
                ...faculties.map((f) => ({ value: f, label: f })),
              ]}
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
                { value: 'ALL', label: 'Tất cả lĩnh vực' },
                ...visibleCategories.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>
          <div className="md:col-span-2">
            <Select
              size="large"
              className="w-full"
              value={bookType}
              onChange={(val) => {
                setBookType(val);
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả loại sách' },
                ...Object.entries(BOOK_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v })),
              ]}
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

            <Select
              size="small"
              className="w-44"
              suffixIcon={<SortAscendingOutlined className="text-slate-400" />}
              value={sortBy}
              onChange={(val) => {
                setSortBy(val);
                setPage(1);
              }}
              options={SORT_OPTIONS}
            />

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
                <span
                  title="Số bản sẵn sàng / tổng số bản"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-600 text-white shadow-2xs"
                >
                  {available}/{total}
                </span>
              ) : (
                <span
                  title="Số bản sẵn sàng / tổng số bản"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-600 text-white shadow-2xs"
                >
                  0/{total}
                </span>
              );

              const formatBadge = book.linkedDigitalDocument ? (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border shadow-2xs ${
                    isDark
                      ? 'bg-slate-800/95 text-slate-100 border-slate-600'
                      : 'bg-white/95 text-slate-700 border-slate-200'
                  }`}
                >
                  <FilePdfOutlined className={isDark ? 'text-teal-400' : 'text-teal-600'} />
                  <span>Đọc online</span>
                </span>
              ) : (
                <span
                  title="Sách này chỉ có bản giấy tại thư viện, chưa có bản đọc trực tuyến"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border shadow-2xs ${
                    isDark
                      ? 'bg-slate-800/95 text-slate-300 border-slate-600'
                      : 'bg-white/95 text-slate-500 border-slate-200'
                  }`}
                >
                  <span>Chỉ bản giấy</span>
                </span>
              );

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

                  <div className="p-5 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="sl-category-pill truncate max-w-[68%]"
                          title={book.faculty ? `${book.faculty} • ${book.category}` : book.category}
                        >
                          {book.category}
                        </span>
                        {book.bookType && BOOK_TYPE_LABELS[book.bookType] && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-800/60 truncate">
                            {BOOK_TYPE_LABELS[book.bookType]}
                          </span>
                        )}
                      </div>

                      <Tooltip title={book.title} mouseEnterDelay={0.5}>
                        <Link
                          to={`/books/${book._id}`}
                          className="block mt-2.5 font-semibold text-[15px] leading-[1.4] text-slate-900 dark:text-slate-100 hover:text-indigo-600 transition line-clamp-2 min-h-[2.8rem]"
                        >
                          {book.title}
                        </Link>
                      </Tooltip>

                      <Tooltip title={authorsText} mouseEnterDelay={0.5}>
                        <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                          {authorsText}
                          {book.publishYear ? ` • ${book.publishYear}` : ''}
                        </div>
                      </Tooltip>
                    </div>

                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-700 space-y-3">
                      {/* Prominent shelf location line */}
                      <div
                        className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                        title={book.shelfLocationLabel || 'Chưa gán vị trí kệ'}
                      >
                        <EnvironmentOutlined className="text-indigo-600 shrink-0 text-sm" />
                        <span className="truncate">
                          {book.shelfLocationLabel || 'Chưa gán vị trí kệ'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {!hasStock && book.earliestReturnDate ? (
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                              isDark ? 'text-amber-400' : 'text-amber-700'
                            }`}
                          >
                            <ClockCircleOutlined />
                            <span>Dự kiến {dayjs(book.earliestReturnDate).format('DD/MM')}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">
                            {hasStock ? (book.borrowCount || 0) + ' lượt mượn' : 'Chưa rõ ngày trả'}
                          </span>
                        )}

                        <div className="flex items-center gap-1.5 shrink-0">
                          {book.linkedDigitalDocument?._id && (
                            <Tooltip title="Mở bản số để xem trước, mượn hoặc đọc tiếp">
                              <Link to={`/digital/${book.linkedDigitalDocument._id}`}>
                                <Button
                                  size="small"
                                  icon={
                                    <FilePdfOutlined
                                      className={isDark ? 'text-indigo-400' : 'text-indigo-600'}
                                    />
                                  }
                                >
                                  PDF
                                </Button>
                              </Link>
                            </Tooltip>
                          )}
                          <Link to={`/books/${book._id}`}>
                            {hasStock ? (
                              <Button type="primary" size="small">
                                Xem chi tiết
                              </Button>
                            ) : (
                              <Button
                                size="small"
                                className={
                                  isDark
                                    ? 'border-amber-700/70! text-amber-300! bg-amber-950/60! hover:bg-amber-900/70! font-medium'
                                    : 'border-amber-300! text-amber-800! bg-amber-50! hover:bg-amber-100! font-medium'
                                }
                              >
                                Xem chi tiết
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
