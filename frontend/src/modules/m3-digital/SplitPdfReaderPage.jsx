import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Document } from 'react-pdf';
import dayjs from 'dayjs';
import {
  Alert,
  Button,
  Card,
  Divider,
  Empty,
  InputNumber,
  List,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  BookOutlined,
  CloseOutlined,
  CloudDownloadOutlined,
  ColumnHeightOutlined,
  CompressOutlined,
  EyeOutlined,
  FileOutlined,
  HighlightOutlined,
  LeftOutlined,
  LockOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PushpinFilled,
  PushpinOutlined,
  RightOutlined,
  RobotOutlined,
  UnlockOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import PdfPageSlot from './PdfPageSlot';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import { usePdfReaderBridge } from '../../shared/context/PdfReaderBridgeContext';
import {
  buildDownloadPdfUrl,
  buildStreamPdfUrl,
  getDigitalDoc,
  getDocumentVersions,
  getReadingProgress,
  saveReadingProgress,
} from './m3Api';

const { Text, Title } = Typography;

// Dynamically load M4 AI Reader Panel without hard-failing if M4 is absent
const m4Modules = import.meta.glob('../m4-rag-ai/AiReaderPanel.jsx', { eager: true });
const m4Module = Object.values(m4Modules)[0];
const AiReaderPanel = m4Module?.default || m4Module?.AiReaderPanel || null;

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeForMatch(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldHighlightTextItem(itemStr, quoteSnippet) {
  if (!itemStr || !quoteSnippet) return false;
  const normItem = normalizeForMatch(itemStr);
  const normQuote = normalizeForMatch(quoteSnippet);
  if (!normItem || !normQuote || normItem.length < 3) return false;

  if (normItem.length >= 6 && normQuote.includes(normItem)) {
    return true;
  }
  if (normQuote.length >= 6 && normItem.includes(normQuote)) {
    return true;
  }

  const quoteTokens = normQuote.split(' ').filter((w) => w.length >= 4);
  if (quoteTokens.length === 0) return false;
  const itemTokens = new Set(normItem.split(' ').filter((w) => w.length >= 4));
  let hits = 0;
  for (const qt of quoteTokens) {
    if (itemTokens.has(qt)) hits += 1;
  }
  return hits >= 2 || (quoteTokens.length === 1 && hits === 1 && normItem.length >= 4);
}

const ACCESS_META = {
  PUBLIC_PREVIEW: { label: 'Xem trước công khai', color: 'gold', icon: <EyeOutlined /> },
  STREAM_ONLY: { label: 'Chỉ đọc trực tuyến (Bảo mật)', color: 'volcano', icon: <LockOutlined /> },
  ALLOW_DOWNLOAD: { label: 'Cho phép tải xuống', color: 'green', icon: <UnlockOutlined /> },
};

export default function SplitPdfReaderPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, token } = useAuth();
  const { socket, joinDoc } = useSocket();
  const {
    activePdfPage,
    highlightQuote,
    clearHighlightQuote,
    setSelectedSnippet,
    clearSelectedSnippet,
    registerPdfJumpHandler,
  } = usePdfReaderBridge();

  const [doc, setDoc] = useState(null);
  const [versions, setVersions] = useState([]);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [docError, setDocError] = useState('');

  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState(1);
  const [zoomFactor, setZoomFactor] = useState(1);
  const [scrollMode, setScrollMode] = useState('continuous'); // 'continuous' | 'single'
  const [containerWidth, setContainerWidth] = useState(720);
  const [pageAspectRatio, setPageAspectRatio] = useState(1.294);
  const [tocOpen, setTocOpen] = useState(true);

  const [bookmarks, setBookmarks] = useState([]);
  const [highlights, setHighlights] = useState([]);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [saveState, setSaveState] = useState('idle'); // 'idle' | 'saving' | 'saved'

  const [previewOnlyMode, setPreviewOnlyMode] = useState(false);
  const [watermarkTime, setWatermarkTime] = useState(() => dayjs().format('YYYY-MM-DD HH:mm'));

  // Floating selection button state
  const [selectionPopup, setSelectionPopup] = useState(null);

  const pdfScrollRef = useRef(null);
  const pageBoxRef = useRef(null);
  const pageSlotRefs = useRef(new Map());
  const programmaticScrollUntilRef = useRef(0);
  const numPagesRef = useRef(0);
  const lastSavedPageRef = useRef(1);
  const currentPageRef = useRef(1);

  useEffect(() => {
    numPagesRef.current = numPages;
  }, [numPages]);

  useEffect(() => {
    currentPageRef.current = currentPage;
    setPageInput(currentPage);
  }, [currentPage]);

  // Clear bridge state on unmount or document switch
  useEffect(() => {
    return () => {
      clearSelectedSnippet();
      clearHighlightQuote();
    };
  }, [id, clearSelectedSnippet, clearHighlightQuote]);

  // Update live watermark minute timestamp every 30s
  useEffect(() => {
    const timer = setInterval(() => {
      setWatermarkTime(dayjs().format('YYYY-MM-DD HH:mm'));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const pageParam = searchParams.get('page');

  const fetchDocAndProgress = useCallback(async () => {
    setLoadingDoc(true);
    setDocError('');
    setNumPages(0);
    setProgressLoaded(false);
    try {
      const [docData, progressData, versionsData] = await Promise.all([
        getDigitalDoc(id),
        token ? getReadingProgress(id).catch(() => null) : Promise.resolve(null),
        getDocumentVersions(id).catch(() => []),
      ]);
      setDoc(docData);
      setVersions(Array.isArray(versionsData) ? versionsData : []);

      const parsedQueryPage = pageParam !== null ? Number(pageParam) : NaN;
      const validQueryPage =
        Number.isInteger(parsedQueryPage) && parsedQueryPage >= 1 ? parsedQueryPage : null;
      const progressPage = progressData ? Math.max(1, Number(progressData.lastReadPage) || 1) : 1;
      const startPage = validQueryPage || progressPage;

      setCurrentPage(startPage);
      currentPageRef.current = startPage;
      lastSavedPageRef.current = startPage;

      if (progressData) {
        setBookmarks(Array.isArray(progressData.bookmarks) ? progressData.bookmarks : []);
        setHighlights(Array.isArray(progressData.highlights) ? progressData.highlights : []);
      } else {
        setBookmarks([]);
        setHighlights([]);
      }
      setProgressLoaded(true);
    } catch (err) {
      setDocError(err.message || 'Không thể tải thông tin tài liệu PDF');
    } finally {
      setLoadingDoc(false);
    }
  }, [id, token, pageParam]);

  useEffect(() => {
    fetchDocAndProgress();
  }, [fetchDocAndProgress]);

  // Join doc socket room for live ingestion/chapter updates
  useEffect(() => {
    if (!id) return undefined;
    joinDoc(id);
    if (!socket) return undefined;

    const handleIngestionUpdate = async (payload) => {
      if (String(payload?.documentId) !== String(id)) return;
      try {
        const refreshed = await getDigitalDoc(id);
        setDoc(refreshed);
      } catch (err) {
        // ignore
      }
    };

    socket.on('doc:ingestion_updated', handleIngestionUpdate);
    return () => {
      socket.off('doc:ingestion_updated', handleIngestionUpdate);
    };
  }, [id, socket, joinDoc]);

  // Observe PDF viewport width so default zoom fits cleanly inside the reader pane
  useEffect(() => {
    const el = pdfScrollRef.current;
    if (!el) return undefined;
    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loadingDoc, tocOpen]);

  const registerSlotRef = useCallback((pageNum, el) => {
    if (el) {
      pageSlotRefs.current.set(pageNum, el);
    } else {
      pageSlotRefs.current.delete(pageNum);
    }
  }, []);

  const scrollToPageSlot = useCallback((targetPage, behavior = 'smooth') => {
    if (scrollMode === 'single') {
      if (pdfScrollRef.current) {
        pdfScrollRef.current.scrollTo({ top: 0, behavior });
      }
      return;
    }
    programmaticScrollUntilRef.current = Date.now() + 800;
    requestAnimationFrame(() => {
      const slotEl = pageSlotRefs.current.get(Number(targetPage));
      if (slotEl) {
        slotEl.scrollIntoView({ behavior, block: 'start' });
      } else {
        requestAnimationFrame(() => {
          const retryEl = pageSlotRefs.current.get(Number(targetPage));
          if (retryEl) {
            retryEl.scrollIntoView({ behavior, block: 'start' });
          }
        });
      }
    });
  }, [scrollMode]);

  // Register PdfReaderBridge jump handler for M4 citations & quiz links
  useEffect(() => {
    return registerPdfJumpHandler((pdfPageNumber) => {
      const maxP = numPagesRef.current || Number(pdfPageNumber) || 1;
      const target = Math.max(1, Math.min(Number(pdfPageNumber) || 1, maxP));
      setCurrentPage(target);
      setSelectionPopup(null);
      scrollToPageSlot(target, 'smooth');
    });
  }, [registerPdfJumpHandler, scrollToPageSlot]);

  // Debounced auto-save lastReadPage every 6 seconds
  useEffect(() => {
    if (!progressLoaded || !token || !id) return undefined;
    if (currentPage === lastSavedPageRef.current) return undefined;

    const timer = setTimeout(async () => {
      setSaveState('saving');
      try {
        await saveReadingProgress(id, { lastReadPage: currentPage });
        lastSavedPageRef.current = currentPage;
        setSaveState('saved');
      } catch (err) {
        setSaveState('idle');
      }
    }, 6000);

    return () => clearTimeout(timer);
  }, [currentPage, progressLoaded, token, id]);

  // Flush unsaved lastReadPage when leaving page
  useEffect(() => {
    return () => {
      if (token && id && currentPageRef.current !== lastSavedPageRef.current) {
        saveReadingProgress(id, { lastReadPage: currentPageRef.current }).catch(() => {});
      }
    };
  }, [id, token]);

  // Enforce STREAM_ONLY print / save keyboard shortcut guard
  const isStreamOnly = doc?.accessLevel === 'STREAM_ONLY';
  useEffect(() => {
    if (!isStreamOnly) return undefined;
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && ['p', 's'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        message.warning('Tài liệu này ở chế độ STREAM_ONLY, không cho phép in hoặc lưu tệp');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isStreamOnly]);

  const pdfFileConfig = useMemo(() => {
    if (!id) return null;
    const url = buildStreamPdfUrl(id, token, previewOnlyMode);
    return { url };
  }, [id, token, previewOnlyMode]);

  const goToPage = useCallback(
    (targetPage) => {
      const maxP = numPages || doc?.pageCount || 1;
      const clamped = Math.max(1, Math.min(Number(targetPage) || 1, maxP));
      setCurrentPage(clamped);
      setSelectionPopup(null);
      scrollToPageSlot(clamped, 'smooth');
    },
    [numPages, doc?.pageCount, scrollToPageSlot]
  );

  // Sync currentPage smoothly as user scrolls in continuous mode
  const handleContainerScroll = useCallback(() => {
    if (scrollMode !== 'continuous') return;
    if (Date.now() < programmaticScrollUntilRef.current) return;
    const container = pdfScrollRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const probeY = containerRect.top + containerRect.height * 0.35;
    let bestPage = currentPageRef.current;
    let bestDist = Infinity;

    for (const [pageNum, slotEl] of pageSlotRefs.current.entries()) {
      const rect = slotEl.getBoundingClientRect();
      if (rect.top <= probeY && rect.bottom >= probeY) {
        bestPage = pageNum;
        bestDist = 0;
        break;
      }
      const dist = Math.min(Math.abs(rect.top - probeY), Math.abs(rect.bottom - probeY));
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = pageNum;
      }
    }

    if (bestPage !== currentPageRef.current) {
      setCurrentPage(bestPage);
    }
  }, [scrollMode]);

  const isCurrentBookmarked = useMemo(
    () => bookmarks.some((b) => Number(b.pdfPageNumber) === Number(currentPage)),
    [bookmarks, currentPage]
  );

  const handleToggleBookmark = async () => {
    if (!token) {
      message.info('Vui lòng đăng nhập để lưu đánh dấu trang');
      return;
    }

    let nextBookmarks;
    if (isCurrentBookmarked) {
      nextBookmarks = bookmarks.filter((b) => Number(b.pdfPageNumber) !== Number(currentPage));
    } else {
      const matchingChapter = (doc?.chapters || []).find(
        (ch) => currentPage >= ch.pdfPageStart && currentPage <= ch.pdfPageEnd
      );
      nextBookmarks = [
        ...bookmarks,
        {
          pdfPageNumber: currentPage,
          label: matchingChapter ? `${matchingChapter.title} (Trang ${currentPage})` : `Trang ${currentPage}`,
          createdAt: new Date().toISOString(),
        },
      ].sort((a, b) => a.pdfPageNumber - b.pdfPageNumber);
    }

    setBookmarks(nextBookmarks);
    setSaveState('saving');
    try {
      await saveReadingProgress(id, {
        lastReadPage: currentPage,
        bookmarks: nextBookmarks,
      });
      lastSavedPageRef.current = currentPage;
      setSaveState('saved');
      message.success(
        isCurrentBookmarked ? `Đã bỏ đánh dấu trang ${currentPage}` : `Đã đánh dấu trang ${currentPage}`
      );
    } catch (err) {
      message.error(err.message || 'Không thể lưu đánh dấu trang');
      setSaveState('idle');
    }
  };

  // Custom text renderer for M4 citation quote highlighting
  const createTextRendererForPage = useCallback(
    (pageNum) =>
      ({ str }) => {
        const escaped = escapeHtml(str);
        if (!highlightQuote || Number(pageNum) !== Number(activePdfPage)) {
          return escaped;
        }
        if (shouldHighlightTextItem(str, highlightQuote)) {
          return `<mark data-smartlib-highlight="true" style="background-color: rgba(250, 204, 21, 0.55); color: transparent; border-radius: 2px; padding: 1px 0;">${escaped}</mark>`;
        }
        return escaped;
      },
    [highlightQuote, activePdfPage]
  );

  const handleRenderTextLayerSuccess = useCallback(
    (pageNum) => {
      if (!highlightQuote || Number(pageNum) !== Number(activePdfPage)) return;
      const slotEl = pageSlotRefs.current.get(Number(pageNum)) || pageBoxRef.current;
      if (!slotEl) return;
      const markEl = slotEl.querySelector('mark[data-smartlib-highlight="true"]');
      if (markEl) {
        markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    [highlightQuote, activePdfPage]
  );

  // Listen to mouseup text selection inside any rendered PDF page slot
  const handlePdfMouseUp = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      setSelectionPopup(null);
      return;
    }

    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 4) {
      setSelectionPopup(null);
      return;
    }

    const box = pageBoxRef.current;
    if (!box || selection.rangeCount === 0) {
      return;
    }

    const range = selection.getRangeAt(0);
    if (!box.contains(range.commonAncestorContainer)) {
      return;
    }

    const anchorEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    const slotEl = anchorEl?.closest?.('[data-pdf-page]');
    const slotPageNum = slotEl ? Number(slotEl.getAttribute('data-pdf-page')) : currentPage;
    const targetBox = slotEl || box;

    const rangeRect = range.getBoundingClientRect();
    const targetRect = targetBox.getBoundingClientRect();
    const top = Math.max(8, rangeRect.top - targetRect.top - 42);
    const left = Math.max(
      12,
      Math.min(
        rangeRect.left - targetRect.left + rangeRect.width / 2 - 105,
        Math.max(12, targetRect.width - 230)
      )
    );

    setSelectionPopup({
      text: text.slice(0, 1200),
      pageNumber: slotPageNum || currentPage,
      top,
      left,
    });
  }, [currentPage]);

  const handleExplainSelectionClick = () => {
    if (!selectionPopup) return;
    setSelectedSnippet({
      pageNumber: selectionPopup.pageNumber,
      text: selectionPopup.text,
    });
    setSelectionPopup(null);
    window.getSelection()?.removeAllRanges();
    message.success(`Đã gửi đoạn văn trang ${selectionPopup.pageNumber} sang Trợ lý AI`);
  };

  const watermarkText = useMemo(() => {
    const fullName = user?.fullName || 'Độc giả SmartLib';
    const studentCode = user?.studentCode || user?.email || 'AUTH';
    return `${fullName} - ${studentCode} - ${watermarkTime}`;
  }, [user, watermarkTime]);

  const totalDisplayPages = numPages || doc?.pageCount || 1;
  const visiblePagesList = useMemo(() => {
    if (scrollMode === 'single') {
      return [Math.min(currentPage, totalDisplayPages)];
    }
    return Array.from({ length: totalDisplayPages }, (_, i) => i + 1);
  }, [scrollMode, currentPage, totalDisplayPages]);

  if (loadingDoc) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center">
        <Spin size="large" tip="Đang mở trình đọc PDF & Trợ lý AI..." />
      </div>
    );
  }

  if (docError || !doc) {
    return (
      <div className="max-w-3xl mx-auto py-10">
        <Alert
          type="error"
          showIcon
          message="Không thể mở tài liệu số"
          description={docError || 'Tài liệu không tồn tại'}
          action={
            <Button type="primary" onClick={() => navigate('/digital')}>
              Quay lại kho tài liệu
            </Button>
          }
        />
      </div>
    );
  }

  const accessMeta = ACCESS_META[doc.accessLevel] || {
    label: doc.accessLevel,
    color: 'default',
    icon: null,
  };
  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const avail = doc.availabilitySummary;
  const latestVersion = versions.find(
    (v) => v.isLatestVersion && String(v._id) !== String(doc._id)
  );

  const baseFitWidth = Math.max(300, containerWidth - 36);
  const effectivePageWidth = Math.round(baseFitWidth * zoomFactor);
  const estimatedPageHeight = Math.round(effectivePageWidth * pageAspectRatio);

  const tocTabs = [
    {
      key: 'toc',
      label: `Mục lục (${chapters.length})`,
      children:
        chapters.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              doc.ingestionStatus === 'PROCESSING' || doc.ingestionStatus === 'PENDING'
                ? 'AI đang bóc tách mục lục tự động...'
                : 'Tài liệu chưa có mục lục chương'
            }
          />
        ) : (
          <List
            size="small"
            dataSource={chapters}
            renderItem={(ch) => {
              const isActive = currentPage >= ch.pdfPageStart && currentPage <= ch.pdfPageEnd;
              return (
                <List.Item
                  className={`cursor-pointer rounded-lg px-2.5! py-2! transition ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-700/70'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                  }`}
                  onClick={() => goToPage(ch.pdfPageStart)}
                >
                  <div className="w-full">
                    <div
                      className={`text-xs font-medium line-clamp-2 ${
                        isActive
                          ? 'text-indigo-700 dark:text-indigo-200'
                          : 'text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {ch.title}
                    </div>
                    <Text type="secondary" className="text-[11px]">
                      Trang PDF {ch.pdfPageStart} – {ch.pdfPageEnd}
                    </Text>
                  </div>
                </List.Item>
              );
            }}
          />
        ),
    },
    {
      key: 'bookmarks',
      label: `Đánh dấu (${bookmarks.length})`,
      children:
        bookmarks.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="Chưa có trang nào được đánh dấu"
          />
        ) : (
          <List
            size="small"
            dataSource={bookmarks}
            renderItem={(bm) => (
              <List.Item
                className="cursor-pointer rounded-lg px-2.5! py-2! hover:bg-slate-50 dark:hover:bg-slate-700/50"
                onClick={() => goToPage(bm.pdfPageNumber)}
              >
                <div className="flex items-center justify-between w-full gap-2">
                  <Space size={6}>
                    <PushpinFilled className="text-amber-500 text-xs" />
                    <Text className="text-xs font-medium">
                      {bm.label || `Trang ${bm.pdfPageNumber}`}
                    </Text>
                  </Space>
                  <Tag className="m-0! text-[10px]">Tr. {bm.pdfPageNumber}</Tag>
                </div>
              </List.Item>
            )}
          />
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-3 h-[calc(100vh-116px)] min-h-[540px]">
      {isStreamOnly && (
        <style>{`
          @media print {
            .smartlib-stream-protected {
              display: none !important;
            }
          }
        `}</style>
      )}

      {/* Top Reader Header Bar (compact single-row) */}
      <Card
        className="border-slate-200 dark:border-slate-700 rounded-xl shadow-xs shrink-0"
        styles={{ body: { padding: '8px 14px' } }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Button
              size="small"
              icon={<ArrowLeftOutlined />}
              onClick={() => navigate('/digital')}
              className="shrink-0"
            >
              Kho số
            </Button>
            <Title level={5} className="m-0! truncate" title={doc.title}>
              {doc.title}
            </Title>
            {versions.length > 1 && (
              <Select
                size="small"
                className="w-[128px] shrink-0"
                value={String(doc._id)}
                onChange={(verId) => {
                  if (verId && String(verId) !== String(doc._id)) {
                    navigate(`/digital/${verId}`);
                  }
                }}
                options={versions.map((v) => ({
                  value: String(v._id),
                  label: `v${v.versionNumber} ${v.isLatestVersion ? '(Mới nhất)' : '(Bản cũ)'}`,
                }))}
              />
            )}
            <Tag color={accessMeta.color} icon={accessMeta.icon} className="m-0! shrink-0 hidden md:inline-flex">
              {doc.accessLevel === 'STREAM_ONLY'
                ? 'Đọc trực tuyến'
                : doc.accessLevel === 'ALLOW_DOWNLOAD'
                  ? 'Cho tải PDF'
                  : 'Xem trước'}
            </Tag>
          </div>

          <Space wrap size="small">
            {avail && (
              <Tooltip title={avail.shelfLocationLabel || 'Xem bản sách giấy'}>
                <Link to={`/books/${avail.bookTitleId}`}>
                  <Button size="small" icon={<BookOutlined />}>
                    Bản giấy ({avail.availableCopies}/{avail.totalCopies})
                  </Button>
                </Link>
              </Tooltip>
            )}

            {doc.accessLevel === 'PUBLIC_PREVIEW' && (
              <Button
                size="small"
                type={previewOnlyMode ? 'primary' : 'default'}
                onClick={() => {
                  setPreviewOnlyMode((prev) => !prev);
                  setCurrentPage(1);
                }}
              >
                {previewOnlyMode
                  ? `Xem thử (${doc.previewPageLimit || 10} tr.)`
                  : 'Xem thử khách'}
              </Button>
            )}

            {saveState === 'saving' && (
              <Tag color="blue" className="m-0!">
                Đang lưu...
              </Tag>
            )}
            {saveState === 'saved' && (
              <Tag color="green" className="m-0!">
                Đã lưu tr. {currentPage}
              </Tag>
            )}

            {doc.accessLevel === 'ALLOW_DOWNLOAD' && (
              <Button
                size="small"
                type="primary"
                ghost
                icon={<CloudDownloadOutlined />}
                href={buildDownloadPdfUrl(doc._id, token)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Tải PDF
              </Button>
            )}
          </Space>
        </div>
      </Card>

      {/* Old Version Notice Banner */}
      {doc.isLatestVersion === false && latestVersion && (
        <Alert
          key={`old-ver-${doc._id}`}
          type="info"
          showIcon
          className="shrink-0 rounded-xl py-1.5!"
          message={
            <span className="text-xs">
              Bạn đang xem phiên bản cũ (v{doc.versionNumber || 1})
              {doc.versionNote ? ` — ${doc.versionNote}` : ''}. Hiện đã có phiên bản mới hơn (v
              {latestVersion.versionNumber}).
            </span>
          }
          action={
            <Button
              size="small"
              type="primary"
              onClick={() => navigate(`/digital/${latestVersion._id}`)}
            >
              Mở bản mới nhất
            </Button>
          }
        />
      )}

      {/* Scanned PDF Quality Diagnostic Banner */}
      {doc.qualityDiagnostics?.isLikelyScannedPdf && (
        <Alert
          key={`scan-warn-${doc._id}`}
          type="warning"
          showIcon
          closable
          className="shrink-0 rounded-xl py-1.5!"
          message={
            <span className="text-xs">
              {doc.qualityDiagnostics.warningMessage ||
                'Tài liệu PDF này có mật độ văn bản thấp (khả năng là bản scan ảnh). Tính năng tìm kiếm và Trợ lý AI có thể bị hạn chế.'}
            </span>
          }
        />
      )}

      {/* Split-Screen Main Area: 70% Left PDF Viewer / 30% Right AI Assistant */}
      <div className="flex flex-col lg:flex-row gap-3 flex-1 min-h-0">
        {/* LEFT 70%: PDF Viewer */}
        <div
          className={`w-full lg:w-[70%] flex flex-col bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xs overflow-hidden min-h-[500px] ${
            isStreamOnly ? 'smartlib-stream-protected' : ''
          }`}
          onContextMenu={(e) => {
            if (isStreamOnly) e.preventDefault();
          }}
        >
          {/* PDF Toolbar */}
          <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <Space size="small">
              <Tooltip title={tocOpen ? 'Ẩn mục lục' : 'Mở mục lục & đánh dấu'}>
                <Button
                  size="small"
                  icon={tocOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
                  onClick={() => setTocOpen((prev) => !prev)}
                >
                  Mục lục
                </Button>
              </Tooltip>

              <Divider type="vertical" />

              <Button
                size="small"
                icon={<LeftOutlined />}
                disabled={currentPage <= 1}
                onClick={() => goToPage(currentPage - 1)}
              />
              <Space size={4}>
                <InputNumber
                  size="small"
                  min={1}
                  max={totalDisplayPages}
                  value={pageInput}
                  onChange={(val) => setPageInput(val)}
                  onPressEnter={() => goToPage(pageInput)}
                  onBlur={() => {
                    if (pageInput && Number(pageInput) !== currentPage) {
                      goToPage(pageInput);
                    }
                  }}
                  className="w-16!"
                />
                <Text type="secondary" className="text-xs">
                  / {totalDisplayPages}
                </Text>
              </Space>
              <Button
                size="small"
                icon={<RightOutlined />}
                disabled={currentPage >= totalDisplayPages}
                onClick={() => goToPage(currentPage + 1)}
              />
            </Space>

            <Space size="small" wrap>
              <Tooltip title="Thu nhỏ">
                <Button
                  size="small"
                  icon={<ZoomOutOutlined />}
                  disabled={zoomFactor <= 0.6}
                  onClick={() => setZoomFactor((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                />
              </Tooltip>
              <Tooltip title="Bấm để đặt lại vừa khít chiều rộng khung đọc (100%)">
                <Button
                  size="small"
                  icon={<CompressOutlined />}
                  onClick={() => setZoomFactor(1)}
                  className="min-w-[82px]"
                >
                  {zoomFactor === 1 ? 'Vừa khung' : `${Math.round(zoomFactor * 100)}%`}
                </Button>
              </Tooltip>
              <Tooltip title="Phóng to">
                <Button
                  size="small"
                  icon={<ZoomInOutlined />}
                  disabled={zoomFactor >= 2.2}
                  onClick={() => setZoomFactor((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                />
              </Tooltip>

              <Divider type="vertical" />

              <Tooltip
                title={
                  scrollMode === 'continuous'
                    ? 'Đang bật Cuộn liên tục — bấm để chuyển sang chế độ Từng trang'
                    : 'Đang ở chế độ Từng trang — bấm để bật Cuộn liên tục'
                }
              >
                <Button
                  size="small"
                  icon={scrollMode === 'continuous' ? <ColumnHeightOutlined /> : <FileOutlined />}
                  onClick={() => {
                    const nextMode = scrollMode === 'continuous' ? 'single' : 'continuous';
                    setScrollMode(nextMode);
                    if (nextMode === 'continuous') {
                      requestAnimationFrame(() => scrollToPageSlot(currentPage, 'auto'));
                    }
                  }}
                >
                  {scrollMode === 'continuous' ? 'Cuộn liên tục' : 'Từng trang'}
                </Button>
              </Tooltip>

              <Tooltip title={isCurrentBookmarked ? 'Bỏ đánh dấu trang này' : 'Đánh dấu trang này'}>
                <Button
                  size="small"
                  type={isCurrentBookmarked ? 'primary' : 'default'}
                  icon={isCurrentBookmarked ? <PushpinFilled /> : <PushpinOutlined />}
                  onClick={handleToggleBookmark}
                >
                  Đánh dấu
                </Button>
              </Tooltip>
            </Space>
          </div>

          {/* Highlight quote banner */}
          {highlightQuote && (
            <div className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/70 flex items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-2 min-w-0 text-amber-900 dark:text-amber-200">
                <HighlightOutlined className="shrink-0" />
                <span className="truncate">
                  Đang tô sáng trích dẫn (Trang {activePdfPage}): &ldquo;{highlightQuote}&rdquo;
                </span>
              </div>
              <Button
                type="text"
                size="small"
                icon={<CloseOutlined />}
                onClick={clearHighlightQuote}
              />
            </div>
          )}

          {/* Body: TOC Sidebar + PDF Canvas */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {tocOpen && (
              <div className="w-60 xl:w-64 border-r border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 overflow-y-auto shrink-0 hidden sm:block">
                <Tabs size="small" items={tocTabs} />
              </div>
            )}

            <div
              ref={pdfScrollRef}
              onScroll={handleContainerScroll}
              className="flex-1 bg-slate-200/75 dark:bg-slate-950 overflow-auto p-4"
            >
              <div
                ref={pageBoxRef}
                onMouseUp={handlePdfMouseUp}
                className="mx-auto w-fit flex flex-col gap-4"
              >
                {pdfFileConfig && (
                  <Document
                    file={pdfFileConfig}
                    onLoadSuccess={({ numPages: loadedPages }) => {
                      setNumPages(loadedPages);
                      const safeTarget = Math.max(1, Math.min(currentPageRef.current, loadedPages));
                      setCurrentPage(safeTarget);
                      currentPageRef.current = safeTarget;
                      lastSavedPageRef.current = safeTarget;
                      if (safeTarget > 1) {
                        requestAnimationFrame(() => scrollToPageSlot(safeTarget, 'auto'));
                      }
                    }}
                    onLoadError={(err) => {
                      console.error('[PDF Load Error]', err);
                      message.error('Không thể tải luồng PDF từ máy chủ');
                    }}
                    loading={
                      <div
                        style={{ width: `${effectivePageWidth}px`, height: `${estimatedPageHeight}px` }}
                        className="flex items-center justify-center bg-white dark:bg-slate-800 rounded shadow-sm mx-auto"
                      >
                        <Spin tip="Đang tải tệp PDF..." />
                      </div>
                    }
                    error={
                      <div className="w-[520px] max-w-full p-8 text-center bg-white dark:bg-slate-800 rounded shadow-sm mx-auto">
                        <Alert
                          type="error"
                          message="Lỗi hiển thị PDF"
                          description="Vui lòng kiểm tra kết nối hoặc phiên đăng nhập của bạn."
                        />
                      </div>
                    }
                  >
                    <div className="flex flex-col gap-4">
                      {visiblePagesList.map((pageNum) => {
                        const shouldRender =
                          scrollMode === 'single' ||
                          Math.abs(pageNum - currentPage) <= 3 ||
                          (activePdfPage && Number(pageNum) === Number(activePdfPage));

                        return (
                          <PdfPageSlot
                            key={pageNum}
                            pageNumber={pageNum}
                            pageWidth={effectivePageWidth}
                            estimatedHeight={estimatedPageHeight}
                            shouldRender={shouldRender}
                            isStreamOnly={isStreamOnly}
                            watermarkText={watermarkText}
                            selectionPopup={selectionPopup}
                            registerSlotRef={registerSlotRef}
                            customTextRenderer={createTextRendererForPage(pageNum)}
                            onPageLoadSuccess={(pdfPage) => {
                              if (pageNum === 1 && pdfPage?.originalWidth && pdfPage?.originalHeight) {
                                const nextRatio = pdfPage.originalHeight / pdfPage.originalWidth;
                                if (Math.abs(nextRatio - pageAspectRatio) > 0.02) {
                                  setPageAspectRatio(nextRatio);
                                }
                              }
                            }}
                            onRenderTextLayerSuccess={() => handleRenderTextLayerSuccess(pageNum)}
                            onExplainSelection={() => (
                              <Button
                                type="primary"
                                size="small"
                                icon={<RobotOutlined />}
                                onClick={handleExplainSelectionClick}
                                className="shadow-md!"
                              >
                                Giải thích AI
                              </Button>
                            )}
                          />
                        );
                      })}
                    </div>
                  </Document>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT 30%: M4 AI Assistant Panel */}
        <div className="w-full lg:w-[30%] min-w-[300px] h-full min-h-[460px] flex flex-col bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xs overflow-hidden">
          {AiReaderPanel ? (
            <AiReaderPanel doc={doc} chapters={chapters} />
          ) : (
            <div className="p-5 flex flex-col items-center justify-center h-full text-center gap-3">
              <RobotOutlined className="text-4xl text-indigo-500" />
              <Title level={5} className="m-0!">
                Trợ lý Đọc hiểu AI (M4)
              </Title>
              <Text type="secondary" className="text-xs">
                Panel AI chưa được kích hoạt hoặc đang được tích hợp. Bạn vẫn có thể đọc PDF, dùng mục lục và lưu tiến độ đọc bình thường.
              </Text>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
