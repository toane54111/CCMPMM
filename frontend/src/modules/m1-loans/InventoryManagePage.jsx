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
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

export default function InventoryManagePage() {
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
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
  const [copyForm] = Form.useForm();

  // QR Sheet modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrSheetData, setQrSheetData] = useState(null);

  const [importingCsv, setImportingCsv] = useState(false);
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [stocktakeInput, setStocktakeInput] = useState('');
  const [stocktakeLoading, setStocktakeLoading] = useState(false);
  const [stocktakeResult, setStocktakeResult] = useState(null);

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

  const handleStocktake = async () => {
    const scannedCodes = stocktakeInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    setStocktakeLoading(true);
    try {
      const res = await axiosClient.post('/inventory/stocktake', { scannedCodes });
      setStocktakeResult(res?.data || null);
      message.success('Đã hoàn tất kiểm kê kho');
    } catch (err) {
      message.error(err.message || 'Không thể kiểm kê kho');
    } finally {
      setStocktakeLoading(false);
    }
  };

  const loadBooks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/books', {
        params: {
          search: search.trim() || undefined,
          missingMetadata: missingMetadataOnly ? 'true' : undefined,
          limit: 60,
        },
      });
      setBooks(res?.data?.items || []);
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách đầu sách');
    } finally {
      setLoading(false);
    }
  }, [search, missingMetadataOnly]);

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
        category: book.category,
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
        category: values.category,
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
      message.success('AI đã gợi ý chuyên ngành, từ khóa và mô tả!');
    } catch (err) {
      message.error(err.message || 'Không thể gọi AI gợi ý metadata');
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
        message.success('Đã tải ảnh bìa lên ImageKit (/CuoiKyCongNgheMoi)!');
      }
      onSuccess?.(res?.data);
    } catch (err) {
      message.error(err.message || 'Không thể tải ảnh lên ImageKit');
      onError?.(err);
    } finally {
      setUploadingCover(false);
    }
  };

  const openCopiesDrawer = async (bookId) => {
    setCopiesDrawerOpen(true);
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
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật bản sao');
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
          Quản lý Đầu sách & Tem QR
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
          <Button
            onClick={() => {
              setStocktakeResult(null);
              setStocktakeInput('');
              setStocktakeOpen(true);
            }}
          >
            Kiểm kê kho
          </Button>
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
              className="w-72"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Space size={6}>
              <Switch
                size="small"
                checked={missingMetadataOnly}
                onChange={setMissingMetadataOnly}
              />
              <Text className="text-xs">Chỉ hiện sách thiếu Metadata</Text>
            </Space>
          </Space>
          <Text type="secondary" className="text-xs">
            Tổng: {books.length} đầu sách hiển thị
          </Text>
        </div>

        <Table
          rowKey="_id"
          loading={loading}
          dataSource={books}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 900 }}
          columns={[
            {
              title: 'Đầu sách',
              key: 'title',
              render: (_, r) => (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-14 rounded overflow-hidden shrink-0 border border-slate-200 bg-slate-100 flex items-center justify-center">
                    {r.coverUrl ? (
                      <img
                        src={r.coverUrl}
                        alt={r.title}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <span className="text-[10px] font-bold text-slate-400">PDF</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <Text strong className="block truncate max-w-[320px]" title={r.title}>
                      {r.title}
                    </Text>
                    <div className="text-xs text-slate-500 truncate max-w-[320px]">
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
                <Tag color={r.availableCopies > 0 ? 'green' : 'volcano'}>
                  {r.availableCopies}/{r.totalCopies} sẵn sàng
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
                    Tem QR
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
            <Form.Item
              name="category"
              label="Thể loại"
              rules={[{ required: true, message: 'Vui lòng nhập thể loại' }]}
            >
              <Input placeholder="VD: Công nghệ phần mềm" />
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
                    label="Đường dẫn ảnh bìa (ImageKit hoặc URL)"
                    className="mb-1!"
                  >
                    <Input placeholder="https://ik.imagekit.io/lghs6p56sz/CuoiKyCongNgheMoi/..." />
                  </Form.Item>
                  <div className="flex flex-wrap items-center gap-2">
                    <Upload
                      accept="image/png,image/jpeg,image/webp"
                      showUploadList={false}
                      customRequest={handleUploadCover}
                    >
                      <Button icon={<CloudUploadOutlined />} loading={uploadingCover}>
                        Tải ảnh từ máy lên ImageKit
                      </Button>
                    </Upload>
                    <Text type="secondary" className="text-xs">
                      Lưu vào thư mục <code>/CuoiKyCongNgheMoi</code> (tối đa 5MB)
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

          <Table
            rowKey="_id"
            size="small"
            dataSource={selectedBookDetail?.copies || []}
            pagination={{ pageSize: 8 }}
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
                    onChange={(next) => handleQuickUpdateCopy(record._id, { status: next })}
                    options={[
                      { value: 'AVAILABLE', label: 'Sẵn sàng' },
                      { value: 'MAINTENANCE', label: 'Bảo trì' },
                      { value: 'LOST', label: 'Báo mất' },
                      { value: 'BORROWED', label: 'Đang mượn', disabled: true },
                      { value: 'RESERVED', label: 'Đang giữ chỗ', disabled: true },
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
        open={qrModalOpen}
        onCancel={() => setQrModalOpen(false)}
        title={`Bảng Tem QR Gáy sách: ${qrSheetData?.book?.title || ''}`}
        width={820}
        footer={[
          <Button key="close" onClick={() => setQrModalOpen(false)}>
            Đóng
          </Button>,
          <Button key="print" type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
            In Tem QR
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

      <Modal
        open={stocktakeOpen}
        onCancel={() => setStocktakeOpen(false)}
        onOk={handleStocktake}
        confirmLoading={stocktakeLoading}
        okText="Thực hiện kiểm kê"
        cancelText="Đóng"
        title="Kiểm kê kho sách"
        width={760}
      >
        <div className="space-y-3">
          <Text type="secondary" className="text-xs">
            Nhập hoặc quét các mã bản sao (copyCode) đang có trên kệ, cách nhau bởi dấu phẩy, khoảng trắng hoặc xuống dòng.
          </Text>
          <Input.TextArea
            rows={4}
            value={stocktakeInput}
            onChange={(e) => setStocktakeInput(e.target.value)}
            placeholder="VD: BC-2026-0001, BC-2026-0002, ..."
          />
          {stocktakeResult && (
            <div className="space-y-3">
              <Space wrap>
                <Tag color="blue">Đã quét: {stocktakeResult.scannedCount}</Tag>
                <Tag color="green">Khớp: {stocktakeResult.foundCount}</Tag>
                <Tag color="red">Thiếu trên kệ: {stocktakeResult.missingCount}</Tag>
                <Tag color="orange">Đang mượn/giữ: {stocktakeResult.checkedOutCount}</Tag>
                <Tag color="purple">Mã lạ: {stocktakeResult.unknownCodes?.length || 0}</Tag>
                <Tag>Tổng bản sao: {stocktakeResult.totalCopies}</Tag>
              </Space>
              {stocktakeResult.unknownCodes?.length > 0 && (
                <Text type="danger" className="text-xs block">
                  Mã không tồn tại trong kho: {stocktakeResult.unknownCodes.join(', ')}
                </Text>
              )}
              <Table
                size="small"
                rowKey="copyCode"
                pagination={{ pageSize: 5 }}
                dataSource={stocktakeResult.missingOnShelf || []}
                locale={{ emptyText: 'Không có bản sao nào bị thiếu trên kệ' }}
                columns={[
                  { title: 'Mã bản sao', dataIndex: 'copyCode' },
                  { title: 'Tên sách', dataIndex: 'title' },
                  { title: 'Trạng thái', dataIndex: 'status' },
                  { title: 'Tình trạng', dataIndex: 'condition' },
                ]}
              />
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
