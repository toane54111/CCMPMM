import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import ReactMarkdown from 'react-markdown';
import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  AuditOutlined,
  BookOutlined,
  CheckCircleOutlined,
  CloudUploadOutlined,
  EditOutlined,
  EnvironmentOutlined,
  EyeOutlined,
  FilePdfOutlined,
  HistoryOutlined,
  InboxOutlined,
  LockOutlined,
  ReadOutlined,
  RobotOutlined,
  SearchOutlined,
  SwapOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import BookCoverArt from '../../shared/components/BookCoverArt';
import { BorrowButton, LoanLabel, LoanPolicyFields, ReturnButton } from './DigitalLoanControls';
import {
  compareDigitalDocs,
  getBookOptions,
  getDocumentAccessLogs,
  listDigitalDocs,
  updateDigitalDoc,
  uploadDigitalDoc,
  uploadNewVersion,
} from './m3Api';

const { Title, Text } = Typography;
const { Dragger } = Upload;

const DOC_TYPE_META = {
  TEXTBOOK: { label: 'Giáo trình', color: 'geekblue' },
  LECTURE_NOTES: { label: 'Bài giảng', color: 'cyan' },
  LAB_MANUAL: { label: 'Thực hành / Thí nghiệm', color: 'green' },
  THESIS: { label: 'Đồ án / Luận văn', color: 'purple' },
  RESEARCH_PAPER: { label: 'Chuyên khảo / Bài báo', color: 'magenta' },
  STANDARD: { label: 'Tiêu chuẩn / Sổ tay', color: 'orange' },
  REFERENCE: { label: 'Tài liệu tham khảo', color: 'blue' },
};

const ACCESS_LEVEL_META = {
  PUBLIC_PREVIEW: {
    label: 'Công khai trang đầu',
    color: 'gold',
    icon: <EyeOutlined />,
  },
  STREAM_ONLY: {
    label: 'Chỉ đọc trực tuyến',
    color: 'volcano',
    icon: <LockOutlined />,
  },
};

const INGESTION_STATUS_META = {
  READY: { label: 'AI Sẵn sàng', color: 'success', icon: <CheckCircleOutlined /> },
  NO_TEXT: { label: 'Cần nhận dạng chữ (OCR)', color: 'warning', icon: null },
  PROCESSING: { label: 'Đang lập chỉ mục AI', color: 'processing', icon: <SyncOutlined spin /> },
  PENDING: { label: 'Chờ lập chỉ mục', color: 'default', icon: <SyncOutlined /> },
  FAILED: { label: 'Lỗi lập chỉ mục', color: 'error', icon: null },
};

const LANGUAGE_OPTIONS = [
  { value: 'vi', label: 'Tiếng Việt' },
  { value: 'en', label: 'Tiếng Anh' },
  { value: 'vi-en', label: 'Song ngữ' },
];

const ROLE_OPTIONS = [
  { value: 'READER', label: 'Bạn đọc' },
  { value: 'LIBRARIAN', label: 'Thủ thư' },
  { value: 'ADMIN', label: 'Quản trị viên' },
];

const ROLE_LABELS = {
  READER: 'Bạn đọc',
  LIBRARIAN: 'Thủ thư',
  ADMIN: 'Quản trị viên',
};

const COMPARE_QUICK_PROMPTS = [
  'So sánh quản lý tiến trình, bộ nhớ và đồng bộ hóa',
  'Đối chiếu khái niệm cốt lõi và phương pháp luận',
];

const AUDIT_ACTION_META = {
  DIGITAL_BORROW: { label: 'Mượn tài liệu số', color: 'blue' },
  DIGITAL_RENEW: { label: 'Gia hạn mượn số', color: 'gold' },
  DIGITAL_RETURN: { label: 'Trả sớm tài liệu số', color: 'green' },
  DOC_CREATE: { label: 'Tải lên mới', color: 'purple' },
  DOC_UPDATE: { label: 'Cập nhật / Phân quyền', color: 'geekblue' },
  DOC_NEW_VERSION: { label: 'Phiên bản mới', color: 'blue' },
  DOC_REVOKE: { label: 'Thu hồi', color: 'red' },
  DOC_UNREVOKE: { label: 'Khôi phục', color: 'lime' },
  DOC_STREAM: { label: 'Đọc trực tuyến', color: 'cyan' },
  DOC_DOWNLOAD: { label: 'Tải PDF', color: 'green' },
  DOC_VIEW: { label: 'Xem tài liệu', color: 'blue' },
  VIEW: { label: 'Xem tài liệu', color: 'blue' },
  STREAM: { label: 'Đọc trực tuyến', color: 'cyan' },
  PREVIEW: { label: 'Xem trước', color: 'gold' },
  DOWNLOAD: { label: 'Tải PDF', color: 'green' },
  UPLOAD: { label: 'Tải lên', color: 'purple' },
  UPDATE: { label: 'Cập nhật', color: 'geekblue' },
  NEW_VERSION: { label: 'Phiên bản mới', color: 'blue' },
  REVOKE: { label: 'Thu hồi', color: 'red' },
  COMPARE: { label: 'Đối chiếu AI', color: 'magenta' },
};

function toDateTimeLocalValue(isoVal) {
  if (!isoVal) return '';
  const parsed = dayjs(isoVal);
  return parsed.isValid() ? parsed.format('YYYY-MM-DDTHH:mm') : '';
}

function fromDateTimeLocalValue(localVal) {
  if (!localVal || !String(localVal).trim()) return null;
  const parsed = dayjs(localVal);
  return parsed.isValid() ? parsed.toISOString() : null;
}

