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
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CopyOutlined,
  EditOutlined,
  PlusOutlined,
  PrinterOutlined,
  QrcodeOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { QRCodeCanvas } from 'qrcode.react';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text } = Typography;

export default function InventoryManagePage() {
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');

  // Book modal
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState(null);
  const [savingBook, setSavingBook] = useState(false);
  const [bookForm] = Form.useForm();

  // Copies drawer
  const [copiesDrawerOpen, setCopiesDrawerOpen] = useState(false);
  const [selectedBookDetail, setSelectedBookDetail] = useState(null);
  const [addingCopy, setAddingCopy] = useState(false);
  const [copyForm] = Form.useForm();

  // QR Sheet modal
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrSheetData, setQrSheetData] = useState(null);

  const loadBooks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/books', {
        params: { search: search.trim() || undefined, limit: 60 },
      });
      setBooks(res?.data?.items || []);
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách đầu sách');
    } finally {
      setLoading(false);
    }
  }, [search]);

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
        <div>
          <Title level={3} className="m-0!">
            Quản lý Kho sách, Bản sao & In Tem QR
          </Title>
          <Text type="secondary">
            Quản lý đầu sách (BookTitle), sinh hàng loạt bản sao vật lý (BookCopy) và in tem QR gáy sách
          </Text>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openBookModal(null)}>
          Thêm Đầu sách mới
        </Button>
      </div>

      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="mb-4 flex justify-between items-center gap-3 flex-wrap">
          <Input
            allowClear
            prefix={<SearchOutlined />}
            placeholder="Tìm theo tên sách, tác giả, ISBN..."
            className="max-w-md"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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
                <div>
                  <Text strong>{r.title}</Text>
                  <div className="text-xs text-slate-500">
                    {(r.authors || []).join(', ')} {r.isbn ? `• ISBN: ${r.isbn}` : ''}
                  </div>
                </div>
              ),
            },
            {
              title: 'Thể loại',
              dataIndex: 'category',
              render: (c) => <Tag color="indigo">{c}</Tag>,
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
              label="Tên sách"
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
                      { value: 'AVAILABLE', label: 'AVAILABLE' },
                      { value: 'MAINTENANCE', label: 'MAINTENANCE' },
                      { value: 'LOST', label: 'LOST' },
                      { value: 'BORROWED', label: 'BORROWED', disabled: true },
                      { value: 'RESERVED', label: 'RESERVED', disabled: true },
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
    </div>
  );
}
