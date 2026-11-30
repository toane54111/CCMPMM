import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  BookOutlined,
  CheckCircleOutlined,
  CloudDownloadOutlined,
  CloudUploadOutlined,
  EnvironmentOutlined,
  EyeOutlined,
  FilePdfOutlined,
  InboxOutlined,
  LockOutlined,
  ReadOutlined,
  RobotOutlined,
  SearchOutlined,
  SyncOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import BookCoverArt from '../../shared/components/BookCoverArt';
import {
  buildDownloadPdfUrl,
  getBookOptions,
  listDigitalDocs,
  uploadDigitalDoc,
} from './m3Api';

const { Title, Text, Paragraph } = Typography;
const { Dragger } = Upload;

const DOC_TYPE_META = {
  TEXTBOOK: { label: 'Giáo trình', color: 'indigo' },
  THESIS: { label: 'Luận văn / Đồ án', color: 'purple' },
  LECTURE_NOTES: { label: 'Bài giảng', color: 'cyan' },
  REFERENCE: { label: 'Tài liệu tham khảo', color: 'geekblue' },
};

const ACCESS_LEVEL_META = {
  PUBLIC_PREVIEW: {
    label: 'Xem trước công khai',
    color: 'gold',
    icon: <EyeOutlined />,
  },
  STREAM_ONLY: {
    label: 'Chỉ đọc trực tuyến',
    color: 'volcano',
    icon: <LockOutlined />,
  },
  ALLOW_DOWNLOAD: {
    label: 'Cho phép tải PDF',
    color: 'green',
    icon: <UnlockOutlined />,
  },
};

const INGESTION_STATUS_META = {
  READY: { label: 'AI Sẵn sàng', color: 'success', icon: <CheckCircleOutlined /> },
  PROCESSING: { label: 'Đang lập chỉ mục AI', color: 'processing', icon: <SyncOutlined spin /> },
  PENDING: { label: 'Chờ lập chỉ mục', color: 'default', icon: <SyncOutlined /> },
  FAILED: { label: 'Lỗi lập chỉ mục', color: 'error', icon: null },
};