export default function DigitalRepoPage() {
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const { socket } = useSocket();

  const isLoggedIn = Boolean(user && token);
  const isStaff = user?.role === 'LIBRARIAN';
  const canUpload = isStaff || user?.role === 'READER';
  const isStudentUploader = user?.role === 'READER';

  const [docs, setDocs] = useState([]);
  const [totalDocs, setTotalDocs] = useState(0);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 12;
  const [faculties, setFaculties] = useState([]);
  const [categories, setCategories] = useState([]);
  const [taxonomy, setTaxonomy] = useState({});
  const [loading, setLoading] = useState(true);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [facultyFilter, setFacultyFilter] = useState('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [accessLevelFilter, setAccessLevelFilter] = useState('ALL');
  const [showArchivedRevoked, setShowArchivedRevoked] = useState(false);

  // Upload modal state
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [bookOptions, setBookOptions] = useState([]);
  const [duplicateAlert, setDuplicateAlert] = useState(null);
  const [form] = Form.useForm();

  // Edit / Permissions / Revoke modal state
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editForm] = Form.useForm();
  const editIsRevoked = Form.useWatch('isRevoked', editForm);

  // New Version (v+1) modal state
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [versioningDoc, setVersioningDoc] = useState(null);
  const [versionFile, setVersionFile] = useState(null);
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const [versionForm] = Form.useForm();

  // Access Audit Log modal state
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditDoc, setAuditDoc] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Multi-Document AI Compare modal state
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [readyCompareDocs, setReadyCompareDocs] = useState([]);
  const [compareDocIds, setCompareDocIds] = useState([]);
  const [compareTopic, setCompareTopic] = useState('');
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState('');
  const [compareResult, setCompareResult] = useState(null);

  const fetchDocs = useCallback(async (silent = false) => {
    if (silent !== true) setLoading(true);
    try {
      const data = await listDigitalDocs({
        search: searchQuery || undefined,
        faculty: facultyFilter && facultyFilter !== 'ALL' ? facultyFilter : undefined,
        docType: docTypeFilter && docTypeFilter !== 'ALL' ? docTypeFilter : undefined,
        category: categoryFilter && categoryFilter !== 'ALL' ? categoryFilter : undefined,
        accessLevel: accessLevelFilter && accessLevelFilter !== 'ALL' ? accessLevelFilter : undefined,
        includeArchived: isStaff && showArchivedRevoked ? 'true' : undefined,
        includeRevoked: isStaff && showArchivedRevoked ? 'true' : undefined,
        page,
        limit: PAGE_SIZE,
      });
      setDocs(data.items || []);
      setTotalDocs(Number(data.total) || (data.items || []).length);
      setFaculties(data.faculties || []);
      setCategories(data.categories || []);
      setTaxonomy(data.taxonomy && typeof data.taxonomy === 'object' ? data.taxonomy : {});
    } catch (err) {
      message.error(err.message || 'Không thể tải danh sách tài liệu số');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, facultyFilter, docTypeFilter, categoryFilter, accessLevelFilter, isStaff, showArchivedRevoked, page]);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  useEffect(() => {
    const refresh = () => fetchDocs(true);
    socket?.on('doc:loans_changed', refresh);
    const timer = docs.some(d => d.loanSummary?.activeCount || d.loanSummary?.borrowAgainAt) ? setInterval(refresh, 30000) : null;
    return () => {
      socket?.off('doc:loans_changed', refresh);
      clearInterval(timer);
    };
  }, [socket, fetchDocs, docs]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery((prev) => {
        const next = searchInput.trim();
        if (prev !== next) setPage(1);
        return next;
      });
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
                qualityDiagnostics: payload.qualityDiagnostics ?? d.qualityDiagnostics,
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
      loanDurationDays: null,
      language: 'vi',
      allowedRoles: [],
    });
    setUploadModalOpen(true);

    if (isStaff && bookOptions.length === 0) {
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
      formData.append('accessLevel', isStudentUploader ? 'STREAM_ONLY' : values.accessLevel);
      if (isStaff) {
        if (values.loanDurationDays) formData.append('loanDurationDays', String(values.loanDurationDays));
        if (values.maxConcurrentLoans) formData.append('maxConcurrentLoans', String(values.maxConcurrentLoans));
      }
      if (isStudentUploader) {
        formData.append('isPrivate', 'true');
      }
      if (values.isbn?.trim()) formData.append('isbn', values.isbn.trim());
      if (values.publisher?.trim()) formData.append('publisher', values.publisher.trim());
      if (values.language) formData.append('language', values.language);
      if (Array.isArray(values.allowedRoles) && values.allowedRoles.length > 0) {
        formData.append('allowedRoles', JSON.stringify(values.allowedRoles));
      }
      const availableUntilIso = fromDateTimeLocalValue(values.availableUntil);
      if (availableUntilIso) {
        formData.append('availableUntil', availableUntilIso);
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

  // Edit / Permissions / Revoke handlers
  const openEditModal = (doc) => {
    setEditingDoc(doc);
    editForm.resetFields();
    editForm.setFieldsValue({
      loanDurationDays: doc.loanDurationDays ?? null,
      maxConcurrentLoans: doc.maxConcurrentLoans ?? null,
      title: doc.title || '',
      isbn: doc.isbn || '',
      publisher: doc.publisher || '',
      language: doc.language || 'vi',
      accessLevel: doc.accessLevel || 'STREAM_ONLY',
      allowedRoles: Array.isArray(doc.allowedRoles) ? doc.allowedRoles : [],
      availableUntil: toDateTimeLocalValue(doc.availableUntil),
      isRevoked: Boolean(doc.isRevoked),
      revokedReason: doc.revokedReason || '',
    });
    setEditModalOpen(true);
  };

  const handleEditSubmit = async (values) => {
    if (!editingDoc?._id) return;
    setSavingEdit(true);
    try {
      const payload = {
        title: values.title.trim(),
        isbn: (values.isbn || '').trim(),
        publisher: (values.publisher || '').trim(),
        language: values.language || 'vi',
        accessLevel: values.accessLevel,
        ...(!editingDoc.isArchived && editingDoc.isLatestVersion !== false && {
          loanDurationDays: values.loanDurationDays ?? null,
          maxConcurrentLoans: values.maxConcurrentLoans ?? null,
        }),
        allowedRoles: Array.isArray(values.allowedRoles) ? values.allowedRoles : [],
        availableUntil: fromDateTimeLocalValue(values.availableUntil),
        isRevoked: Boolean(values.isRevoked),
        revokedReason: values.isRevoked ? (values.revokedReason || '').trim() : '',
      };

      await updateDigitalDoc(editingDoc._id, payload);
      message.success('Đã cập nhật thông tin & chính sách truy cập tài liệu');
      setEditModalOpen(false);
      setEditingDoc(null);
      await fetchDocs();
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật thông tin tài liệu');
    } finally {
      setSavingEdit(false);
    }
  };

  // New Version handlers
  const openVersionModal = (doc) => {
    setVersioningDoc(doc);
    setVersionFile(null);
    versionForm.resetFields();
    versionForm.setFieldsValue({
      versionNote: '',
      title: doc.title || '',
      accessLevel: doc.accessLevel || 'STREAM_ONLY',
    });
    setVersionModalOpen(true);
  };

  const handleVersionSubmit = async (values) => {
    if (!versioningDoc?._id) return;
    if (!versionFile) {
      message.warning('Vui lòng chọn tệp PDF phiên bản mới');
      return;
    }

    setUploadingVersion(true);
    try {
      const formData = new FormData();
      formData.append('file', versionFile);
      if (values.versionNote?.trim()) {
        formData.append('versionNote', values.versionNote.trim());
      }
      if (values.title?.trim()) {
        formData.append('title', values.title.trim());
      }
      if (values.accessLevel) {
        formData.append('accessLevel', values.accessLevel);
      }

      const created = await uploadNewVersion(versioningDoc._id, formData);
      message.success(
        `Đã tải lên phiên bản mới v${created?.versionNumber || (versioningDoc.versionNumber || 1) + 1}! Hệ thống đang lập chỉ mục AI.`
      );
      setVersionModalOpen(false);
      setVersioningDoc(null);
      setVersionFile(null);
      versionForm.resetFields();
      await fetchDocs();
      if (created?._id) {
        navigate(`/digital/${created._id}`);
      }
    } catch (err) {
      if (err.errorCode === 'VERSION_CONFLICT') {
        setVersionModalOpen(false);
        setVersioningDoc(null);
        setVersionFile(null);
        await fetchDocs();
      }
      message.error(err.message || 'Không thể tải lên phiên bản mới');
    } finally {
      setUploadingVersion(false);
    }
  };

  // Access Audit Log handlers
  const openAuditModal = async (doc) => {
    setAuditDoc(doc);
    setAuditLogs([]);
    setAuditModalOpen(true);
    setLoadingAudit(true);
    try {
      const items = await getDocumentAccessLogs(doc._id);
      setAuditLogs(Array.isArray(items) ? items : []);
    } catch (err) {
      message.error(err.message || 'Không thể tải nhật ký truy cập tài liệu');
    } finally {
      setLoadingAudit(false);
    }
  };

  // Multi-Document AI Compare handlers
  const openCompareModal = async () => {
    setCompareError('');
    setReadyCompareDocs([]);
    setCompareDocIds([]);
    setCompareResult(null);
    setCompareModalOpen(true);
    try {
      // Fetch a fresh list, including pages outside the current catalog filter.
      const available = [];
      for (let pageNumber = 1; ; pageNumber += 1) {
        const data = await listDigitalDocs({ limit: 100, page: pageNumber });
        const items = data?.items || [];
        available.push(...items.filter(d => d.ingestionStatus === 'READY' && !d.isRevoked && !d.isArchived && !d.loanSummary?.locked));
        if (!items.length || pageNumber * 100 >= (data.total || 0)) break;
      }
      setReadyCompareDocs(available);
    } catch (err) {
      setCompareError(err.message || 'Không thể kiểm tra quyền đọc tài liệu. Vui lòng thử lại.');
    }
  };

  const handleRunCompare = async () => {
    if (compareDocIds.length < 2 || compareDocIds.length > 4) {
      message.warning('Vui lòng chọn từ 2 đến 4 tài liệu đã xử lý xong để đối chiếu');
      return;
    }
    const cleanTopic = compareTopic.trim();
    if (cleanTopic.length < 2) {
      message.warning('Vui lòng nhập chủ đề hoặc câu hỏi cần đối chiếu');
      return;
    }

    setCompareError('');
    setComparing(true);
    try {
      const data = await compareDigitalDocs({
        documentIds: compareDocIds,
        topic: cleanTopic,
      });
      setCompareResult(data);
    } catch (err) {
      setCompareError(err.message || 'Không thể thực hiện đối chiếu đa tài liệu');
    } finally {
      setComparing(false);
    }
  };

  const categoryOptions = useMemo(() => {
    const list =
      facultyFilter !== 'ALL' && Array.isArray(taxonomy[facultyFilter])
        ? taxonomy[facultyFilter]
        : categories;
    return [
      { label: 'Tất cả lĩnh vực', value: 'ALL' },
      ...list.map((cat) => ({ label: cat, value: cat })),
    ];
  }, [categories, facultyFilter, taxonomy]);

  const auditColumns = useMemo(
    () => [
      {
        title: 'Hành động',
        dataIndex: 'action',
        key: 'action',
        width: 150,
        render: (action) => {
          const meta = AUDIT_ACTION_META[action] || { label: 'Hoạt động khác', color: 'default' };
          return (
            <Tag color={meta.color} className="m-0!">
              {meta.label}
            </Tag>
          );
        },
      },
      {
        title: 'Người thực hiện',
        dataIndex: 'actorId',
        key: 'actorId',
        render: (actor) => {
          if (!actor) {
            return <Text type="secondary">Khách / Ẩn danh</Text>;
          }
          const sub = [actor.studentCode, actor.email].filter(Boolean).join(' • ');
          return (
            <div className="min-w-0">
              <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                <span>{actor.fullName || 'Người dùng'}</span>
                {actor.role && (
                  <Tag className="m-0! text-[10px]" color="default">
                    {ROLE_LABELS[actor.role] || 'Thành viên'}
                  </Tag>
                )}
              </div>
              {sub && <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{sub}</div>}
            </div>
          );
        },
      },
      {
        title: 'Địa chỉ IP',
        dataIndex: 'ipAddress',
        key: 'ipAddress',
        width: 135,
        render: (ip) => (
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300">{ip || 'Không ghi nhận'}</span>
        ),
      },
      {
        title: 'Thời gian',
        dataIndex: 'createdAt',
        key: 'createdAt',
        width: 150,
        render: (val) => (
          <span className="text-xs text-slate-600 dark:text-slate-300">
            {val ? dayjs(val).format('DD/MM/YYYY HH:mm') : 'Chưa có'}
          </span>
        ),
      },
    ],
    []
  );

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <Title level={3} className="m-0! flex items-center gap-2">
          <FilePdfOutlined className="text-indigo-600 dark:text-indigo-400" />
          <span>Kho Tài liệu Số</span>
        </Title>

        <Space wrap>
          {user?.role === 'READER' && <Button icon={<HistoryOutlined />} onClick={() => navigate('/my-loans?type=digital')}>Tài liệu đang mượn</Button>}
          {isLoggedIn && (
            <Button
              icon={<SwapOutlined />}
              onClick={openCompareModal}
            >
              Đối chiếu Đa tài liệu (AI)
            </Button>
          )}
          {canUpload && (
            <Button
              type="primary"
              icon={<CloudUploadOutlined />}
              onClick={openUploadModal}
            >
              Tải lên PDF
            </Button>
          )}
        </Space>
      </div>

      {/* Filter Bar */}
      <Card
        className="shadow-xs border-slate-200 dark:border-slate-700 rounded-xl"
        styles={{ body: { padding: '16px' } }}
      >
        <Row gutter={[12, 12]} align="middle">
          <Col xs={24} md={6}>
            <Input
              allowClear
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Tìm tên giáo trình, tác giả, từ khóa..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </Col>
          <Col xs={24} sm={12} md={5}>
            <Select
              className="w-full"
              placeholder="Khoa / Ngành"
              value={facultyFilter}
              onChange={(v) => {
                const nextFac = v || 'ALL';
                setFacultyFilter(nextFac);
                setPage(1);
                if (
                  nextFac !== 'ALL' &&
                  Array.isArray(taxonomy[nextFac]) &&
                  !taxonomy[nextFac].includes(categoryFilter)
                ) {
                  setCategoryFilter('ALL');
                }
              }}
              options={[
                { value: 'ALL', label: 'Tất cả Khoa / Ngành' },
                ...faculties.map((f) => ({ value: f, label: f })),
              ]}
            />
          </Col>
          <Col xs={24} sm={12} md={5}>
            <Select
              showSearch
              className="w-full"
              placeholder="Lĩnh vực / Danh mục"
              value={categoryFilter}
              onChange={(v) => {
                setCategoryFilter(v || 'ALL');
                setPage(1);
              }}
              options={categoryOptions}
            />
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              className="w-full"
              placeholder="Loại tài liệu"
              value={docTypeFilter}
              onChange={(v) => {
                setDocTypeFilter(v || 'ALL');
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả loại tài liệu' },
                ...Object.entries(DOC_TYPE_META).map(([value, meta]) => ({
                  value,
                  label: meta.label,
                })),
              ]}
            />
          </Col>
          <Col xs={24} sm={12} md={4}>
            <Select
              className="w-full"
              placeholder="Quyền truy cập"
              value={accessLevelFilter}
              onChange={(v) => {
                setAccessLevelFilter(v || 'ALL');
                setPage(1);
              }}
              options={[
                { value: 'ALL', label: 'Tất cả quyền truy cập' },
                ...Object.entries(ACCESS_LEVEL_META).map(([value, meta]) => ({
                  value,
                  label: meta.label,
                })),
              ]}
            />
          </Col>
        </Row>

        {isStaff && (
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Bộ lọc quản trị kho số
            </span>
            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-slate-700 dark:text-slate-200">
              <Switch
                size="small"
                checked={showArchivedRevoked}
                onChange={(checked) => {
                  setShowArchivedRevoked(checked);
                  setPage(1);
                }}
              />
              <span>Hiện bản cũ / thu hồi</span>
            </label>
          </div>
        )}
      </Card>

      {/* Documents List */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center">
          <Spin size="large" tip="Đang tải kho tài liệu số..." />
        </div>
      ) : docs.length === 0 ? (
        <Card className="rounded-xl border-slate-200 dark:border-slate-700">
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
              label: 'Chế độ khác',
              color: 'default',
              icon: null,
            };
            const ingestMeta = INGESTION_STATUS_META[doc.ingestionStatus] || {
              label: 'Đang xử lý',
              color: 'default',
              icon: null,
            };
            const avail = doc.availabilitySummary;
            const authorsText =
              Array.isArray(doc.authors) && doc.authors.length > 0
                ? doc.authors.join(', ')
                : 'Tác giả chưa cập nhật';
            const accessText = doc.loanSummary ? 'Mượn có thời hạn' : accessMeta.label;

            const canManageDoc = isStaff && !doc.isPrivate;
            const versionNum = Number(doc.versionNumber) || 1;
            const pubMetaParts = [
              doc.publisher ? `NXB: ${doc.publisher}` : null,
              doc.isbn ? `ISBN: ${doc.isbn}` : null,
            ].filter(Boolean);

            return (
              <Col xs={24} md={12} xl={8} key={doc._id}>
                <Card
                  hoverable
                  className={`h-full flex flex-col justify-between rounded-xl border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-500 shadow-xs transition-all ${
                    doc.isRevoked ? 'border-rose-200 dark:border-rose-800/80 opacity-90' : ''
                  }`}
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
                    {/* Thumbnail cover + primary/status badges */}
                    <div className="flex items-start gap-3.5">
                      <Link to={`/digital/${doc._id}`} className="shrink-0">
                        <BookCoverArt
                          variant="thumbnail"
                          title={doc.title}
                          authors={doc.authors}
                          category={doc.category}
                          coverUrl={doc.coverUrl || doc.linkedBook?.coverUrl || ''}
                          docType={doc.docType}
                          publishYear={doc.publishYear}
                        />
                      </Link>

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                          <span className="sl-category-pill">{typeMeta.label}</span>
                          {doc.ingestionStatus !== 'READY' && (
                            <Tag color={ingestMeta.color} icon={ingestMeta.icon} className="m-0!">
                              {ingestMeta.label}
                            </Tag>
                          )}

                          {versionNum > 1 && (
                            <Tag color="geekblue" className="m-0!">
                              v{versionNum}
                            </Tag>
                          )}
                          {doc.isPrivate && (
                            <Tag color="purple" className="m-0!">
                              Tài liệu của tôi
                            </Tag>
                          )}
                          {doc.isLatestVersion === false && (
                            <Tag color="default" className="m-0!">
                              Bản cũ
                            </Tag>
                          )}
                          {doc.isRevoked && (
                            <Tooltip title={doc.revokedReason || 'Tài liệu đã bị thu hồi quyền truy cập'}>
                              <Tag color="red" className="m-0!">
                                Đã thu hồi
                              </Tag>
                            </Tooltip>
                          )}
                          {doc.qualityDiagnostics?.isLikelyScannedPdf && (
                            <Tooltip
                              title={
                                doc.qualityDiagnostics?.warningMessage ||
                                'PDF có mật độ chữ thấp (khả năng là bản scan ảnh)'
                              }
                            >
                              <Tag color="gold" className="m-0!">
                                PDF scan (ít chữ)
                              </Tag>
                            </Tooltip>
                          )}
                        </div>

                        <Tooltip title={doc.title} mouseEnterDelay={0.5}>
                          <Link
                            to={`/digital/${doc._id}`}
                            className="text-[15px] leading-[1.35] font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 line-clamp-2 min-h-[2.6rem] block"
                          >
                            {doc.title}
                          </Link>
                        </Tooltip>

                        <div
                          className="text-xs text-slate-600 dark:text-slate-400 truncate mt-1"
                          title={authorsText}
                        >
                          {authorsText}
                          {doc.publishYear ? ` • ${doc.publishYear}` : ''}
                        </div>

                        {pubMetaParts.length > 0 && (
                          <div
                            className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5"
                            title={pubMetaParts.join(' • ')}
                          >
                            {pubMetaParts.join(' • ')}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Clean single metadata line */}
                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-700/80 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {doc.category}
                      </span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>{doc.pageCount || 0} trang PDF</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span>{doc.viewCount || 0} lượt đọc</span>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          doc.accessLevel === 'PUBLIC_PREVIEW'
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-600 dark:text-slate-300'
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
                            ? 'bg-emerald-50/60 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-200'
                            : 'bg-amber-50/60 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium flex items-center gap-1.5">
                            <BookOutlined />
                            {avail.availableCopies > 0
                              ? `Bản giấy: Còn ${avail.availableCopies}/${avail.totalCopies} cuốn`
                              : `Bản giấy: Hết bản (0/${avail.totalCopies})`}
                          </span>
                          {(!user || user.role === 'READER') && (
                            <Link
                              to={`/books/${avail.bookTitleId}`}
                              className="text-sky-700 dark:text-sky-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:underline font-medium shrink-0"
                            >
                              Xem bản giấy
                            </Link>
                          )}
                        </div>
                        {avail.shelfLocationLabel && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                            <EnvironmentOutlined className="text-indigo-600 dark:text-indigo-400" />
                            <span>{avail.shelfLocationLabel}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <LoanLabel doc={doc} />
                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-700/80 flex items-center gap-2">
                      <Button type={doc.loanSummary?.locked ? 'default' : 'primary'} icon={<ReadOutlined />} className="flex-1"
                        onClick={() => navigate('/digital/' + doc._id)}>
                        {doc.loanSummary?.locked ? 'Xem trước' : doc.loanSummary?.mine ? 'Đọc tiếp' : 'Đọc trực tuyến'}
                      </Button>
                      {doc.loanSummary?.locked && user?.role === 'READER' &&
                        <BorrowButton doc={doc} onSuccess={() => navigate('/digital/' + doc._id)} onRefresh={fetchDocs} />}
                      {doc.loanSummary?.mine && <ReturnButton docId={doc._id} loanId={doc.loanSummary.mine._id} cooldown={doc.loanSummary.cooldownHours} onChange={fetchDocs} />}
                    </div>

                    {canManageDoc && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-700/70 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Quản trị tài liệu
                        </span>
                        <Space size={6}>
                          <Tooltip title="Sửa / Phân quyền & Thu hồi">
                            <Button
                              size="small"
                              icon={<EditOutlined />}
                              onClick={() => openEditModal(doc)}
                            />
                          </Tooltip>
                          <Tooltip title={`Tải phiên bản mới (v${versionNum + 1})`}>
                            <Button
                              size="small"
                              icon={<HistoryOutlined />}
                              disabled={doc.isArchived || doc.isLatestVersion === false}
                              onClick={() => openVersionModal(doc)}
                            />
                          </Tooltip>
                          {isStaff && (
                            <Tooltip title="Nhật ký truy cập">
                              <Button
                                size="small"
                                icon={<AuditOutlined />}
                                onClick={() => openAuditModal(doc)}
                              />
                            </Tooltip>
                          )}
                        </Space>
                      </div>
                    )}
                  </div>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      {!loading && totalDocs > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <Text type="secondary" className="text-xs">
            Hiển thị {docs.length} / {totalDocs} tài liệu số
          </Text>
          <Pagination
            current={page}
            pageSize={PAGE_SIZE}
            total={totalDocs}
            onChange={(nextPage) => {
              setPage(nextPage);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            showSizeChanger={false}
            hideOnSinglePage
          />
        </div>
      )}

      {/* Upload Modal */}
      <Modal
        open={uploadModalOpen}
        onCancel={() => !uploading && setUploadModalOpen(false)}
        title={
          <Space>
            <CloudUploadOutlined className="text-indigo-600 dark:text-indigo-400" />
            <span>Tải lên Tài liệu Số (PDF)</span>
          </Space>
        }
        footer={null}
        width={700}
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
            language: 'vi',
            allowedRoles: [],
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
                label="Lĩnh vực / Danh mục"
                rules={[{ required: true, message: 'Vui lòng nhập danh mục' }]}
              >
                <Input placeholder="Khoa học Máy tính" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="isbn" label="ISBN (tùy chọn)">
                <Input placeholder="978-604-..." />
              </Form.Item>
            </Col>
            <Col xs={24} sm={9}>
              <Form.Item name="publisher" label="Nhà xuất bản (tùy chọn)">
                <Input placeholder="NXB ĐHQG TP.HCM" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={7}>
              <Form.Item name="language" label="Ngôn ngữ">
                <Select allowClear placeholder="Chọn ngôn ngữ" options={LANGUAGE_OPTIONS} />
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
            {isStaff && <Col xs={24} sm={10}>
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
            </Col>}
          </Row>

          {isStudentUploader ? (
            <Alert type="info" showIcon message="Tài liệu cá nhân chỉ hiển thị trong kho của bạn." />
          ) : (
            <>
              <Row gutter={12}>
                <Col xs={24} sm={14}>
                  <Form.Item
                    name="allowedRoles"
                    label="Giới hạn vai trò được xem (tùy chọn)"
                    tooltip="Để trống nếu cho phép tất cả vai trò truy cập theo chính sách bản quyền"
                  >
                    <Select
                      mode="multiple"
                      allowClear
                      placeholder="Mặc định: Tất cả vai trò"
                      options={ROLE_OPTIONS}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={10}>
                  <Form.Item
                    name="availableUntil"
                    label="Hạn khả dụng (tùy chọn)"
                    tooltip="Sau thời điểm này tài liệu sẽ tạm ẩn khỏi độc giả thông thường"
                  >
                    <Input type="datetime-local" />
                  </Form.Item>
                </Col>
              </Row>

              <LoanPolicyFields />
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

            </>
          )}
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

      {/* Edit / Permissions & Revoke Modal */}
      <Modal
        open={editModalOpen}
        onCancel={() => !savingEdit && setEditModalOpen(false)}
        title={
          <Space>
            <EditOutlined className="text-indigo-600 dark:text-indigo-400" />
            <span>Sửa thông tin, Phân quyền & Thu hồi</span>
          </Space>
        }
        footer={null}
        width={640}
        destroyOnClose
      >
        <Form form={editForm} layout="vertical" onFinish={handleEditSubmit}>
          <Form.Item
            name="title"
            label="Tiêu đề tài liệu"
            rules={[{ required: true, message: 'Vui lòng nhập tiêu đề' }]}
          >
            <Input placeholder="Tiêu đề tài liệu" />
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} sm={8}>
              <Form.Item name="isbn" label="ISBN">
                <Input placeholder="978-604-..." />
              </Form.Item>
            </Col>
            <Col xs={24} sm={9}>
              <Form.Item name="publisher" label="Nhà xuất bản">
                <Input placeholder="NXB ĐHQG TP.HCM" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={7}>
              <Form.Item name="language" label="Ngôn ngữ">
                <Select allowClear placeholder="Ngôn ngữ" options={LANGUAGE_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={16}>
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
          </Row>

          <Row gutter={12}>
            <Col xs={24} sm={14}>
              <Form.Item
                name="allowedRoles"
                label="Vai trò được phép truy cập"
                tooltip="Để trống = cho phép tất cả vai trò"
              >
                <Select
                  mode="multiple"
                  allowClear
                  placeholder="Mặc định: Tất cả vai trò"
                  options={ROLE_OPTIONS}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={10}>
              <Form.Item
                name="availableUntil"
                label="Hạn khả dụng"
                tooltip="Xóa trắng nếu muốn bỏ giới hạn thời gian"
              >
                <Input type="datetime-local" />
              </Form.Item>
            </Col>
          </Row>

          {!editingDoc?.isArchived && editingDoc?.isLatestVersion !== false && <LoanPolicyFields />}
          <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/50 dark:bg-rose-950/30 p-3.5 mb-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-rose-900 dark:text-rose-200">
                  Thu hồi quyền truy cập tài liệu
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  Khi bật, độc giả sẽ không thể xem tài liệu này
                </div>
              </div>
              <Form.Item name="isRevoked" valuePropName="checked" className="m-0!">
                <Switch />
              </Form.Item>
            </div>

            {editIsRevoked && (
              <Form.Item
                name="revokedReason"
                label="Lý do thu hồi"
                className="mb-0! pt-1"
              >
                <Input.TextArea
                  rows={2}
                  placeholder="Ví dụ: Hết bản quyền xuất bản, chờ cập nhật tái bản mới..."
                />
              </Form.Item>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button onClick={() => setEditModalOpen(false)} disabled={savingEdit}>
              Hủy
            </Button>
            <Button type="primary" htmlType="submit" loading={savingEdit} icon={<EditOutlined />}>
              Lưu thay đổi
            </Button>
          </div>
        </Form>
      </Modal>

      {/* New Version (v+1) Modal */}
      <Modal
        open={versionModalOpen}
        onCancel={() => !uploadingVersion && setVersionModalOpen(false)}
        title={
          <Space>
            <HistoryOutlined className="text-indigo-600 dark:text-indigo-400" />
            <span>
              Tải phiên bản mới (v{(Number(versioningDoc?.versionNumber) || 1) + 1})
            </span>
          </Space>
        }
        footer={null}
        width={600}
        destroyOnClose
      >
        {versioningDoc && (
          <Alert
            type="info"
            showIcon
            className="mb-4!"
            message={`Tài liệu gốc: ${versioningDoc.title}`}
            description={`Phiên bản hiện tại: v${Number(versioningDoc.versionNumber) || 1}. Phiên bản cũ sẽ được lưu trữ lịch sử để độc giả có thể đối chiếu khi cần.`}
          />
        )}

        <Form form={versionForm} layout="vertical" onFinish={handleVersionSubmit}>
          <Form.Item label="Tệp PDF phiên bản mới" required>
            <Dragger
              accept=".pdf,application/pdf"
              maxCount={1}
              multiple={false}
              fileList={versionFile ? [versionFile] : []}
              beforeUpload={(file) => {
                const isPdf =
                  file.type === 'application/pdf' ||
                  file.name.toLowerCase().endsWith('.pdf');
                if (!isPdf) {
                  message.error('Chỉ chấp nhận tệp định dạng .pdf');
                  return Upload.LIST_IGNORE;
                }
                setVersionFile(file);
                return false;
              }}
              onRemove={() => setVersionFile(null)}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">Nhấn hoặc kéo thả tệp PDF phiên bản mới</p>
              <p className="ant-upload-hint">
                Hệ thống sẽ tạo phiên bản v{(Number(versioningDoc?.versionNumber) || 1) + 1} và tự động lập chỉ mục AI
              </p>
            </Dragger>
          </Form.Item>

          <Form.Item
            name="versionNote"
            label="Ghi chú phiên bản (thay đổi chính)"
          >
            <Input.TextArea
              rows={2}
              placeholder="Ví dụ: Tái bản 2026 — Bổ sung chương 6 về Kubernetes & sửa lỗi trích dẫn..."
            />
          </Form.Item>

          <Row gutter={12}>
            <Col xs={24} sm={14}>
              <Form.Item name="title" label="Tiêu đề hiển thị (tùy chọn)">
                <Input placeholder="Giữ nguyên tiêu đề cũ nếu không đổi" />
              </Form.Item>
            </Col>
            <Col xs={24} sm={10}>
              <Form.Item name="accessLevel" label="Chính sách bản quyền">
                <Select
                  options={Object.entries(ACCESS_LEVEL_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>

          <div className="flex justify-end gap-2 pt-2">
            <Button onClick={() => setVersionModalOpen(false)} disabled={uploadingVersion}>
              Hủy
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              loading={uploadingVersion}
              icon={<CloudUploadOutlined />}
            >
              Tải lên phiên bản mới
            </Button>
          </div>
        </Form>
      </Modal>

      {/* Access Audit Log Modal (LIBRARIAN / ADMIN) */}
      <Modal
        open={auditModalOpen}
        onCancel={() => setAuditModalOpen(false)}
        title={
          <Space>
            <AuditOutlined className="text-indigo-600 dark:text-indigo-400" />
            <span>Nhật ký truy cập</span>
          </Space>
        }
        footer={
          <Button onClick={() => setAuditModalOpen(false)}>Đóng</Button>
        }
        width={760}
        destroyOnClose
      >
        {auditDoc && (
          <div className="mb-3 text-xs text-slate-600 dark:text-slate-300">
            Tài liệu: <strong className="text-slate-900 dark:text-slate-100">{auditDoc.title}</strong>
            {auditDoc.versionNumber ? ` (v${auditDoc.versionNumber})` : ''}
          </div>
        )}

        <Table
          rowKey={(record, idx) => record._id || `${record.action}_${record.createdAt}_${idx}`}
          columns={auditColumns}
          dataSource={auditLogs}
          loading={loadingAudit}
          size="small"
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chưa ghi nhận lượt truy cập nào cho tài liệu này"
              />
            ),
          }}
        />
      </Modal>

      {/* Multi-Document AI Compare Modal */}
      <Modal
        open={compareModalOpen}
        onCancel={() => !comparing && setCompareModalOpen(false)}
        title={
          <Space>
            <SwapOutlined className="text-indigo-600 dark:text-indigo-400" />
            <span>Đối chiếu nhiều tài liệu</span>
          </Space>
        }
        footer={null}
        width={880}
        destroyOnClose={false}
      >
        <div className="space-y-4">
          <div className="space-y-3">
            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                Chọn 2 – 4 tài liệu đã xử lý xong
              </div>
              <Select
                mode="multiple"
                allowClear
                showSearch
                maxCount={4}
                optionFilterProp="label"
                className="w-full"
                placeholder="Chọn ít nhất 2 tài liệu để AI đối chiếu..."
                value={compareDocIds}
                onChange={(vals) => {
                  setCompareDocIds(vals.slice(0, 4));
                  setCompareError('');
                }}
                options={readyCompareDocs.map((d) => ({
                  value: d._id,
                  label: `${d.title}${d.versionNumber > 1 ? ` (v${d.versionNumber})` : ''} — ${d.category}`,
                }))}
              />
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Đã chọn {compareDocIds.length}/4 tài liệu. Chỉ những tài liệu đã sẵn sàng và bạn có quyền đọc toàn văn mới xuất hiện trong danh sách.
                {user?.role === 'READER' && readyCompareDocs.length < 2 && ' Hãy mượn thêm tài liệu trong kho để có đủ hai tài liệu đối chiếu.'}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                Chủ đề / câu hỏi cần đối chiếu
              </div>
              <Input.TextArea
                rows={2}
                value={compareTopic}
                onChange={(e) => {
                  setCompareTopic(e.target.value);
                  setCompareError('');
                }}
                placeholder="Nhập chủ đề học thuật muốn so sánh giữa các tài liệu..."
                disabled={comparing}
              />
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Gợi ý nhanh:</span>
                {COMPARE_QUICK_PROMPTS.map((chip) => (
                  <Tag
                    key={chip}
                    color="geekblue"
                    className="cursor-pointer hover:opacity-85 m-0!"
                    onClick={() => setCompareTopic(chip)}
                  >
                    {chip}
                  </Tag>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {compareResult && (
                <Button
                  onClick={() => {
                    setCompareResult(null);
                    setCompareError('');
                  }}
                  disabled={comparing}
                >
                  Xóa kết quả
                </Button>
              )}
              <Button
                type="primary"
                icon={<RobotOutlined />}
                loading={comparing}
                disabled={compareDocIds.length < 2 || !compareTopic.trim()}
                onClick={handleRunCompare}
              >
                Phân tích & Đối chiếu AI
              </Button>
            </div>
          </div>

          {compareError && (
            <Alert type="error" showIcon message="Lỗi đối chiếu tài liệu" description={compareError} />
          )}

          {comparing && (
            <div className="py-10 flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
              <Spin size="large" />
              <Text type="secondary" className="text-xs">
                AI đang truy xuất ngữ cảnh từ {compareDocIds.length} tài liệu và tổng hợp đối chiếu...
              </Text>
            </div>
          )}

          {!comparing && compareResult && (
            <div className="space-y-4 max-h-[58vh] overflow-y-auto pr-1">
              <Divider className="my-2!" />

              <Tag color={compareResult.usedFallback ? 'gold' : 'cyan'}>{compareResult.usedFallback || compareResult.aiSource === 'local' ? 'Dự phòng cục bộ' : compareResult.aiSource}</Tag>
              {compareResult.synthesisMarkdown && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-4 text-sm text-slate-800 dark:text-slate-100 leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-semibold [&_p]:my-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400 mb-2 flex items-center gap-1.5">
                    <RobotOutlined />
                    <span>Tổng hợp đối chiếu: {compareResult.topic}</span>
                  </div>
                  <ReactMarkdown>{compareResult.synthesisMarkdown}</ReactMarkdown>
                </div>
              )}

              {/* Common Points & Differences */}
              {((Array.isArray(compareResult.commonPoints) && compareResult.commonPoints.length > 0) ||
                (Array.isArray(compareResult.differences) && compareResult.differences.length > 0)) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/40 p-3.5">
                    <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 mb-2">
                      Điểm tương đồng
                    </div>
                    {Array.isArray(compareResult.commonPoints) && compareResult.commonPoints.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-1 text-xs text-emerald-950 dark:text-emerald-100 m-0">
                        {compareResult.commonPoints.map((pt, idx) => (
                          <li key={idx}>{pt}</li>
                        ))}
                      </ul>
                    ) : (
                      <Text type="secondary" className="text-xs">
                        Không có điểm chung nổi bật
                      </Text>
                    )}
                  </div>

                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/40 p-3.5">
                    <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 mb-2">
                      Điểm khác biệt
                    </div>
                    {Array.isArray(compareResult.differences) && compareResult.differences.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-1 text-xs text-amber-950 dark:text-amber-100 m-0">
                        {compareResult.differences.map((diff, idx) => (
                          <li key={idx}>{diff}</li>
                        ))}
                      </ul>
                    ) : (
                      <Text type="secondary" className="text-xs">
                        Không có khác biệt đáng kể
                      </Text>
                    )}
                  </div>
                </div>
              )}

              {/* Per-document Breakdown & Clickable Citations */}
              {Array.isArray(compareResult.documentBreakdown) &&
                compareResult.documentBreakdown.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Góc nhìn từng tài liệu & Trích dẫn nguồn
                    </div>
                    {compareResult.documentBreakdown.map((item, idx) => (
                      <div
                        key={item.documentId || idx}
                        className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <FilePdfOutlined className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <span>{item.title}</span>
                          </span>
                          {item.documentId && (
                            <Button
                              size="small"
                              type="link"
                              className="p-0! h-auto! shrink-0"
                              onClick={() => {
                                setCompareModalOpen(false);
                                navigate(`/digital/${item.documentId}`);
                              }}
                            >
                              Mở tài liệu
                            </Button>
                          )}
                        </div>

                        {item.keyPerspective && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 m-0 leading-relaxed">
                            {item.keyPerspective}
                          </p>
                        )}

                        {Array.isArray(item.citations) && item.citations.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {item.citations.map((cit, cIdx) => (
                              <Tooltip
                                key={`${item.documentId}_${cit.pdfPageNumber}_${cIdx}`}
                                title={
                                  cit.quoteSnippet ||
                                  `Mở tài liệu tại trang PDF ${cit.pdfPageNumber}`
                                }
                              >
                                <Tag
                                  color="blue"
                                  className="cursor-pointer hover:opacity-85 m-0!"
                                  onClick={() => {
                                    setCompareModalOpen(false);
                                    navigate(
                                      `/digital/${item.documentId}?page=${cit.pdfPageNumber}`
                                    );
                                  }}
                                >
                                  Trang PDF {cit.pdfPageNumber}
                                  {cit.printedPageLabel &&
                                  String(cit.printedPageLabel) !== String(cit.pdfPageNumber)
                                    ? ` (tr. ${cit.printedPageLabel})`
                                    : ''}
                                </Tag>
                              </Tooltip>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
