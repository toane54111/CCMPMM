import { clearPageCache } from './pageCache';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  Divider,
  Empty,
  InputNumber,
  List,
  Modal,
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
  ColumnHeightOutlined,
  CompressOutlined,
  EyeOutlined,
  FileOutlined,
  FlagOutlined,
  HeartFilled,
  HeartOutlined,
  HighlightOutlined,
  LeftOutlined,
  LockOutlined,
  LoginOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PushpinFilled,
  PushpinOutlined,
  RightOutlined,
  RobotOutlined,
  StarOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import PdfPageSlot from './PdfPageSlot';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import { usePdfReaderBridge } from '../../shared/context/PdfReaderBridgeContext';
import {
  addToShelf,
  deleteShelfItem,
  lookupShelf,
} from '../../shared/api/engagementApi';
import ReviewSection from '../../shared/components/ReviewSection';
import {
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

const ACCESS_META = {
  PUBLIC_PREVIEW: { label: 'Xem trước công khai', color: 'gold', icon: <EyeOutlined /> },
  STREAM_ONLY: { label: 'Chỉ đọc trực tuyến (Bảo mật)', color: 'volcano', icon: <LockOutlined /> },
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
  const [tocOpen, setTocOpen] = useState(() => window.innerWidth >= 1200);

  const [bookmarks, setBookmarks] = useState([]);
  const [highlights, setHighlights] = useState([]);
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [saveState, setSaveState] = useState('idle'); // 'idle' | 'saving' | 'saved'


  const [selectionPopup, setSelectionPopup] = useState(null);
  const [shelfItem, setShelfItem] = useState(null);
  const [shelfBusy, setShelfBusy] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);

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
      clearHighlightQuote();
      clearSelectedSnippet();
    };
  }, [id, clearHighlightQuote, clearSelectedSnippet]);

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
      setNumPages(Number(docData?.pageCount) || 0);

      const parsedQueryPage = pageParam !== null ? Number(pageParam) : NaN;
      const validQueryPage =
        Number.isInteger(parsedQueryPage) && parsedQueryPage >= 1 ? parsedQueryPage : null;
      const progressPage = progressData ? Math.max(1, Number(progressData.lastReadPage) || 1) : 1;
      const rawStartPage = validQueryPage || progressPage;
      const maxPageCount = Math.max(1, Number(docData?.pageCount) || 1);
      const startPage = token ? Math.min(Math.max(1, rawStartPage), maxPageCount) : 1;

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

  // Restore saved/query page position once the first page images start rendering
  useEffect(() => {
    if (loadingDoc || !doc || !numPages) return undefined;
    const target = Math.min(Math.max(1, Number(currentPageRef.current) || 1), numPages);
    if (target <= 1 || scrollMode === 'single') return undefined;
    const timer = setTimeout(() => scrollToPageSlot(target, 'auto'), 200);
    return () => clearTimeout(timer);
  }, [loadingDoc, doc, numPages, scrollMode, scrollToPageSlot]);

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

  // Every digital document is served as watermarked page images only (no PDF download/stream)
  const isStreamOnly = Boolean(doc);
  useEffect(() => {
    if (!isStreamOnly) return;
    const block = (event) => {
      const key = event.type === 'keydown' ? event.key.toLowerCase() : event.type;
      if (event.type === 'keydown' &&
          (!(event.ctrlKey || event.metaKey) || !['c', 'x', 'a', 'p', 's'].includes(key))) return;
      const printing = key === 'p' || key === 's';
      if (!printing) {
        const target = event.target;
        if (target.closest?.('input,textarea,[contenteditable="true"]')) return;
        const selection = window.getSelection();
        const box = pageBoxRef.current;
        const touchesPage = box && selection?.rangeCount && selection.getRangeAt(0).intersectsNode(box);
        // Keep normal copy and editing in the assistant, dialogs and other panels.
        if (!touchesPage && !box?.contains(target) &&
            (target !== document.body || (selection && !selection.isCollapsed))) return;
      }
      event.preventDefault();
      message.warning({
        key: 'protected-reader',
        content: printing
          ? 'Tài liệu chỉ được đọc trực tuyến. Không thể in hoặc lưu tệp.'
          : 'Không thể sao chép nội dung sách. Bạn có thể bôi đen một đoạn để hỏi AI.',
      });
    };
    const events = ['keydown', 'copy', 'cut'];
    events.forEach(type => document.addEventListener(type, block, true));
    return () => events.forEach(type => document.removeEventListener(type, block, true));
  }, [isStreamOnly]);

  const goToPage = useCallback(
    (targetPage) => {
      const maxP = token ? numPages || doc?.pageCount || 1 : 1;
      const clamped = Math.max(1, Math.min(Number(targetPage) || 1, maxP));
      setCurrentPage(clamped);
      setSelectionPopup(null);
      scrollToPageSlot(clamped, 'smooth');
    },
    [numPages, doc?.pageCount, token, scrollToPageSlot]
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

  const handlePdfMouseUp = useCallback(() => {
    setSelectionPopup(null);
    const selection = window.getSelection();
    const box = pageBoxRef.current;
    if (!box || !selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!box.contains(range.commonAncestorContainer)) return;
    const slots = [...box.querySelectorAll('[data-pdf-page]')].filter(slot => range.intersectsNode(slot));
    if (slots.length !== 1) {
      selection.removeAllRanges();
      message.info('Hãy chọn một đoạn nằm trong cùng một trang PDF.');
      return;
    }
    const slot = slots[0];
    const words = [...slot.querySelectorAll('[data-word-index]')].filter(node =>
      range.intersectsNode(node) &&
      !(node.firstChild === range.startContainer && range.startOffset === node.textContent.length) &&
      !(node.firstChild === range.endContainer && range.endOffset === 0));
    if (!words.length) return;
    if (!token || words.length > 80) {
      selection.removeAllRanges();
      message.info(token ? 'Hãy chọn tối đa 80 từ trên cùng một trang.' : 'Đăng nhập để hỏi AI về đoạn này.');
      return;
    }
    const first = words[0];
    const rect = first.getBoundingClientRect();
    const page = slot.getBoundingClientRect();
    setSelectionPopup({
      pageNumber: Number(slot.dataset.pdfPage),
      wordRange: { start: Number(first.dataset.wordIndex), end: Number(words.at(-1).dataset.wordIndex) },
      top: Math.max(6, Math.max(rect.top, pdfScrollRef.current.getBoundingClientRect().top + 44) - page.top - 40),
      left: Math.max(6, Math.min(rect.left - page.left, page.width - 148)),
    });
  }, [token]);

  const handleExplainSelectionClick = () => {
    if (!selectionPopup) return;
    const { pageNumber, wordRange } = selectionPopup;
    setSelectedSnippet({ docId: id, pageNumber, wordRange });
    setSelectionPopup(null);
    window.getSelection()?.removeAllRanges();
    message.success(`Đã chọn đoạn ở trang ${pageNumber}. Nhấn “Giải thích đoạn này với AI” trong Hỏi đáp.`);
  };

  useEffect(() => {
    let active = true;
    if (!token || user?.role !== 'READER' || !doc?._id) {
      setShelfItem(null);
      return undefined;
    }
    lookupShelf({ itemType: 'DOCUMENT', targetId: doc._id })
      .then((item) => {
        if (active) setShelfItem(item);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [doc?._id, token, user?.role]);

  const handleToggleShelf = async () => {
    if (!token || !user) {
      message.info('Vui lòng đăng nhập bằng tài khoản bạn đọc để lưu vào tủ sách cá nhân');
      return;
    }
    if (user.role !== 'READER') return;
    if (!doc?._id) return;
    setShelfBusy(true);
    try {
      if (!shelfItem) {
        const item = await addToShelf({ itemType: 'DOCUMENT', targetId: doc._id });
        setShelfItem(item);
        message.success('Đã lưu tài liệu vào tủ sách cá nhân');
      } else {
        await deleteShelfItem(shelfItem._id);
        setShelfItem(null);
        message.success('Đã xóa tài liệu khỏi tủ sách cá nhân');
      }
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật tủ sách cá nhân');
    } finally {
      setShelfBusy(false);
    }
  };

  const isGuest = !token || !user;
  const previewActive = isGuest;
  const totalDisplayPages = isGuest ? 1 : numPages || doc?.pageCount || 1;
  const blockAccess = useCallback(() => {
    clearPageCache();
    setDocError('Quyền truy cập đã thay đổi hoặc hết hạn. Vui lòng mở lại từ kho tài liệu.');
    setProgressLoaded(false);
    setSelectionPopup(null);
  }, []);
  useEffect(() => {
    if (docError || !doc || ['LIBRARIAN', 'ADMIN'].includes(user?.role)) return;
    let active = true;
    const check = async () => {
      if (document.hidden) return;
      try { await getDigitalDoc(id); }
      catch (err) { if (active && [401, 403, 404].includes(err.statusCode)) blockAccess(); }
    };
    const timer = setInterval(check, 60000);
    const until = Math.min(...[doc.availableUntil, user?.authProvider === 'GOOGLE' && user.cardExpiryDate]
      .filter(Boolean).map(value => Date.parse(value)).filter(Number.isFinite));
    let expiry;
    function schedule() {
      if (!Number.isFinite(until)) return;
      const delay = until - Date.now();
      if (delay <= 0) blockAccess();
      else expiry = setTimeout(schedule, Math.min(delay, 2147483647));
    }
    schedule();
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      clearInterval(timer);
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', check);
    };
  }, [id, doc, docError, user?.role, user?.authProvider, user?.cardExpiryDate, blockAccess]);
  const visiblePagesList = useMemo(() => {
    if (scrollMode === 'single') {
      return [Math.min(currentPage, totalDisplayPages)];
    }
    return Array.from({ length: totalDisplayPages }, (_, i) => i + 1);
  }, [scrollMode, currentPage, totalDisplayPages]);

  if (loadingDoc) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center">
        <Spin size="large" tip="Đang mở tài liệu..." />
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

  const baseFitWidth = Math.max(120, containerWidth - 36);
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
            <Tag color={isGuest ? 'gold' : accessMeta.color} icon={isGuest ? <EyeOutlined /> : accessMeta.icon} className="m-0! shrink-0 hidden md:inline-flex">
              {isGuest ? 'Xem trang đầu' : 'Đọc trực tuyến'}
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

            {!isGuest && user?.role === 'READER' && (
              <>
                <Tooltip
                  title={shelfItem ? 'Đã lưu — bấm để xóa khỏi tủ sách' : 'Lưu vào tủ sách cá nhân'}
                >
                  <Button
                    size="small"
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
                </Tooltip>
                <Button
                  size="small"
                  icon={<StarOutlined />}
                  onClick={() => setReviewModalOpen(true)}
                >
                  Đánh giá
                </Button>
                <Button
                  size="small"
                  icon={<FlagOutlined />}
                  onClick={() =>
                    navigate(
                      `/support?type=ERROR&itemType=DOCUMENT&targetId=${doc._id}&title=${encodeURIComponent(
                        doc.title || ''
                      )}`
                    )
                  }
                >
                  Báo lỗi
                </Button>
              </>
            )}

            {isGuest && (
              <Button
                size="small"
                type="primary"
                icon={<LoginOutlined />}
                onClick={() => navigate('/login', { state: { from: { pathname: `/digital/${doc._id}` } } })}
              >
                Đăng nhập để đọc toàn văn ({doc.pageCount || '?'} trang)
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
          </Space>
        </div>
      </Card>

      {/* Guest Cover-Only Notice Banner */}
      {isGuest && (
        <Alert
          type="info"
          showIcon
          className="shrink-0 rounded-xl py-2!"
          message={
            <span className="text-xs">
              Vui lòng đăng nhập để đọc toàn bộ {doc.pageCount || '?'} trang tài liệu và sử dụng Trợ lý AI.
            </span>
          }
          action={
            <Button
              size="small"
              type="primary"
              icon={<LoginOutlined />}
              onClick={() => navigate('/login', { state: { from: { pathname: `/digital/${doc._id}` } } })}
            >
              Đăng nhập
            </Button>
          }
        />
      )}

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
                onTouchEnd={() => requestAnimationFrame(handlePdfMouseUp)}
                onDragStart={event => event.preventDefault()}
                onContextMenu={event => {
                  event.preventDefault();
                  message.info({ key: 'protected-reader', content: 'Bôi đen tối đa 80 từ để hỏi AI về nội dung trang này.' });
                }}
                className="mx-auto w-fit flex flex-col gap-4"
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
                        docId={doc._id}
                        pageNumber={pageNum}
                        pageWidth={effectivePageWidth}
                        estimatedHeight={estimatedPageHeight}
                        shouldRender={shouldRender}
                        previewOnly={previewActive}
                        highlightQuote={highlightQuote}
                        activePdfPage={activePdfPage}
                        selectionPopup={selectionPopup}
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
                        registerSlotRef={registerSlotRef}
                        onAccessDenied={blockAccess}
                        onPageDimensions={(pNum, naturalWidth, naturalHeight) => {
                          if (pNum === 1 && naturalWidth > 0 && naturalHeight > 0) {
                            const nextRatio = naturalHeight / naturalWidth;
                            if (Math.abs(nextRatio - pageAspectRatio) > 0.02) {
                              setPageAspectRatio(nextRatio);
                            }
                          }
                        }}
                      />
                    );
                  })}
                    {isGuest && (doc.pageCount || 1) > 1 && (
                      <Card className="border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 rounded-xl text-center max-w-xl mx-auto shadow-xs">
                        <div className="space-y-2.5 py-2">
                          <LockOutlined className="text-2xl text-indigo-600 dark:text-indigo-400" />
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                            Đăng nhập để đọc tiếp nội dung ({doc.pageCount} trang)
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            Vui lòng đăng nhập tài khoản bạn đọc để mở toàn bộ tài liệu và hỏi đáp với Trợ lý AI.
                          </div>
                          <Button
                            type="primary"
                            icon={<LoginOutlined />}
                            onClick={() =>
                              navigate('/login', { state: { from: { pathname: `/digital/${doc._id}` } } })
                            }
                          >
                            Đăng nhập ngay
                          </Button>
                        </div>
                      </Card>
                    )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT 30%: M4 AI Assistant Panel */}
        <div className="w-full lg:w-[30%] min-w-[300px] h-full min-h-[460px] flex flex-col bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xs overflow-hidden">
          {isGuest ? (
            <div className="p-6 flex flex-col items-center justify-center h-full text-center gap-3">
              <div className="w-12 h-12 rounded-full bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center">
                <LockOutlined className="text-2xl text-indigo-600 dark:text-indigo-400" />
              </div>
              <Title level={5} className="m-0!">
                Trợ lý Đọc hiểu AI
              </Title>
              <Text type="secondary" className="text-xs leading-relaxed">
                Đăng nhập để tóm tắt chương, hỏi đáp kèm trích dẫn nhảy trang và tạo câu hỏi trắc nghiệm ôn tập.
              </Text>
              <Button
                type="primary"
                icon={<LoginOutlined />}
                onClick={() =>
                  navigate('/login', { state: { from: { pathname: `/digital/${doc._id}` } } })
                }
              >
                Đăng nhập
              </Button>
            </div>
          ) : AiReaderPanel ? (
            <AiReaderPanel key={doc._id} doc={doc} chapters={chapters} />
          ) : (
            <div className="p-5 flex flex-col items-center justify-center h-full text-center gap-3">
              <RobotOutlined className="text-4xl text-indigo-500" />
              <Title level={5} className="m-0!">
                Trợ lý Đọc hiểu AI
              </Title>
              <Text type="secondary" className="text-xs">
                Panel AI chưa được kích hoạt hoặc đang được tích hợp. Bạn vẫn có thể đọc PDF, dùng mục lục và lưu tiến độ đọc bình thường.
              </Text>
            </div>
          )}
        </div>
      </div>

      {!isGuest && user?.role === 'READER' && (
        <Modal
          open={reviewModalOpen}
          onCancel={() => setReviewModalOpen(false)}
          footer={null}
          title="Đánh giá tài liệu"
          width={720}
          destroyOnClose
        >
          <ReviewSection itemType="DOCUMENT" targetId={doc._id} />
        </Modal>
      )}
    </div>
  );
}