export default function DigitalRepoPage() {
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const { socket } = useSocket();

  const canUpload = ['LIBRARIAN', 'ADMIN', 'LECTURER'].includes(user?.role);

  const [docs, setDocs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [docTypeFilter, setDocTypeFilter] = useState(undefined);
  const [categoryFilter, setCategoryFilter] = useState(undefined);
  const [accessLevelFilter, setAccessLevelFilter] = useState(undefined);

  // Upload modal state
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [bookOptions, setBookOptions] = useState([]);
  const [duplicateAlert, setDuplicateAlert] = useState(null);
  const [form] = Form.useForm();
  const selectedAccessLevel = Form.useWatch('accessLevel', form);

  const fetchDocs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await listDigitalDocs({
        search: searchQuery || undefined,
        docType: docTypeFilter,
        category: categoryFilter,
        accessLevel: accessLevelFilter,
        limit: 60,
      });
      setDocs(data.items || []);
      setCategories(data.categories || []);
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách tài liệu số');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, docTypeFilter, categoryFilter, accessLevelFilter]);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Live ingestion status updates over Socket.IO
  useEffect(() => {
    if (!socket) return undefined;
    const handleIngestionUpdate = (payload) => {
      if (!payload?.documentId) return;
      setDocs((prev) =>
        prev.map((d) =>
          String(d._id) === String(payload.documentId)
            ? {
                ...d,
                ingestionStatus: payload.ingestionStatus || d.ingestionStatus,
                pageCount: payload.pageCount ?? d.pageCount,
              }
            : d
        )
      );
    };
    socket.on('doc:ingestion_updated', handleIngestionUpdate);
    return () => {
      socket.off('doc:ingestion_updated', handleIngestionUpdate);
    };
  }, [socket]);

  const openUploadModal = async () => {
    setDuplicateAlert(null);
    setSelectedFile(null);
    form.resetFields();
    form.setFieldsValue({
      docType: 'TEXTBOOK',
      accessLevel: 'STREAM_ONLY',
      previewPageLimit: 10,
    });
    setUploadModalOpen(true);

    if (bookOptions.length === 0) {
      try {
        const opts = await getBookOptions();
        setBookOptions(opts);
      } catch (err) {
        // Non-blocking
      }
    }
  };

  const handleUploadSubmit = async (values) => {
    if (!selectedFile) {
      message.warning('Vui lòng chọn tệp PDF để tải lên');
      return;
    }

    setDuplicateAlert(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('title', values.title.trim());
      if (values.authors) formData.append('authors', values.authors.trim());
      formData.append('docType', values.docType);
      formData.append('category', values.category.trim());
      if (values.publishYear) formData.append('publishYear', String(values.publishYear));
      formData.append('accessLevel', values.accessLevel);
      if (values.previewPageLimit) {
        formData.append('previewPageLimit', String(values.previewPageLimit));
      }
      if (values.linkedBookTitleId) {
        formData.append('linkedBookTitleId', values.linkedBookTitleId);
      }
      if (values.keywords) formData.append('keywords', values.keywords.trim());
      if (values.description) formData.append('description', values.description.trim());

      const created = await uploadDigitalDoc(formData);
      message.success('Tải lên tài liệu PDF thành công! Hệ thống đang lập chỉ mục AI.');
      setUploadModalOpen(false);
      setSelectedFile(null);
      form.resetFields();
      await fetchDocs();
      if (created?._id) {
        navigate(`/digital/${created._id}`);
      }
    } catch (err) {
      if (err?.errorCode === 'DUPLICATE_FILE' && err?.details?.existingDocId) {
        setDuplicateAlert({
          docId: err.details.existingDocId,
          title: err.details.existingTitle || 'Tài liệu đã tồn tại',
          message: err.message,
        });
      } else {
        message.error(err.message || 'Không thể tải lên tài liệu PDF');
      }
    } finally {
      setUploading(false);
    }
  };

  const categoryOptions = useMemo(
    () => categories.map((cat) => ({ label: cat, value: cat })),
    [categories]
  );

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <Title level={3} className="m-0! flex items-center gap-2">
          <FilePdfOutlined className="text-indigo-600" />
          <span>Kho Tài liệu Số</span>
        </Title>

        {canUpload && (
          <Button
            type="primary"
            icon={<CloudUploadOutlined />}
            onClick={openUploadModal}
          >
            Tải lên PDF
          </Button>
        )}
      </div>

      {/* Filter Bar */}
      <Card className="shadow-xs border-slate-200 rounded-xl" bodyStyle={{ padding: '16px' }}>
        <Row gutter={[12, 12]} align="middle">
          <Col xs={24} md={9}>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm theo tên giáo trình, tác giả, từ khóa..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </Col>
          <Col xs={24} sm={8} md={5}>
            <Select
              allowClear
              className="w-full"
              placeholder="Loại tài liệu"
              value={docTypeFilter}
              onChange={setDocTypeFilter}
              options={Object.entries(DOC_TYPE_META).map(([value, meta]) => ({
                value,
                label: meta.label,
              }))}
            />
          </Col>
          <Col xs={24} sm={8} md={5}>
            <Select
              allowClear
              showSearch
              className="w-full"
              placeholder="Chuyên ngành / Danh mục"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={categoryOptions}
            />
          </Col>
          <Col xs={24} sm={8} md={5}>
            <Select
              allowClear
              className="w-full"
              placeholder="Quyền truy cập"
              value={accessLevelFilter}
              onChange={setAccessLevelFilter}
              options={Object.entries(ACCESS_LEVEL_META).map(([value, meta]) => ({
                value,
                label: meta.label,
              }))}
            />
          </Col>
        </Row>
      </Card>

      {/* Documents List */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center">
          <Spin size="large" tip="Đang tải kho tài liệu số..." />
        </div>
      ) : docs.length === 0 ? (
        <Card className="rounded-xl border-slate-200">
          <Empty
            description="Không tìm thấy tài liệu số nào phù hợp với bộ lọc"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {docs.map((doc) => {
            const typeMeta = DOC_TYPE_META[doc.docType] || {
              label: doc.docType,
              color: 'default',
            };
            const accessMeta = ACCESS_LEVEL_META[doc.accessLevel] || {
              label: doc.accessLevel,
              color: 'default',
              icon: null,
            };
            const ingestMeta = INGESTION_STATUS_META[doc.ingestionStatus] || {
              label: doc.ingestionStatus,
              color: 'default',
              icon: null,
            };
            const avail = doc.availabilitySummary;
            const authorsText =
              Array.isArray(doc.authors) && doc.authors.length > 0
                ? doc.authors.join(', ')
                : 'Tác giả chưa cập nhật';
            const canDownload = doc.accessLevel === 'ALLOW_DOWNLOAD';
            const accessText =
              doc.accessLevel === 'PUBLIC_PREVIEW'
                ? `Xem trước ${doc.previewPageLimit || 10} trang`
                : accessMeta.label;

            return (
              <Col xs={24} md={12} xl={8} key={doc._id}>
                <Card
                  hoverable
                  className="h-full flex flex-col justify-between rounded-xl border-slate-200 hover:border-indigo-300 shadow-xs transition-all"
                  styles={{
                    body: {
                      display: 'flex',
                      flexDirection: 'column',
                      height: '100%',
                      justifyContent: 'space-between',
                      gap: '14px',
                      padding: '16px',
                    },
                  }}
                >
                  <div className="space-y-3">
                    {/* Thumbnail cover + max 2 primary badges */}
                    <div className="flex items-start gap-3.5">
                      <Link to={`/digital/${doc._id}`} className="shrink-0">
                        <BookCoverArt
                          variant="thumbnail"
                          title={doc.title}
                          authors={doc.authors}
                          category={doc.category}
                          coverUrl={doc.linkedBook?.coverUrl || ''}
                          docType={doc.docType}
                          publishYear={doc.publishYear}
                        />
                      </Link>

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                          <span className="sl-category-pill">{typeMeta.label}</span>
                          {doc.ingestionStatus === 'READY' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <RobotOutlined />
                              <span>AI Sẵn sàng</span>
                            </span>
                          ) : (
                            <Tag color={ingestMeta.color} icon={ingestMeta.icon} className="m-0!">
                              {ingestMeta.label}
                            </Tag>
                          )}
                        </div>

                        <Tooltip title={doc.title} mouseEnterDelay={0.5}>
                          <Link
                            to={`/digital/${doc._id}`}
                            className="text-[15px] leading-[1.35] font-semibold text-slate-900 hover:text-indigo-600 line-clamp-2 min-h-[2.6rem] block"
                          >
                            {doc.title}
                          </Link>
                        </Tooltip>

                        <div className="text-xs text-slate-600 truncate mt-1" title={authorsText}>
                          {authorsText}
                          {doc.publishYear ? ` • ${doc.publishYear}` : ''}
                        </div>
                      </div>
                    </div>

                    {/* Clean single metadata line instead of badge overload */}
                    <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span className="font-medium text-slate-700">{doc.category}</span>
                      <span className="text-slate-300">•</span>
                      <span>{doc.pageCount || 0} trang PDF</span>
                      <span className="text-slate-300">•</span>
                      <span>{doc.viewCount || 0} lượt đọc</span>
                      <span className="text-slate-300">•</span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          canDownload
                            ? 'text-slate-700'
                            : doc.accessLevel === 'PUBLIC_PREVIEW'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {accessMeta.icon}
                        <span>{accessText}</span>
                      </span>
                    </div>

                    {/* Hybrid Physical + Digital Availability Box */}
                    {avail && (
                      <div
                        className={`rounded-lg px-3 py-2 border text-xs ${
                          avail.availableCopies > 0
                            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                            : 'bg-amber-50/60 border-amber-200 text-amber-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium flex items-center gap-1.5">
                            <BookOutlined />
                            {avail.availableCopies > 0
                              ? `Bản giấy: Còn ${avail.availableCopies}/${avail.totalCopies} cuốn`
                              : `Bản giấy: Hết bản (0/${avail.totalCopies})`}
                          </span>
                          <Link
                            to={`/books/${avail.bookTitleId}`}
                            className="text-sky-700 hover:text-indigo-700 hover:underline font-medium shrink-0"
                          >
                            Xem bản giấy
                          </Link>
                        </div>
                        {avail.shelfLocationLabel && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-600">
                            <EnvironmentOutlined className="text-indigo-600" />
                            <span>{avail.shelfLocationLabel}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-slate-100 flex items-center gap-2">
                    <Button
                      type="primary"
                      icon={<ReadOutlined />}
                      className="flex-1"
                      onClick={() => navigate(`/digital/${doc._id}`)}
                    >
                      Đọc PDF & AI
                    </Button>
                    {canDownload ? (
                      <Tooltip title="Tải về bản PDF gốc">
                        <Button
                          icon={<CloudDownloadOutlined />}
                          href={buildDownloadPdfUrl(doc._id, token)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Tải PDF
                        </Button>
                      </Tooltip>
                    ) : (
                      <Tooltip
                        title={
                          doc.accessLevel === 'PUBLIC_PREVIEW'
                            ? 'Tài liệu ở chế độ xem trước giới hạn trang, không hỗ trợ tải file gốc'
                            : 'Tài liệu bản quyền chỉ cho phép đọc trực tuyến kèm Watermark'
                        }
                      >
                        <Button icon={<LockOutlined />} disabled>
                          Tải PDF
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      {/* Upload Modal */}
      <Modal
        open={uploadModalOpen}
        onCancel={() => !uploading && setUploadModalOpen(false)}
        title={
          <Space>
            <CloudUploadOutlined className="text-indigo-600" />
            <span>Tải lên Tài liệu Số (PDF)</span>
          </Space>
        }
        footer={null}
        width={680}
        destroyOnClose
      >
        {duplicateAlert && (
          <Alert
            type="warning"
            showIcon
            className="mb-4!"
            message="Phát hiện tệp PDF trùng lặp (SHA-256)"
            description={
              <div className="space-y-2">
                <div>{duplicateAlert.message}</div>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => {
                    setUploadModalOpen(false);
                    navigate(`/digital/${duplicateAlert.docId}`);
                  }}
                >
                  Mở tài liệu đã có: {duplicateAlert.title}
                </Button>
              </div>
            }
          />
        )}

        <Form
          form={form}
          layout="vertical"
          onFinish={handleUploadSubmit}
          initialValues={{
            docType: 'TEXTBOOK',
            accessLevel: 'STREAM_ONLY',
            previewPageLimit: 10,
          }}
        >
          <Form.Item label="Tệp PDF giáo trình / tài liệu" required>
            <Dragger
              accept=".pdf,application/pdf"
              maxCount={1}
              multiple={false}
              fileList={selectedFile ? [selectedFile] : []}
              beforeUpload={(file) => {
                const isPdf =
                  file.type === 'application/pdf' ||
                  file.name.toLowerCase().endsWith('.pdf');
                if (!isPdf) {
                  message.error('Chỉ chấp nhận tệp định dạng .pdf');
                  return Upload.LIST_IGNORE;
                }
                setSelectedFile(file);
                setDuplicateAlert(null);
                if (!form.getFieldValue('title')) {
                  form.setFieldValue('title', file.name.replace(/\.pdf$/i, ''));
                }
                return false;
              }}
              onRemove={() => {
                setSelectedFile(null);
                setDuplicateAlert(null);
              }}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">
                Nhấn hoặc kéo thả tệp PDF vào đây (tối đa 50MB)
              </p>
              <p className="ant-upload-hint">
                Hệ thống tự động kiểm tra trùng lặp SHA-256, đếm số trang và lập chỉ mục AI
              </p>
            </Dragger>
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} sm={16}>
              <Form.Item
                name="title"
                label="Tiêu đề tài liệu"
                rules={[{ required: true, message: 'Vui lòng nhập tiêu đề' }]}
              >
                <Input placeholder="Ví dụ: Giáo trình Hệ Điều Hành" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={8}>
              <Form.Item name="publishYear" label="Năm xuất bản">
                <InputNumber className="w-full!" min={1900} max={2100} placeholder="2026" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={12}>
              <Form.Item name="authors" label="Tác giả (cách nhau bởi dấu phẩy)">
                <Input placeholder="Nguyễn Văn A, Trần Thị B" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12}>
              <Form.Item
                name="category"
                label="Chuyên ngành / Danh mục"
                rules={[{ required: true, message: 'Vui lòng nhập danh mục' }]}
              >
                <Input placeholder="Khoa học Máy tính" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="docType" label="Loại tài liệu" rules={[{ required: true }]}>
                <Select
                  options={Object.entries(DOC_TYPE_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={10}>
              <Form.Item
                name="accessLevel"
                label="Chính sách bản quyền"
                rules={[{ required: true }]}
              >
                <Select
                  options={Object.entries(ACCESS_LEVEL_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={6}>
              <Form.Item name="previewPageLimit" label="Số trang xem trước">
                <InputNumber
                  className="w-full!"
                  min={1}
                  max={100}
                  disabled={selectedAccessLevel !== 'PUBLIC_PREVIEW'}
                />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item name="linkedBookTitleId" label="Liên kết đầu sách giấy tại thư viện (nếu có)">
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="Chọn đầu sách vật lý tương ứng..."
              options={bookOptions.map((b) => ({
                value: b._id,
                label: `${b.title}${b.isbn ? ` (${b.isbn})` : ''}`,
              }))}
            />
          </Form.Item>

          <Form.Item name="keywords" label="Từ khóa (cách nhau bởi dấu phẩy)">
            <Input placeholder="OS, Deadlock, Process Scheduling" />
          </Form.Item>

          <Form.Item name="description" label="Mô tả tóm tắt">
            <Input.TextArea rows={2} placeholder="Giới thiệu nội dung chính của tài liệu..." />
          </Form.Item>

          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setUploadModalOpen(false)} disabled={uploading}>
              Hủy
            </Button>
            <Button type="primary" htmlType="submit" loading={uploading} icon={<CloudUploadOutlined />}>
              Tải lên & Lập chỉ mục AI
            </Button>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
