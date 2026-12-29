import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Card,
  Divider,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  CloudUploadOutlined,
  CopyOutlined,
  EditOutlined,
  PlusOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  RobotOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { QRCodeCanvas } from 'qrcode.react';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt, { BOOK_TYPE_LABELS } from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

export default function InventoryManagePage() {
  const [books, setBooks] = useState([]);
  const [faculties, setFaculties] = useState([]);
  const [totalBooks, setTotalBooks] = useState(0);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [facultyFilter, setFacultyFilter] = useState('');
  const [bookTypeFilter, setBookTypeFilter] = useState('');
  const [missingMetadataOnly, setMissingMetadataOnly] = useState(false);

  // Book modal
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState(null);
  const [savingBook, setSavingBook] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [aiSuggesting, setAiSuggesting] = useState(false);
  const [bookForm] = Form.useForm();
  const watchedCoverUrl = Form.useWatch('coverUrl', bookForm);
  const watchedTitle = Form.useWatch('title', bookForm);
  const watchedCategory = Form.useWatch('category', bookForm);
  const watchedAuthors = Form.useWatch('authors', bookForm);

  // Copies drawer
  const [copiesDrawerOpen, setCopiesDrawerOpen] = useState(false);
  const [selectedBookDetail, setSelectedBookDetail] = useState(null);
  const [addingCopy, setAddingCopy] = useState(false);
  const [copySearch, setCopySearch] = useState('');
  const [copyStatusFilter, setCopyStatusFilter] = useState('ALL');
  const [copyForm] = Form.useForm();

  // QR Sheet modal
  const [inspectingCopy, setInspectingCopy] = useState(null);
  const [inspectedCondition, setInspectedCondition] = useState(null);
  const [savingInspection, setSavingInspection] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrSheetData, setQrSheetData] = useState(null);

  const [importingCsv, setImportingCsv] = useState(false);

  const handleImportCsv = async ({ file, onSuccess, onError }) => {
    setImportingCsv(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await axiosClient.post('/books/import-csv', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const data = res?.data || {};
      message.success(`Đã nhập ${data.created || 0}/${data.total || 0} đầu sách từ CSV`);
      if (data.skipped > 0) {
        message.warning(`${data.skipped} dòng bị bỏ qua (trùng hoặc thiếu dữ liệu)`);
      }
      await loadBooks();
      onSuccess?.(res);
    } catch (err) {
      message.error(err.message || 'Không thể nhập CSV');
      onError?.(err);
    } finally {
      setImportingCsv(false);
    }
  };

  const loadBooks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/books', {
        params: {
          search: search.trim() || undefined,
          faculty: facultyFilter || undefined,
          bookType: bookTypeFilter || undefined,
          missingMetadata: missingMetadataOnly ? 'true' : undefined,
          page,
          limit: PAGE_SIZE,
        },
      });
      const items = res?.data?.items || [];
      setBooks(items);
      setTotalBooks(Number(res?.data?.pagination?.total) || items.length);
      if (Array.isArray(res?.data?.faculties)) {
        setFaculties(res.data.faculties);
      }
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách đầu sách');
    } finally {
      setLoading(false);
    }
  }, [search, facultyFilter, bookTypeFilter, missingMetadataOnly, page]);

  useEffect(() => {
    loadBooks();
  }, [loadBooks]);

  const openBookModal = (book = null) => {
    setEditingBook(book);
    if (book) {
      bookForm.setFieldsValue({
        title: book.title,
        isbn: book.isbn,
        authors: (book.authors || []).join(', '),
        faculty: book.faculty || 'Khoa Công nghệ Thông tin',
        category: book.category,
        bookType: book.bookType || 'TEXTBOOK',
        publisher: book.publisher,
        publishYear: book.publishYear,
        keywords: (book.keywords || []).join(', '),
        description: book.description,
        coverUrl: book.coverUrl || '',
        floor: book.defaultShelfLocation?.floor ?? 1,
        zone: book.defaultShelfLocation?.zone ?? 'Khu CNTT',
        rack: book.defaultShelfLocation?.rack ?? 'Kệ 01',
        shelf: book.defaultShelfLocation?.shelf ?? 'Ngăn 1',
      });
    } else {
      bookForm.resetFields();
      bookForm.setFieldsValue({
        faculty: 'Khoa Công nghệ Thông tin',
        bookType: 'TEXTBOOK',
        floor: 1,
        zone: 'Khu CNTT',
        rack: 'Kệ 01',
        shelf: 'Ngăn 1',
      });
    }
    setBookModalOpen(true);
  };

  const handleSaveBook = async (values) => {
    setSavingBook(true);
    try {
      const payload = {
        title: values.title,
        isbn: values.isbn || '',
        authors: values.authors || '',
        faculty: values.faculty || '',
        category: values.category,
        bookType: values.bookType || 'TEXTBOOK',
        publisher: values.publisher || '',
        publishYear: values.publishYear || undefined,
        keywords: values.keywords || '',
        description: values.description || '',
        coverUrl: values.coverUrl?.trim() || '',
        defaultShelfLocation: {
          floor: values.floor || 1,
          zone: values.zone || 'Khu CNTT',
          rack: values.rack || 'Kệ 01',
          shelf: values.shelf || 'Ngăn 1',
        },
      };

      if (editingBook) {
        await axiosClient.put(`/books/${editingBook._id}`, payload);
        message.success('Đã cập nhật đầu sách');
      } else {
        await axiosClient.post('/books', payload);
        message.success('Đã thêm đầu sách mới');
      }
      setBookModalOpen(false);
      await loadBooks();
    } catch (err) {
      message.error(err.message || 'Không thể lưu đầu sách');
    } finally {
      setSavingBook(false);
    }
  };

  const handleAiAutofillMetadata = async () => {
    const title = bookForm.getFieldValue('title');
    if (!title || String(title).trim().length < 2) {
      message.warning('Vui lòng nhập Tên sách trước khi nhờ AI gợi ý');
      return;
    }
    setAiSuggesting(true);
    try {
      const res = await axiosClient.post('/books/ai-autofill', {
        title: String(title).trim(),
        authors: bookForm.getFieldValue('authors') || '',
        isbn: bookForm.getFieldValue('isbn') || '',
        publisher: bookForm.getFieldValue('publisher') || '',
        description: bookForm.getFieldValue('description') || '',
      });
      const data = res?.data || {};
      const patch = {};
      if (data.category) patch.category = data.category;
      if (Array.isArray(data.keywords) && data.keywords.length > 0) {
        patch.keywords = data.keywords.join(', ');
      }
      if (data.description && String(bookForm.getFieldValue('description') || '').trim().length < 20) {
        patch.description = data.description;
      }
      bookForm.setFieldsValue(patch);
      message.success('AI đã gợi ý lĩnh vực, từ khóa và mô tả!');
    } catch (err) {
      message.error(err.message || 'Không thể gọi AI gợi ý thông tin sách');
    } finally {
      setAiSuggesting(false);
    }
  };

  const handleUploadCover = async ({ file, onSuccess, onError }) => {
    setUploadingCover(true);
    try {
      const formData = new FormData();
      formData.append('cover', file);
      const res = await axiosClient.post('/books/upload-cover', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = res?.data?.url;
      if (url) {
        bookForm.setFieldValue('coverUrl', url);
        message.success('Đã tải ảnh bìa lên thành công!');
      }
      onSuccess?.(res?.data);
    } catch (err) {
      message.error(err.message || 'Không thể tải ảnh bìa lên');
      onError?.(err);
    } finally {
      setUploadingCover(false);
    }
  };

  const openCopiesDrawer = async (bookId) => {
    setCopiesDrawerOpen(true);
    setCopySearch('');
    setCopyStatusFilter('ALL');
    copyForm.resetFields();
    copyForm.setFieldsValue({
      count: 1,
      condition: 'GOOD',
      borrowType: 'CIRCULATING',
      price: 150000,
    });
    try {
      const res = await axiosClient.get(`/books/${bookId}`);
      setSelectedBookDetail(res?.data || null);
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách bản sao');
    }
  };

  const handleAddCopies = async (values) => {
    if (!selectedBookDetail?.book?._id) return;
    setAddingCopy(true);
    try {
      await axiosClient.post(`/books/${selectedBookDetail.book._id}/copies`, values);
      message.success('Đã thêm bản sao mới');
      copyForm.resetFields();
      copyForm.setFieldsValue({
        count: 1,
        condition: 'GOOD',
        borrowType: 'CIRCULATING',
        price: 150000,
      });
      const res = await axiosClient.get(`/books/${selectedBookDetail.book._id}`);
      setSelectedBookDetail(res?.data || null);
      await loadBooks();
    } catch (err) {
      message.error(err.message || 'Không thể thêm bản sao');
    } finally {
      setAddingCopy(false);
    }
  };

  const handleQuickUpdateCopy = async (copyId, patch) => {
    try {
      await axiosClient.patch(`/copies/${copyId}`, patch);
      message.success('Đã cập nhật bản sao');
      if (selectedBookDetail?.book?._id) {
        const res = await axiosClient.get(`/books/${selectedBookDetail.book._id}`);
        setSelectedBookDetail(res?.data || null);
      }
      await loadBooks();
      return true;
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật bản sao');
      return false;
    }
  };

  const openQrSheet = async (bookId) => {
    try {
      const res = await axiosClient.get(`/books/${bookId}/copies/qr-sheet`);
      setQrSheetData(res?.data || null);
      setQrModalOpen(true);
    } catch (err) {
      message.error(err.message || 'Không thể tải bảng tem QR');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Title level={3} className="m-0!">
          Quản lý kho sách
        </Title>
        <Space wrap>
          <Upload
            accept=".csv"
            showUploadList={false}
            customRequest={handleImportCsv}
          >
            <Button icon={<CloudUploadOutlined />} loading={importingCsv}>
              Nhập CSV
            </Button>
          </Upload>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openBookModal(null)}>
            Thêm đầu sách
          </Button>
        </Space>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="mb-4 flex justify-between items-center gap-3 flex-wrap">
          <Space wrap>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Tìm theo tên sách, tác giả, ISBN..."
              className="w-64"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <Select
              allowClear
              placeholder="Tất cả khoa"
              className="w-48"
              value={facultyFilter || undefined}
              onChange={(v) => {
                setFacultyFilter(v || '');
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả khoa' },
                ...faculties.map((f) => ({ value: f, label: f })),
              ]}
            />
            <Select
              allowClear
              placeholder="Tất cả loại"
              className="w-40"
              value={bookTypeFilter || undefined}
              onChange={(v) => {
                setBookTypeFilter(v || '');
                setPage(1);
              }}
              options={[
                { value: '', label: 'Tất cả loại' },
                ...Object.entries(BOOK_TYPE_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                })),
              ]}
            />
            <Space size={6}>
              <Switch
                size="small"
                checked={missingMetadataOnly}
                onChange={(checked) => {
                  setMissingMetadataOnly(checked);
                  setPage(1);
                }}
              />
              <Text className="text-xs">Thiếu thông tin</Text>
            </Space>
          </Space>
          <Text type="secondary" className="text-xs">
            Tổng: {totalBooks} đầu sách
          </Text>
        </div>

        <Table
          rowKey="_id"
          loading={loading}
          dataSource={books}
          pagination={{
            current: page,
            pageSize: PAGE_SIZE,
            total: totalBooks,
            showSizeChanger: false,
            hideOnSinglePage: true,
            onChange: (nextPage) => setPage(nextPage),
          }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: 'Đầu sách',
              key: 'title',
              render: (_, r) => (
                <div className="flex items-center gap-3">
                  <BookCoverArt
                    variant="mini"
                    title={r.title}
                    authors={r.authors}
                    category={r.category}
                    coverUrl={r.coverUrl}
                  />
                  <div className="min-w-0">
                    <Text strong className="block truncate max-w-[320px]" title={r.title}>
                      {r.title}
                    </Text>
                    <div className="text-xs text-slate-500 dark:text-slate-300 truncate max-w-[320px]">
                      {(r.authors || []).join(', ')} {r.isbn ? `• ISBN: ${r.isbn}` : ''}
                    </div>
                    {Array.isArray(r.missingFields) && r.missingFields.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {r.missingFields.map((mf) => (
                          <Tag key={mf} color="gold" className="m-0! text-[10px]">
                            Thiếu {mf}
                          </Tag>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ),
            },
            {
              title: 'Thể loại',
              dataIndex: 'category',
              render: (c) => <span className="sl-category-pill">{c}</span>,
            },
            {
              title: 'Vị trí kệ',
              dataIndex: 'shelfLocationLabel',
            },
            {
              title: 'Tồn kho',
              key: 'stock',
              render: (_, r) => (
                <Tag
                  color={r.availableCopies > 0 ? 'green' : 'volcano'}
                  title="Số bản sẵn sàng / tổng số bản"
                >
                  {r.availableCopies}/{r.totalCopies}
                </Tag>
              ),
            },
            {
              title: 'Thao tác',
              key: 'actions',
              render: (_, r) => (
                <Space size="small" wrap>
                  <Button size="small" icon={<EditOutlined />} onClick={() => openBookModal(r)}>
                    Sửa
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    ghost
                    icon={<CopyOutlined />}
                    onClick={() => openCopiesDrawer(r._id)}
                  >
                    Bản sao
                  </Button>
                  <Button
                    size="small"
                    icon={<QrcodeOutlined />}
                    onClick={() => openQrSheet(r._id)}
                  >
                    Mã QR
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={bookModalOpen}
        onCancel={() => setBookModalOpen(false)}
        title={editingBook ? 'Cập nhật Đầu sách' : 'Thêm Đầu sách Mới'}
        onOk={() => bookForm.submit()}
        confirmLoading={savingBook}
        width={700}
        destroyOnClose
      >
        <Form form={bookForm} layout="vertical" onFinish={handleSaveBook}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item
              name="title"
              label={
                <div className="flex items-center justify-between w-full gap-3">
                  <span>Tên sách</span>
                  <Button
                    size="small"
                    type="dashed"
                    icon={<RobotOutlined />}
                    loading={aiSuggesting}
                    onClick={handleAiAutofillMetadata}
                  >
                    AI Gợi ý Phân loại & Từ khóa
                  </Button>
                </div>
              }
              rules={[{ required: true, message: 'Vui lòng nhập tên sách' }]}
              className="sm:col-span-2"
            >
              <Input />
            </Form.Item>
            <Form.Item name="authors" label="Tác giả (cách nhau dấu phẩy)">
              <Input placeholder="VD: Nguyễn Văn A, Trần Thị B" />
            </Form.Item>
            <Form.Item name="faculty" label="Khoa / Ngành">
              <Select
                options={[
                  { value: 'Khoa Công nghệ Thông tin', label: 'Khoa Công nghệ Thông tin' },
                  { value: 'Khoa Điện – Điện tử', label: 'Khoa Điện – Điện tử' },
                  { value: 'Khoa Cơ khí Chế tạo máy', label: 'Khoa Cơ khí Chế tạo máy' },
                  { value: 'Khoa Cơ khí Động lực', label: 'Khoa Cơ khí Động lực' },
                  { value: 'Khoa Xây dựng', label: 'Khoa Xây dựng' },
                  { value: 'Khoa Kinh tế', label: 'Khoa Kinh tế' },
                  { value: 'Khoa Khoa học Ứng dụng', label: 'Khoa Khoa học Ứng dụng' },
                ]}
              />
            </Form.Item>
            <Form.Item
              name="category"
              label="Lĩnh vực"
              rules={[{ required: true, message: 'Vui lòng nhập lĩnh vực' }]}
            >
              <Input placeholder="VD: Điều khiển & Tự động hóa" />
            </Form.Item>
            <Form.Item name="bookType" label="Loại sách">
              <Select
                options={Object.entries(BOOK_TYPE_LABELS).map(([k, v]) => ({
                  value: k,
                  label: v,
                }))}
              />
            </Form.Item>
            <Form.Item name="isbn" label="ISBN">
              <Input />
            </Form.Item>
            <Form.Item name="publishYear" label="Năm xuất bản">
              <InputNumber className="w-full" min={1800} max={2100} />
            </Form.Item>
            <Form.Item name="publisher" label="Nhà xuất bản">
              <Input />
            </Form.Item>
            <Form.Item name="keywords" label="Từ khóa (cách nhau dấu phẩy)">
              <Input />
            </Form.Item>
            <Form.Item name="floor" label="Tầng">
              <InputNumber className="w-full" min={1} max={10} />
            </Form.Item>
            <Form.Item name="zone" label="Khu vực">
              <Input />
            </Form.Item>
            <Form.Item name="rack" label="Giá / Kệ">
              <Input />
            </Form.Item>
            <Form.Item name="shelf" label="Ngăn">
              <Input />
            </Form.Item>
            <Form.Item name="description" label="Mô tả" className="sm:col-span-2">
              <Input.TextArea rows={3} />
            </Form.Item>
            <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex flex-col sm:flex-row gap-4 items-start">
                <BookCoverArt
                  variant="thumbnail"
                  title={watchedTitle || 'Bìa sách'}
                  authors={watchedAuthors ? watchedAuthors.split(',').map((s) => s.trim()) : []}
                  category={watchedCategory || 'Công nghệ'}
                  coverUrl={watchedCoverUrl || ''}
                />
                <div className="flex-1 w-full space-y-2">
                  <Form.Item
                    name="coverUrl"
                    label="Đường dẫn ảnh bìa"
                    className="mb-1!"
                  >
                    <Input placeholder="https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/..." />
                  </Form.Item>
                  <div className="flex flex-wrap items-center gap-2">
                    <Upload
                      accept="image/png,image/jpeg,image/webp"
                      showUploadList={false}
                      customRequest={handleUploadCover}
                    >
                      <Button icon={<CloudUploadOutlined />} loading={uploadingCover}>
                        Tải ảnh bìa lên
                      </Button>
                    </Upload>
                    <Text type="secondary" className="text-xs">
                      Ảnh JPG, PNG hoặc WebP, tối đa 5 MB
                    </Text>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Form>
      </Modal>

      <Drawer
        open={copiesDrawerOpen}
        onClose={() => setCopiesDrawerOpen(false)}
        title={`Quản lý Bản sao: ${selectedBookDetail?.book?.title || ''}`}
        width={760}
      >
        <div className="space-y-4">
          <Card size="small" title="Thêm Bản sao mới (Đơn lẻ hoặc Hàng loạt)">
            <Form form={copyForm} layout="vertical" onFinish={handleAddCopies}>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Form.Item name="copyCode" label="Mã riêng (nếu 1 cuốn)">
                  <Input placeholder="Tự sinh nếu để trống" />
                </Form.Item>
                <Form.Item name="count" label="Số lượng sinh">
                  <InputNumber min={1} max={50} className="w-full" />
                </Form.Item>
                <Form.Item name="borrowType" label="Lưu thông">
                  <Select
                    options={[
                      { value: 'CIRCULATING', label: 'Cho mượn về' },
                      { value: 'REFERENCE_ONLY', label: 'Đọc tại chỗ' },
                    ]}
                  />
                </Form.Item>
                <Form.Item name="price" label="Giá bìa (VNĐ)">
                  <InputNumber min={1000} step={10000} className="w-full" />
                </Form.Item>
              </div>
              <Button type="primary" htmlType="submit" loading={addingCopy} icon={<PlusOutlined />}>
                Tạo bản sao
              </Button>
            </Form>
          </Card>

          <Divider className="my-2!" />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text strong className="text-xs text-slate-600">
              Bản sao ({(selectedBookDetail?.copies || []).length})
            </Text>
            <Space wrap size={8}>
              <Input
                allowClear
                size="small"
                prefix={<SearchOutlined className="text-slate-400" />}
                placeholder="Tìm mã sách..."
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
          </div>

          <Table
            rowKey="_id"
            size="small"
            dataSource={(selectedBookDetail?.copies || []).filter((c) => {
              if (copyStatusFilter !== 'ALL' && c.status !== copyStatusFilter) return false;
              const q = copySearch.trim().toLowerCase();
              if (!q) return true;
              return String(c.copyCode || '').toLowerCase().includes(q);
            })}
            pagination={{ pageSize: 8, hideOnSinglePage: true }}
            columns={[
              {
                title: 'Mã QR',
                dataIndex: 'copyCode',
                render: (c) => <Tag color="geekblue" className="font-mono">{c}</Tag>,
              },
              {
                title: 'Lưu thông',
                dataIndex: 'borrowType',
                render: (val, record) => (
                  <Select
                    size="small"
                    value={val}
                    onChange={(next) => handleQuickUpdateCopy(record._id, { borrowType: next })}
                    options={[
                      { value: 'CIRCULATING', label: 'Mượn về' },
                      { value: 'REFERENCE_ONLY', label: 'Tại chỗ' },
                    ]}
                  />
                ),
              },
              {
                title: 'Trạng thái',
                dataIndex: 'status',
                render: (val, record) => (
                  <Select
                    size="small"
                    value={val}
                    disabled={val === 'BORROWED' || val === 'RESERVED'}
                    onChange={(next) => {
                      if (next === 'AVAILABLE') {
                        setInspectedCondition(null);
                        setInspectingCopy(record);
                      } else {
                        handleQuickUpdateCopy(record._id, { status: next });
                      }
                    }}
                    options={[
                      { value: 'AVAILABLE', label: 'Sẵn sàng' },
                      { value: 'MAINTENANCE', label: 'Bảo trì' },
                      { value: 'LOST', label: 'Báo mất' },
                      { value: 'BORROWED', label: 'Đang mượn', disabled: true },
                      { value: 'RESERVED', label: 'Đang xử lý', disabled: true },
                    ]}
                  />
                ),
              },
              {
                title: 'Giá bìa',
                dataIndex: 'price',
                render: (p) => `${(p || 0).toLocaleString('vi-VN')}đ`,
              },
            ]}
          />
        </div>
      </Drawer>

      <Modal
        title={`Kiểm tra bản sách ${inspectingCopy?.copyCode || ''}`}
        open={Boolean(inspectingCopy)}
        onCancel={() => !savingInspection && setInspectingCopy(null)}
        cancelText="Hủy"
        okText="Xác nhận sẵn sàng"
        okButtonProps={{ disabled: !inspectedCondition }}
        confirmLoading={savingInspection}
        onOk={async () => {
          setSavingInspection(true);
          const saved = await handleQuickUpdateCopy(inspectingCopy._id, {
            status: 'AVAILABLE', condition: inspectedCondition,
          });
          setSavingInspection(false);
          if (saved) setInspectingCopy(null);
        }}
      >
        <p>Chọn tình trạng thực tế sau khi tìm lại hoặc sửa sách.</p>
        <Select className="w-full" placeholder="Tình trạng hiện tại"
          value={inspectedCondition} onChange={setInspectedCondition}
          options={[
            { value: 'NEW', label: 'Mới' },
            { value: 'GOOD', label: 'Tốt' },
            { value: 'WORN', label: 'Đã cũ, vẫn sử dụng được' },
          ]}
        />
      </Modal>

      <Modal
        open={qrModalOpen}
        onCancel={() => setQrModalOpen(false)}
        title={`Mã QR bản sao: ${qrSheetData?.book?.title || ''}`}
        width={820}
        footer={[
          <Button key="close" onClick={() => setQrModalOpen(false)}>
            Đóng
          </Button>,
          <Button key="print" type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
            In mã QR
          </Button>,
        ]}
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 py-2">
          {(qrSheetData?.tags || []).map((tag) => (
            <div
              key={tag._id}
              className="p-3 border border-dashed border-slate-300 rounded-xl flex flex-col items-center text-center bg-white"
            >
              <QRCodeCanvas value={tag.qrValue} size={112} level="M" includeMargin />
              <Tag color="geekblue" className="font-mono mt-1">
                {tag.copyCode}
              </Tag>
              <Text strong className="text-xs line-clamp-1 mt-1">
                {tag.bookTitle}
              </Text>
              <Text type="secondary" className="text-[11px]">
                {tag.shelfLocationLabel} • {tag.borrowType === 'REFERENCE_ONLY' ? 'Tại chỗ' : 'Mượn về'}
              </Text>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
