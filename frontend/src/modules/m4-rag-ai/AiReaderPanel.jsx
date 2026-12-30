import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Progress,
  Radio,
  Segmented,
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
  BookOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloseOutlined,
  CompassOutlined,
  DeleteOutlined,
  DislikeFilled,
  DislikeOutlined,
  DownloadOutlined,
  FileTextOutlined,
  HighlightOutlined,
  IdcardOutlined,
  LeftOutlined,
  LikeFilled,
  LikeOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  RightOutlined,
  RobotOutlined,
  SendOutlined,
  SwapOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import ReactMarkdown from 'react-markdown';
import axiosClient from '../../shared/api/axiosClient';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import { usePdfReaderBridge } from '../../shared/context/PdfReaderBridgeContext';

const { Text, Paragraph } = Typography;
const { TextArea } = Input;

const EXPLANATION_LEVEL_OPTIONS = [
  { label: 'Cơ bản', value: 'BASIC' },
  { label: 'Trung cấp', value: 'INTERMEDIATE' },
  { label: 'Chuyên sâu', value: 'ADVANCED' },
];

const FEEDBACK_ISSUE_OPTIONS = [
  { value: 'WRONG_CITATION', label: 'Trích dẫn sai trang' },
  { value: 'INCOMPLETE', label: 'Thiếu nội dung' },
  { value: 'INACCURATE', label: 'Giải thích chưa chuẩn' },
  { value: 'OTHER', label: 'Khác' },
];

const FEEDBACK_ISSUE_LABELS = {
  WRONG_CITATION: 'Trích dẫn sai trang',
  INCOMPLETE: 'Thiếu nội dung',
  INACCURATE: 'Giải thích chưa chuẩn',
  OTHER: 'Khác',
};

function normalizeSelectedSnippet(selectedSnippet, activePdfPage) {
  if (!selectedSnippet) return null;
  if (typeof selectedSnippet === 'string') {
    const text = selectedSnippet.trim();
    if (!text) return null;
    return { text, pageNumber: Number(activePdfPage) || 1 };
  }
  if (typeof selectedSnippet === 'object') {
    if (selectedSnippet.wordRange) {
      const { start, end } = selectedSnippet.wordRange;
      return { ...selectedSnippet, text: `Đã chọn ${end - start + 1} từ` };
    }
    const text = String(selectedSnippet.text || '').trim();
    if (!text) return null;
    return {
      text,
      pageNumber: Number(selectedSnippet.pageNumber || activePdfPage) || 1,
    };
  }
  return null;
}

function AiSourceTag({ result }) {
  if (!result || !['gemini', 'local'].includes(result.aiSource)) return null;
  const online = result.aiSource === 'gemini';
  const label = online
    ? (result.usedFallback ? 'Gemini và trích dẫn cục bộ' : 'Gemini')
    : (result.usedFallback ? 'Dự phòng cục bộ' : 'Xử lý cục bộ');
  return (
    <Tooltip title={online ? result.generatedByModel : 'Kết quả được tạo từ văn bản đã trích xuất trên máy chủ.'}>
      <Tag color={online ? 'cyan' : 'default'} className="m-0! text-[11px]!">{label}</Tag>
    </Tooltip>
  );
}

function formatConfidencePercent(score) {
  if (typeof score !== 'number' || Number.isNaN(score) || score <= 0) return null;
  if (score <= 1) return Math.round(score * 100);
  return Math.round(Math.min(score, 100));
}

function getConfidenceMeta(confidenceLevel, confidenceScore, isAnsweredInBook) {
  const level = confidenceLevel || (isAnsweredInBook === false ? 'NONE' : null);
  if (!level) return null;
  const pct = formatConfidencePercent(confidenceScore);
  switch (level) {
    case 'HIGH':
      return {
        color: 'green',
        label: `Khớp nguồn cao${pct ? ` (${pct}/100)` : ''}`,
        tooltip: pct
          ? `Câu trả lời bám sát nội dung giáo trình (${pct}/100)`
          : 'Câu trả lời bám sát nội dung giáo trình',
      };
    case 'MEDIUM':
      return {
        color: 'gold',
        label: 'Khớp nguồn vừa',
        tooltip: pct
          ? `Độ khớp trung bình (${pct}/100), nên đối chiếu thêm trích dẫn trang`
          : 'Độ tin cậy trung bình, nên đối chiếu thêm trích dẫn trang',
      };
    case 'LOW':
      return {
        color: 'orange',
        label: 'Cần kiểm chứng',
        tooltip: pct
          ? `Độ khớp thấp (${pct}/100), vui lòng kiểm chứng lại tài liệu gốc`
          : 'Độ khớp thấp, vui lòng kiểm chứng lại tài liệu gốc',
      };
    case 'NONE':
      return {
        color: undefined,
        label: 'Ngoài phạm vi',
        tooltip: 'Câu hỏi nằm ngoài phạm vi tài liệu hiện tại',
      };
    default:
      return null;
  }
}

function getExplanationLevelTagMeta(level) {
  if (level === 'BASIC') {
    return { color: 'cyan', label: 'Cơ bản' };
  }
  if (level === 'ADVANCED') {
    return { color: 'purple', label: 'Chuyên sâu' };
  }
  return null;
}

function buildSafeTitle(rawTitle) {
  const cleaned = String(rawTitle || 'smartlib-study')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9\s-_]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .toLowerCase()
    .slice(0, 64);
  return cleaned || 'smartlib-study';
}

function buildChapterNotesMarkdown(docTitle, summary, chapterInfo) {
  const lines = [];
  const exportedAt = new Date().toLocaleString('vi-VN');
  lines.push(`# Ghi chú học tập: ${docTitle || 'Tài liệu SmartLib AI'}`);
  lines.push('');
  lines.push(`## ${summary.chapterTitle || chapterInfo?.title || 'Tóm tắt chương'}`);
  if (chapterInfo?.pdfPageStart) {
    lines.push(
      `> Phạm vi trang PDF: ${chapterInfo.pdfPageStart}–${chapterInfo.pdfPageEnd || chapterInfo.pdfPageStart} | Xuất ngày: ${exportedAt}`
    );
  } else {
    lines.push(`> Xuất ngày: ${exportedAt}`);
  }
  lines.push('');

  if (summary.overview) {
    lines.push('### 1. Tổng quan chương');
    lines.push('');
    lines.push(summary.overview);
    lines.push('');
  }

  if (Array.isArray(summary.keyPoints) && summary.keyPoints.length > 0) {
    lines.push('### 2. Ý chính trọng tâm');
    lines.push('');
    summary.keyPoints.forEach((kp) => {
      const pageRef = kp.pdfPageNumber ? ` *(Trang PDF ${kp.pdfPageNumber})*` : '';
      lines.push(`- ${kp.point}${pageRef}`);
    });
    lines.push('');
  }

  if (Array.isArray(summary.keyTerms) && summary.keyTerms.length > 0) {
    lines.push('### 3. Thuật ngữ cốt lõi');
    lines.push('');
    summary.keyTerms.forEach((kt) => {
      const pageRef = kt.pdfPageNumber ? ` *(Trang PDF ${kt.pdfPageNumber})*` : '';
      lines.push(`- **${kt.term}**${pageRef}: ${kt.definition}`);
    });
    lines.push('');
  }

  if (Array.isArray(summary.selfCheckQuestions) && summary.selfCheckQuestions.length > 0) {
    lines.push('### 4. Câu hỏi tự kiểm tra');
    lines.push('');
    summary.selfCheckQuestions.forEach((q, i) => {
      lines.push(`${i + 1}. ${q}`);
    });
    lines.push('');
  }

  return lines.join('\n');
}

function buildBookNotesMarkdown(docTitle, bookSummary) {
  const lines = [];
  const exportedAt = new Date().toLocaleString('vi-VN');
  const title = bookSummary.title || docTitle || 'Tài liệu SmartLib AI';

  lines.push(`# Ghi chú tổng quan toàn sách: ${title}`);
  lines.push('');
  lines.push(`> Xuất từ Trợ lý AI SmartLib | Ngày xuất: ${exportedAt}`);
  lines.push('');

  if (bookSummary.bookOverview) {
    lines.push('## 1. Tổng quan toàn sách');
    lines.push('');
    lines.push(bookSummary.bookOverview);
    lines.push('');
  }

  if (Array.isArray(bookSummary.coreThemes) && bookSummary.coreThemes.length > 0) {
    lines.push('## 2. Chủ đề cốt lõi');
    lines.push('');
    bookSummary.coreThemes.forEach((item) => {
      const pageRef = item.pdfPageNumber ? ` *(Trang PDF ${item.pdfPageNumber})*` : '';
      lines.push(`- **${item.theme}**${pageRef}: ${item.description}`);
    });
    lines.push('');
  }

  if (Array.isArray(bookSummary.learningRoadmap) && bookSummary.learningRoadmap.length > 0) {
    lines.push('## 3. Lộ trình học tập đề xuất');
    lines.push('');
    bookSummary.learningRoadmap.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
    lines.push('');
  }

  if (Array.isArray(bookSummary.chapterSummaries) && bookSummary.chapterSummaries.length > 0) {
    lines.push('## 4. Tóm tắt theo từng chương');
    lines.push('');
    bookSummary.chapterSummaries.forEach((ch) => {
      const range =
        ch.pdfPageStart && ch.pdfPageEnd
          ? ` (Trang PDF ${ch.pdfPageStart}–${ch.pdfPageEnd})`
          : ch.pdfPageStart
          ? ` (Trang PDF ${ch.pdfPageStart})`
          : '';
      lines.push(`### ${ch.chapterTitle || `Chương ${Number(ch.chapterIndex ?? 0) + 1}`}${range}`);
      lines.push('');
      lines.push(ch.overview || '');
      lines.push('');
    });
  }

  return lines.join('\n');
}

function downloadMarkdownFile(filename, content) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function AiReaderPanel({ doc, chapters: propChapters = [] }) {
  const docId = doc?._id;
  const { isAuthenticated, user } = useAuth();
  const { socket, joinDoc } = useSocket();
  const {
    activePdfPage,
    selectedSnippet,
    clearSelectedSnippet,
    goToPdfPage,
  } = usePdfReaderBridge();

  const [activeTab, setActiveTab] = useState('qa');
  const [statusInfo, setStatusInfo] = useState({
    ingestionStatus: doc?.ingestionStatus || 'PENDING',
    chapters: propChapters.length > 0 ? propChapters : doc?.chapters || [],
    chunksCount: 0,
    qualityDiagnostics: doc?.qualityDiagnostics,
  });

  // Q&A state
  const [messages, setMessages] = useState([]);
  const [questionInput, setQuestionInput] = useState('');
  const [qaChapterFilter, setQaChapterFilter] = useState(null);
  const [explanationLevel, setExplanationLevel] = useState('INTERMEDIATE');
  const [asking, setAsking] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const chatListRef = useRef(null);

  // Feedback state
  const [feedbackSubmittingIdx, setFeedbackSubmittingIdx] = useState(null);
  const [dislikeModal, setDislikeModal] = useState({
    open: false,
    msgIndex: null,
    messageId: undefined,
    issueType: 'WRONG_CITATION',
    comment: '',
  });

  // Summary state
  const [summaryMode, setSummaryMode] = useState('chapter');
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(null);
  const [summaryMap, setSummaryMap] = useState({});
  const [summarizing, setSummarizing] = useState(false);
  const [bookSummary, setBookSummary] = useState(null);
  const [loadingBookSummary, setLoadingBookSummary] = useState(false);

  // Quiz state
  const [quizScope, setQuizScope] = useState('BOOK');
  const userPickedQuizScopeRef = useRef(false);
  const [quizCount, setQuizCount] = useState(5);
  const [currentQuiz, setCurrentQuiz] = useState(null);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [quizResult, setQuizResult] = useState(null);
  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  // Flashcard state
  const [flashcardChapterIdx, setFlashcardChapterIdx] = useState(null);
  const [flashcardCount, setFlashcardCount] = useState(6);
  const [flashcards, setFlashcards] = useState([]);
  const [flashSource, setFlashSource] = useState(null);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [isCardFlipped, setIsCardFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [cardStatuses, setCardStatuses] = useState({});
  const [generatingFlashcards, setGeneratingFlashcards] = useState(false);

  const effectiveChapters = useMemo(() => {
    if (Array.isArray(statusInfo.chapters) && statusInfo.chapters.length > 0) {
      return statusInfo.chapters;
    }
    if (Array.isArray(propChapters) && propChapters.length > 0) {
      return propChapters;
    }
    return Array.isArray(doc?.chapters) ? doc.chapters : [];
  }, [statusInfo.chapters, propChapters, doc?.chapters]);

  const normalizedSnippet = useMemo(
    () => selectedSnippet?.docId && selectedSnippet.docId !== docId
      ? null : normalizeSelectedSnippet(selectedSnippet, activePdfPage),
    [selectedSnippet, activePdfPage, docId]
  );
  useEffect(() => {
    if (selectedSnippet?.wordRange) setActiveTab('qa');
  }, [selectedSnippet]);

  const canReindex = user?.role === 'LIBRARIAN';
  const needsOcr = statusInfo.ingestionStatus === 'NO_TEXT' || statusInfo.qualityDiagnostics?.requiresOcr;
  const ready = !needsOcr && statusInfo.ingestionStatus === 'READY';

  const validChatExchangeCount = useMemo(
    () =>
      messages.filter(
        (m) => m.role === 'ASSISTANT' && m.isAnsweredInBook === true && m.citations?.length > 0 && !m.isLocalError
      ).length,
    [messages]
  );

  useEffect(() => {
    if (validChatExchangeCount > 0 && !userPickedQuizScopeRef.current) {
      setQuizScope('CHAT');
    } else if (validChatExchangeCount === 0 && quizScope === 'CHAT') {
      setQuizScope('BOOK');
      userPickedQuizScopeRef.current = false;
    }
  }, [validChatExchangeCount, quizScope]);

  useEffect(() => {
    setMessages([]);
    setQuestionInput('');
    setQaChapterFilter(null);
    setFlashcardChapterIdx(null);
    setFlashSource(null);
    setSummaryMap({});
    setBookSummary(null);
    setSelectedChapterIdx(null);
    setQuizScope('BOOK');
    userPickedQuizScopeRef.current = false;
    setCurrentQuiz(null);
    setQuizResult(null);
    setSelectedAnswers({});
    setFlashcards([]);
    setFlashcardIndex(0);
    setIsCardFlipped(false);
    setShowHint(false);
    setCardStatuses({});
  }, [docId]);

  const fetchStatus = useCallback(async () => {
    if (!docId) return;
    try {
      const res = await axiosClient.get(`/ai-reader/${docId}/status`);
      const data = res?.data;
      if (data) {
        setStatusInfo({
          ingestionStatus: data.ingestionStatus,
          qualityDiagnostics: data.qualityDiagnostics,
          chapters: data.chapters || [],
          chunksCount: data.chunksCount || 0,
          ingestionError: data.ingestionError || '',
        });
      }
    } catch (err) {
      // keep existing props silently
    }
  }, [docId]);

  const fetchHistory = useCallback(async () => {
    if (!docId || !isAuthenticated) return;
    try {
      const res = await axiosClient.get(`/ai-reader/${docId}/history`);
      const data = res?.data;
      if (data) {
        setMessages(Array.isArray(data.messages) ? data.messages : []);
      }
    } catch (err) {
      // ignore initial history load error
    }
  }, [docId, isAuthenticated]);

  useEffect(() => {
    fetchStatus();
    fetchHistory();
  }, [fetchStatus, fetchHistory]);

  useEffect(() => {
    if (!docId) return undefined;
    joinDoc(docId);

    if (!socket) return undefined;
    const handleIngestionUpdate = (payload) => {
      if (payload?.documentId === String(docId)) {
        fetchStatus();
      }
    };
    socket.on('doc:ingestion_updated', handleIngestionUpdate);
    return () => {
      socket.off('doc:ingestion_updated', handleIngestionUpdate);
    };
  }, [docId, joinDoc, socket, fetchStatus]);

  // Poll briefly while ingestion is PROCESSING
  useEffect(() => {
    if (!['PENDING', 'PROCESSING'].includes(statusInfo.ingestionStatus)) return undefined;
    const timer = setInterval(() => {
      fetchStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [statusInfo.ingestionStatus, fetchStatus]);

  useEffect(() => {
    if (effectiveChapters.length > 0 && selectedChapterIdx === null) {
      setSelectedChapterIdx(effectiveChapters[0].chapterIndex);
    }
  }, [effectiveChapters, selectedChapterIdx]);

  useEffect(() => {
    // Loading chat history on reopen must not pull the entire PDF off screen.
    const list = chatListRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [messages, asking, explaining]);

  const handleReindex = async () => {
    if (!docId) return;
    setReindexing(true);
    try {
      await axiosClient.post(`/ai-reader/${docId}/reindex`, { sync: false });
      message.info('Đang xử lý lại tài liệu. Bạn có thể tiếp tục đọc trong lúc chờ.');
      setSummaryMap({});
      setBookSummary(null);
      await fetchStatus();
    } catch (err) {
      message.error(err.message || 'Không thể lập chỉ mục lại tài liệu');
    } finally {
      setReindexing(false);
    }
  };

  const handleClearHistory = async () => {
    if (!docId || clearingHistory) return;
    setClearingHistory(true);
    try {
      await axiosClient.delete(`/ai-reader/${docId}/history`);
      setMessages([]);
      message.success('Đã xóa lịch sử trò chuyện');
    } catch (err) {
      message.error(err.message || 'Không thể xóa lịch sử trò chuyện');
    } finally {
      setClearingHistory(false);
    }
  };

  const handleAsk = async (overrideQuestion, overrideChapterIdx = undefined) => {
    const q = String(overrideQuestion ?? questionInput).trim();
    if (!q || !docId) return;
    if (!overrideQuestion) setQuestionInput('');

    const effectiveChapterIdx =
      overrideChapterIdx !== undefined ? overrideChapterIdx : qaChapterFilter;
    if (overrideChapterIdx !== undefined) {
      setQaChapterFilter(overrideChapterIdx);
    }

    const optimisticUserMsg = {
      role: 'USER',
      mode: 'QA',
      content: q,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);
    setAsking(true);

    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/ask`, {
        question: q,
        chapterIndex: effectiveChapterIdx,
        level: explanationLevel,
      });
      const data = res?.data;
      setMessages((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          mode: 'QA',
          content: data?.answerMarkdown || '',
          isAnsweredInBook: data?.isAnsweredInBook ?? true,
          citations: data?.citations || [],
          suggestedFollowUps: data?.suggestedFollowUps || [],
          messageId: data?.messageId || null,
          explanationLevel: data?.explanationLevel || explanationLevel,
          confidenceLevel: data?.confidenceLevel || (data?.isAnsweredInBook === false ? 'NONE' : null),
          confidenceScore: data?.confidenceScore ?? null,
          aiSource: data?.aiSource,
          usedFallback: data?.usedFallback,
          generatedByModel: data?.generatedByModel,
          retrievalWarning: data?.retrievalWarning,
          feedback: data?.feedback || null,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      message.error(err.message || 'Không thể gửi câu hỏi tới AI');
      setMessages((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          mode: 'QA',
          content: err.message || 'Đã xảy ra lỗi khi truy vấn tài liệu.',
          isAnsweredInBook: false,
          isLocalError: true,
          citations: [],
          suggestedFollowUps: [],
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleExplainSelection = async () => {
    if (!normalizedSnippet || !docId) return;
    const { text, pageNumber, wordRange } = normalizedSnippet;
    setActiveTab('qa');
    setExplaining(true);

    setMessages((prev) => [
      ...prev,
      {
        role: 'USER',
        mode: 'EXPLAIN_SELECTION',
        content: wordRange ? `Giải thích đoạn đã chọn ở trang PDF ${pageNumber}` : text.slice(0, 160),
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/explain-selection`, {
        ...(wordRange ? { wordRange } : { selectedText: text }),
        pdfPageNumber: pageNumber,
        level: explanationLevel,
      });
      const data = res?.data;
      setMessages((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          mode: 'EXPLAIN_SELECTION',
          content: data?.answerMarkdown || '',
          isAnsweredInBook: data?.isAnsweredInBook ?? true,
          citations: data?.citations || [{ pdfPageNumber: pageNumber, quoteSnippet: wordRange ? '' : text.slice(0, 180) }],
          suggestedFollowUps: data?.suggestedFollowUps || [],
          messageId: data?.messageId || null,
          explanationLevel: data?.explanationLevel || explanationLevel,
          confidenceLevel: data?.confidenceLevel || null,
          confidenceScore: data?.confidenceScore ?? null,
          aiSource: data?.aiSource,
          usedFallback: data?.usedFallback,
          generatedByModel: data?.generatedByModel,
          retrievalWarning: data?.retrievalWarning,
          feedback: data?.feedback || null,
          createdAt: new Date().toISOString(),
        },
      ]);
      clearSelectedSnippet();
    } catch (err) {
      message.error(err.message || 'Không thể giải thích đoạn đã chọn');
    } finally {
      setExplaining(false);
    }
  };

  const handleThumbUp = async (msg, idx) => {
    if (!docId || feedbackSubmittingIdx !== null) return;
    setFeedbackSubmittingIdx(idx);
    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/feedback`, {
        messageId: msg.messageId || msg._id || undefined,
        messageIndex: idx,
        rating: 'UP',
      });
      const savedFeedback = res?.data?.feedback || { rating: 'UP' };
      const savedMessageId = res?.data?.messageId || msg.messageId || msg._id;
      setMessages((prev) =>
        prev.map((m, i) =>
          i === idx
            ? {
                ...m,
                messageId: savedMessageId || m.messageId,
                feedback: savedFeedback,
              }
            : m
        )
      );
      message.success('Cảm ơn phản hồi của bạn!');
    } catch (err) {
      message.error(err.message || 'Không thể gửi phản hồi');
    } finally {
      setFeedbackSubmittingIdx(null);
    }
  };

  const openDislikeModal = (msg, idx) => {
    setDislikeModal({
      open: true,
      msgIndex: idx,
      messageId: msg.messageId || msg._id || undefined,
      issueType: msg.feedback?.issueType || 'WRONG_CITATION',
      comment: msg.feedback?.comment || '',
    });
  };

  const handleSubmitDislike = async () => {
    if (!docId || dislikeModal.msgIndex === null) return;
    const targetIdx = dislikeModal.msgIndex;
    setFeedbackSubmittingIdx(targetIdx);
    try {
      const trimmedComment = dislikeModal.comment.trim();
      const payload = {
        messageId: dislikeModal.messageId || undefined,
        messageIndex: targetIdx,
        rating: 'DOWN',
        issueType: dislikeModal.issueType,
        ...(trimmedComment ? { comment: trimmedComment } : {}),
      };
      const res = await axiosClient.post(`/ai-reader/${docId}/feedback`, payload);
      const savedFeedback = res?.data?.feedback || {
        rating: 'DOWN',
        issueType: dislikeModal.issueType,
        comment: trimmedComment,
      };
      const savedMessageId = res?.data?.messageId || dislikeModal.messageId;
      setMessages((prev) =>
        prev.map((m, i) =>
          i === targetIdx
            ? {
                ...m,
                messageId: savedMessageId || m.messageId,
                feedback: savedFeedback,
              }
            : m
        )
      );
      setDislikeModal((prev) => ({ ...prev, open: false }));
      message.success('Đã ghi nhận góp ý của bạn!');
    } catch (err) {
      message.error(err.message || 'Không thể gửi phản hồi');
    } finally {
      setFeedbackSubmittingIdx(null);
    }
  };

  const loadChapterSummary = useCallback(
    async (chapIdx, force = false) => {
      if (!docId || chapIdx === null || chapIdx === undefined || !isAuthenticated) return;
      if (!force && summaryMap[chapIdx]) return;
      setSummarizing(true);
      try {
        const res = await axiosClient.post(`/ai-reader/${docId}/summarize-chapter`, {
          chapterIndex: chapIdx,
          force: Boolean(force),
        });
        if (res?.data) {
          setSummaryMap((prev) => ({ ...prev, [chapIdx]: res.data }));
        }
      } catch (err) {
        message.error(err.message || 'Không thể tóm tắt chương này');
      } finally {
        setSummarizing(false);
      }
    },
    [docId, isAuthenticated, summaryMap]
  );

  const loadBookSummary = useCallback(
    async (force = false) => {
      if (!docId || !isAuthenticated) return;
      if (!force && bookSummary) return;
      setLoadingBookSummary(true);
      try {
        const res = await axiosClient.post(`/ai-reader/${docId}/summarize-book`, {}, { timeout: 150000 });
        if (res?.data) {
          setBookSummary(res.data);
        }
      } catch (err) {
        message.error(err.message || 'Không thể tổng hợp tóm tắt toàn sách');
      } finally {
        setLoadingBookSummary(false);
      }
    },
    [docId, isAuthenticated, bookSummary]
  );

  useEffect(() => {
    if (ready && activeTab === 'summary' && summaryMode === 'chapter' && selectedChapterIdx !== null) {
      loadChapterSummary(selectedChapterIdx, false);
    }
  }, [ready, activeTab, summaryMode, selectedChapterIdx, loadChapterSummary]);

  useEffect(() => {
    if (ready && activeTab === 'summary' && summaryMode === 'book') {
      loadBookSummary(false);
    }
  }, [ready, activeTab, summaryMode, loadBookSummary]);

  const handleGenerateQuiz = async () => {
    if (!docId) return;
    setGeneratingQuiz(true);
    setQuizResult(null);
    setSelectedAnswers({});
    try {
      const isChatScope = quizScope === 'CHAT' && validChatExchangeCount > 0;
      const chapterIndex =
        !isChatScope && quizScope !== 'BOOK' && quizScope !== null && quizScope !== undefined
          ? Number(quizScope)
          : null;
      const res = await axiosClient.post(`/ai-reader/${docId}/quiz/generate`, {
        chapterIndex,
        basedOnChat: isChatScope,
        count: quizCount,
      });
      setCurrentQuiz(res?.data ? { ...res.data, requestedCount: quizCount } : null);
    } catch (err) {
      message.error(err.message || 'Không thể tạo bài trắc nghiệm ôn tập');
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const handleSubmitQuiz = async () => {
    if (!docId || !currentQuiz?.attemptId) return;
    const answers = (currentQuiz.questions || []).map((q) => ({
      questionId: q.questionId,
      selectedOptionIndex:
        selectedAnswers[q.questionId] !== undefined ? selectedAnswers[q.questionId] : -1,
    }));

    if (answers.some((a) => a.selectedOptionIndex < 0)) {
      message.warning('Vui lòng chọn đáp án cho tất cả câu hỏi trước khi nộp bài');
      return;
    }

    setSubmittingQuiz(true);
    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/quiz/submit`, {
        attemptId: currentQuiz.attemptId,
        answers,
      });
      setQuizResult(res?.data || null);
      message.success(`Hoàn thành! Điểm của bạn: ${res?.data?.score}/${res?.data?.totalQuestions}`);
    } catch (err) {
      message.error(err.message || 'Không thể chấm điểm bài trắc nghiệm');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const handleGenerateFlashcards = async () => {
    if (!docId) return;
    setGeneratingFlashcards(true);
    try {
      const payload = {
        count: flashcardCount,
        ...(flashcardChapterIdx !== null && flashcardChapterIdx !== undefined
          ? { chapterIndex: flashcardChapterIdx }
          : {}),
      };
      const res = await axiosClient.post(`/ai-reader/${docId}/flashcards`, payload);
      const cards = Array.isArray(res?.data?.cards) ? res.data.cards : [];
      setFlashcards(cards);
      setFlashSource({ aiSource: res?.data?.aiSource, usedFallback: res?.data?.usedFallback, generatedByModel: res?.data?.generatedByModel });
      setFlashcardIndex(0);
      setIsCardFlipped(false);
      setShowHint(false);
      setCardStatuses({});
      if (cards.length > 0 && cards.length < flashcardCount) {
        message.info('Chỉ có đủ nội dung cho ' + cards.length + '/' + flashcardCount + ' thẻ trong phạm vi đã chọn.');
      } else if (cards.length > 0) {
        message.success(`Đã tạo ${cards.length} thẻ ghi nhớ ôn tập!`);
      } else {
        message.info('Chưa đủ dữ liệu để tạo thẻ ghi nhớ cho phạm vi đã chọn');
      }
    } catch (err) {
      message.error(err.message || 'Không thể tạo bộ thẻ ghi nhớ');
    } finally {
      setGeneratingFlashcards(false);
    }
  };

  const { knownCount, reviewCount } = useMemo(() => {
    let known = 0;
    let review = 0;
    flashcards.forEach((card, i) => {
      const key = card.cardId || `card_${i}`;
      if (cardStatuses[key] === 'known') known += 1;
      else if (cardStatuses[key] === 'review') review += 1;
    });
    return { knownCount: known, reviewCount: review };
  }, [flashcards, cardStatuses]);

  const currentFlashcard = flashcards[flashcardIndex] || null;
  const currentCardKey = currentFlashcard
    ? currentFlashcard.cardId || `card_${flashcardIndex}`
    : null;
  const currentCardStatus = currentCardKey ? cardStatuses[currentCardKey] : null;

  const handlePrevCard = () => {
    if (flashcardIndex <= 0) return;
    setFlashcardIndex((prev) => prev - 1);
    setIsCardFlipped(false);
    setShowHint(false);
  };

  const handleNextCard = () => {
    if (flashcardIndex >= flashcards.length - 1) return;
    setFlashcardIndex((prev) => prev + 1);
    setIsCardFlipped(false);
    setShowHint(false);
  };

  const handleMarkCard = (status) => {
    if (!currentCardKey) return;
    setCardStatuses((prev) => ({
      ...prev,
      [currentCardKey]: status,
    }));
  };

  const activeSummary = selectedChapterIdx !== null ? summaryMap[selectedChapterIdx] : null;
  const activeChapterInfo = useMemo(
    () => effectiveChapters.find((ch) => ch.chapterIndex === selectedChapterIdx) || null,
    [effectiveChapters, selectedChapterIdx]
  );

  const handleExportMarkdown = () => {
    const safeTitle = buildSafeTitle(bookSummary?.title || doc?.title || activeSummary?.chapterTitle);
    if (summaryMode === 'chapter') {
      if (!activeSummary) {
        message.warning('Chưa có nội dung tóm tắt chương để xuất');
        return;
      }
      const md = buildChapterNotesMarkdown(doc?.title, activeSummary, activeChapterInfo);
      downloadMarkdownFile(`${safeTitle}-notes.md`, md);
      message.success('Đã tải xuống ghi chú chương (.md)');
    } else {
      if (!bookSummary) {
        message.warning('Chưa có nội dung tóm tắt toàn sách để xuất');
        return;
      }
      const md = buildBookNotesMarkdown(doc?.title, bookSummary);
      downloadMarkdownFile(`${safeTitle}-notes.md`, md);
      message.success('Đã tải xuống ghi chú toàn sách (.md)');
    }
  };

  const renderStatusBanner = () => {
    const st = statusInfo.ingestionStatus;
    if (st === 'NO_TEXT' || (st === 'READY' && needsOcr)) {
      return (
        <Alert type="warning" showIcon message="Tài liệu cần nhận dạng chữ (OCR)"
          description="Bạn vẫn có thể đọc từng trang. Trợ lý AI chưa thể trả lời hoặc tạo bài ôn tập vì chưa trích được văn bản."
          action={canReindex && <Button size="small" loading={reindexing} onClick={handleReindex}>Thử lại</Button>}
        />
      );
    }
    if (st === 'PROCESSING' || st === 'PENDING') {
      return (
        <Alert
          type="info"
          showIcon
          icon={<Spin size="small" />}
          className="mb-2!"
          message={
            <span className="text-xs">
              AI đang phân tích & lập chỉ mục từng trang PDF ({st === 'PROCESSING' ? 'Đang xử lý' : 'Đang chờ'})...
            </span>
          }
          action={
            canReindex && (
              <Button size="small" onClick={handleReindex} loading={reindexing}>
                Chạy ngay
              </Button>
            )
          }
        />
      );
    }
    if (st === 'FAILED') {
      return (
        <Alert
          type="error"
          showIcon
          className="mb-2!"
          message={
            <span className="text-xs">
                Tài liệu chưa thể sử dụng với Trợ lý AI. Vui lòng thử lại sau hoặc liên hệ Thủ thư để xử lý lại tài liệu.
            </span>
          }
          action={
            canReindex && (
              <Button size="small" danger onClick={handleReindex} loading={reindexing}>
                Thử lại
              </Button>
            )
          }
        />
      );
    }
    return null;
  };

  if (!isAuthenticated) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 text-center text-slate-800 dark:text-slate-100">
        <RobotOutlined className="text-4xl text-indigo-500 dark:text-indigo-400 mb-3" />
        <Text strong className="text-base mb-1 text-slate-800 dark:text-slate-100">
          Trợ lý AI Đọc hiểu SmartLib
        </Text>
        <Paragraph type="secondary" className="text-xs mb-3 text-slate-600 dark:text-slate-400">
          Vui lòng đăng nhập để sử dụng Hỏi đáp trích dẫn trang, Tóm tắt chương/toàn sách, Trắc nghiệm và Thẻ ghi nhớ ôn tập.
        </Paragraph>
        <Button type="primary" href="/login">
          Đăng nhập ngay
        </Button>
      </div>
    );
  }

  const qaTabContent = (
    <div className="flex flex-col h-full min-h-0">
      {normalizedSnippet && (
        <div className="mb-2.5 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/70 shadow-xs">
          <div className="flex items-center justify-between gap-2 mb-1">
            <Space size={6}>
              <HighlightOutlined className="text-amber-600 dark:text-amber-400" />
              <Text strong className="text-xs text-amber-900 dark:text-amber-200">
                Giải thích đoạn trang {normalizedSnippet.pageNumber}
              </Text>
            </Space>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              onClick={clearSelectedSnippet}
            />
          </div>
          <Text className="text-xs text-slate-700 dark:text-slate-200 block line-clamp-2 italic mb-2">
            {normalizedSnippet.text}
          </Text>
          <Button
            type="primary"
            size="small"
            icon={<RobotOutlined />}
            loading={explaining}
            onClick={handleExplainSelection}
            className="w-full"
          >
            Giải thích đoạn này với AI
          </Button>
        </div>
      )}

      <div className="mb-2">
        <Tooltip title="Chọn mức độ giải thích phù hợp với nền tảng kiến thức của bạn">
          <Segmented
            size="small"
            block
            value={explanationLevel}
            onChange={setExplanationLevel}
            options={EXPLANATION_LEVEL_OPTIONS}
          />
        </Tooltip>
      </div>

      <div className="mb-2.5 flex items-start gap-2">
        <Select
          size="small"
          allowClear
          placeholder="Phạm vi: Toàn bộ sách"
          value={qaChapterFilter}
          onChange={(val) => setQaChapterFilter(val ?? null)}
          className="sl-multiline-select flex-1 min-w-0"
          popupClassName="sl-multiline-select-popup"
          placement="bottomRight"
          options={effectiveChapters.map((ch) => ({
            value: ch.chapterIndex,
            label: `${ch.title} (Tr. ${ch.pdfPageStart}-${ch.pdfPageEnd})`,
          }))}
        />
        {messages.length > 0 && (
          <Popconfirm
            title="Xóa lịch sử trò chuyện?"
            description="Toàn bộ tin nhắn hỏi đáp của tài liệu này sẽ bị xóa."
            okText="Xóa"
            cancelText="Hủy"
            okButtonProps={{ danger: true }}
            onConfirm={handleClearHistory}
          >
            <Tooltip title="Xóa lịch sử trò chuyện">
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                loading={clearingHistory}
                disabled={asking || explaining}
              />
            </Tooltip>
          </Popconfirm>
        )}
        {canReindex && (
          <Tooltip title="Lập chỉ mục AI lại cho tài liệu">
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={reindexing}
              onClick={handleReindex}
            />
          </Tooltip>
        )}
      </div>

      <div ref={chatListRef} className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
        {messages.length === 0 ? (
          <div className="py-6 text-center">
            <RobotOutlined className="text-3xl text-indigo-400 mb-2" />
            <Text className="block text-xs text-slate-500 dark:text-slate-400 mb-3">
              Hỏi đáp theo nội dung sách, trích dẫn nhảy đúng trang.
            </Text>
            <div className="flex flex-wrap justify-center gap-1.5">
              {[
                'Tóm tắt nội dung chính của tài liệu này?',
                effectiveChapters[0]
                  ? `Nội dung trọng tâm của "${effectiveChapters[0].title}" là gì?`
                  : 'Các khái niệm quan trọng nhất trong sách?',
              ].map((suggestion) => (
                <Button
                  key={suggestion}
                  size="small"
                  className="text-xs! h-auto! py-1! whitespace-normal! text-left!"
                  onClick={() => handleAsk(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === 'USER';
            const confidenceMeta = !isUser && !msg.isLocalError
              ? getConfidenceMeta(msg.confidenceLevel, msg.confidenceScore, msg.isAnsweredInBook)
              : null;
            const levelTagMeta = !isUser && !msg.isLocalError
              ? getExplanationLevelTagMeta(msg.explanationLevel)
              : null;
            const currentRating = msg.feedback?.rating;
            const dislikeIssueLabel = msg.feedback?.issueType
              ? FEEDBACK_ISSUE_LABELS[msg.feedback.issueType] || msg.feedback.issueType
              : null;

            return (
              <div
                key={`${msg.messageId || msg._id || msg.createdAt || idx}_${idx}`}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[94%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                    isUser
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {!isUser && msg.retrievalWarning && (
                    <Alert type="info" showIcon message="Đang tìm theo từ khóa" className="mb-2!"
                      description="Chỉ mục ngữ nghĩa hiện chưa dùng được. Hãy kiểm tra trang trích dẫn." />
                  )}
                  {!isUser && !msg.isLocalError && msg.isAnsweredInBook === false && (
                    <Alert
                      type="warning"
                      showIcon
                      icon={<WarningOutlined />}
                      message="Chưa đủ căn cứ trong phạm vi đã chọn"
                      className="mb-2! py-1! px-2! text-xs!"
                    />
                  )}

                  {isUser ? (
                    <span>{msg.content}</span>
                  ) : (
                    <div className="max-w-none text-slate-800 dark:text-slate-100 [&_p]:my-1 [&_ul]:my-1 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-1 [&_ol]:pl-4 [&_ol]:list-decimal [&_li]:my-0.5 [&_strong]:font-semibold [&_strong]:text-slate-900 dark:[&_strong]:text-white [&_code]:bg-slate-200/80 dark:[&_code]:bg-slate-700/80 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-[12px]">
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                    </div>
                  )}

                  {!isUser && Array.isArray(msg.citations) && msg.citations.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-700 flex flex-wrap gap-1.5">
                      {msg.citations.map((cit, cIdx) => (
                        <Tooltip
                          key={`${cit.pdfPageNumber}_${cIdx}`}
                          title={cit.quoteSnippet || `Nhảy tới trang PDF ${cit.pdfPageNumber}`}
                        >
                          <Tag
                            color="blue"
                            className="cursor-pointer m-0! hover:opacity-85 transition inline-flex items-center gap-1"
                            onClick={() => goToPdfPage(cit.pdfPageNumber, cit.quoteSnippet)}
                          >
                            <CompassOutlined />
                            <span>
                              Trang PDF {cit.pdfPageNumber}
                              {cit.printedPageLabel ? ` (in ${cit.printedPageLabel})` : ''}
                            </span>
                          </Tag>
                        </Tooltip>
                      ))}
                    </div>
                  )}

                  {!isUser &&
                    Array.isArray(msg.suggestedFollowUps) &&
                    msg.suggestedFollowUps.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {msg.suggestedFollowUps.map((fup, fIdx) => (
                          <button
                            key={fIdx}
                            type="button"
                            onClick={() => handleAsk(fup)}
                            className="text-[11px] text-left bg-white dark:bg-slate-900/80 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700/80 rounded-md px-2 py-0.5 cursor-pointer transition"
                          >
                            + {fup}
                          </button>
                        ))}
                      </div>
                    )}

                  {!isUser && !msg.isLocalError && (
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/80 flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        <AiSourceTag result={msg} />
                        {confidenceMeta && (
                          <Tooltip title={confidenceMeta.tooltip}>
                            <Tag
                              color={confidenceMeta.color}
                              className="m-0! text-[10px]! leading-4! px-1.5!"
                            >
                              {confidenceMeta.label}
                            </Tag>
                          </Tooltip>
                        )}
                        {levelTagMeta && (
                          <Tag
                            color={levelTagMeta.color}
                            className="m-0! text-[10px]! leading-4! px-1.5!"
                          >
                            {levelTagMeta.label}
                          </Tag>
                        )}
                      </div>

                      <div className="flex items-center gap-1 ml-auto">
                        <Tooltip title="Câu trả lời hữu ích">
                          <Button
                            type="text"
                            size="small"
                            loading={feedbackSubmittingIdx === idx}
                            onClick={() => handleThumbUp(msg, idx)}
                            className={`h-6! w-6! min-w-6! p-0! flex items-center justify-center rounded-md ${
                              currentRating === 'UP'
                                ? 'text-emerald-600! dark:text-emerald-400! bg-emerald-50! dark:bg-emerald-950/60!'
                                : 'text-slate-500! dark:text-slate-400! hover:text-emerald-600! dark:hover:text-emerald-400!'
                            }`}
                            icon={currentRating === 'UP' ? <LikeFilled /> : <LikeOutlined />}
                          />
                        </Tooltip>
                        <Tooltip
                          title={
                            currentRating === 'DOWN' && dislikeIssueLabel
                              ? `Đã báo cáo: ${dislikeIssueLabel}`
                              : 'Báo cáo trích dẫn / giải thích chưa chính xác'
                          }
                        >
                          <Button
                            type="text"
                            size="small"
                            disabled={feedbackSubmittingIdx === idx}
                            onClick={() => openDislikeModal(msg, idx)}
                            className={`h-6! w-6! min-w-6! p-0! flex items-center justify-center rounded-md ${
                              currentRating === 'DOWN'
                                ? 'text-rose-600! dark:text-rose-400! bg-rose-50! dark:bg-rose-950/60!'
                                : 'text-slate-500! dark:text-slate-400! hover:text-rose-600! dark:hover:text-rose-400!'
                            }`}
                            icon={currentRating === 'DOWN' ? <DislikeFilled /> : <DislikeOutlined />}
                          />
                        </Tooltip>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {(asking || explaining) && (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-2">
            <Spin size="small" />
            <span>AI đang đối chiếu trang tài liệu...</span>
          </div>
        )}
      </div>

      <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-700 flex gap-2 items-end">
        <TextArea
          value={questionInput}
          onChange={(e) => setQuestionInput(e.target.value)}
          onPressEnter={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              handleAsk();
            }
          }}
          placeholder="Hỏi về nội dung sách (Enter để gửi)..."
          autoSize={{ minRows: 1, maxRows: 3 }}
          disabled={asking || explaining}
          className="text-xs!"
        />
        <Button
          type="primary"
          icon={<SendOutlined />}
          loading={asking}
          disabled={!questionInput.trim()}
          onClick={() => handleAsk()}
        />
      </div>
    </div>
  );

  const summaryTabContent = (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <Segmented
          size="small"
          value={summaryMode}
          onChange={setSummaryMode}
          options={[
            { label: 'Theo Chương', value: 'chapter' },
            { label: 'Toàn Sách', value: 'book' },
          ]}
        />
        {user?.role === 'READER' && (
          <Tooltip title="Xuất ghi chú học tập ra tệp Markdown (.md)">
            <Button
              size="small"
              icon={<DownloadOutlined />}
              disabled={summaryMode === 'chapter' ? !activeSummary : !bookSummary}
              onClick={handleExportMarkdown}
            >
              Xuất (.md)
            </Button>
          </Tooltip>
        )}
      </div>

      {summaryMode === 'chapter' ? (
        <>
          <div className="flex items-start gap-2 mb-3">
            <Select
              className="sl-multiline-select flex-1 min-w-0"
              popupClassName="sl-multiline-select-popup"
              placement="bottomRight"
              size="small"
              placeholder="Chọn chương cần tóm tắt"
              value={selectedChapterIdx}
              onChange={(val) => setSelectedChapterIdx(val)}
              options={effectiveChapters.map((ch) => ({
                value: ch.chapterIndex,
                label: `${ch.title} (Tr. ${ch.pdfPageStart}–${ch.pdfPageEnd})`,
              }))}
            />
            <Button
              size="small"
              type="primary"
              icon={<ThunderboltOutlined />}
              loading={summarizing}
              disabled={selectedChapterIdx === null}
              onClick={() => loadChapterSummary(selectedChapterIdx, true)}
            >
              Tạo lại
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
            {summarizing ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2">
                <Spin />
                <Text type="secondary" className="text-xs">
                  Đang tổng hợp ý chính & thuật ngữ...
                </Text>
              </div>
            ) : !activeSummary ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chọn một chương để xem tóm tắt có trích dẫn trang"
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <Text strong className="text-xs text-slate-700 dark:text-slate-200 truncate">
                    {activeSummary.chapterTitle}
                  </Text>
                  <span className="sl-category-pill shrink-0">
                    {activeSummary.fromCache ? 'Đã lưu' : 'Mới tạo'}
                  </span>
                </div>

                <AiSourceTag result={activeSummary} />
                <Card
                  size="small"
                  title="Tổng quan chương"
                  className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                >
                  <Paragraph className="text-[13px]! mb-0! text-slate-700 dark:text-slate-200 leading-relaxed">
                    {activeSummary.overview}
                  </Paragraph>
                </Card>

                <Card
                  size="small"
                  title="Ý chính trọng tâm"
                  className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                >
                  <div className="space-y-2">
                    {(activeSummary.keyPoints || []).map((kp, idx) => (
                      <div
                        key={idx}
                        className="flex items-start justify-between gap-2 text-[13px] bg-slate-50 dark:bg-slate-900/70 p-2.5 rounded-md border border-slate-100 dark:border-slate-700"
                      >
                        <span className="text-slate-700 dark:text-slate-200 flex-1">{kp.point}</span>
                        <Tag
                          color="blue"
                          className="cursor-pointer shrink-0 m-0!"
                          onClick={() => goToPdfPage(kp.pdfPageNumber, kp.point.slice(0, 70))}
                        >
                          Tr. {kp.pdfPageNumber}
                        </Tag>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card
                  size="small"
                  title="Thuật ngữ cốt lõi"
                  className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                >
                  <div className="space-y-2">
                    {(activeSummary.keyTerms || []).map((kt, idx) => (
                      <div
                        key={idx}
                        className="text-xs p-2 rounded-md border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-900/70"
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <Text strong className="text-xs text-indigo-700 dark:text-indigo-300">
                            {kt.term}
                          </Text>
                          <Tag
                            color="cyan"
                            className="cursor-pointer m-0!"
                            onClick={() => goToPdfPage(kt.pdfPageNumber, kt.term)}
                          >
                            Trang {kt.pdfPageNumber}
                          </Tag>
                        </div>
                        <Text className="text-xs text-slate-600 dark:text-slate-300">
                          {kt.definition}
                        </Text>
                      </div>
                    ))}
                  </div>
                </Card>

                {Array.isArray(activeSummary.selfCheckQuestions) &&
                  activeSummary.selfCheckQuestions.length > 0 && (
                    <Card
                      size="small"
                      title="Câu hỏi tự kiểm tra"
                      className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                    >
                      <ul className="pl-4 m-0 space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                        {activeSummary.selfCheckQuestions.map((q, idx) => (
                          <li key={idx} className="leading-snug">
                            <span>{q} </span>
                            <Button
                              type="link"
                              size="small"
                              className="p-0! h-auto! text-xs!"
                              onClick={() => {
                                setActiveTab('qa');
                                handleAsk(q, selectedChapterIdx);
                              }}
                            >
                              Hỏi AI
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  )}
              </>
            )}
          </div>
        </>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
          {loadingBookSummary ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2">
              <Spin />
              <Text type="secondary" className="text-xs">
                Đang tổng hợp bức tranh toàn sách & lộ trình học tập...
              </Text>
            </div>
          ) : !bookSummary ? (
            <div className="py-8 flex flex-col items-center justify-center gap-3">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Chưa có tóm tắt toàn sách"
              />
              <Button
                size="small"
                type="primary"
                icon={<ThunderboltOutlined />}
                onClick={() => loadBookSummary(true)}
              >
                Tạo tóm tắt toàn sách
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <Text strong className="text-xs text-slate-700 dark:text-slate-200 truncate">
                  {bookSummary.title || doc?.title || 'Tổng quan toàn sách'}
                </Text>
                <Tooltip title="Tạo lại tóm tắt toàn sách">
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={loadingBookSummary}
                    onClick={() => loadBookSummary(true)}
                  >
                    Làm mới
                  </Button>
                </Tooltip>
              </div>

              <AiSourceTag result={bookSummary} />
              {bookSummary.bookOverview && (
                <Card
                  size="small"
                  title="Tổng quan toàn sách"
                  className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                >
                  <Paragraph className="text-[13px]! mb-0! text-slate-700 dark:text-slate-200 leading-relaxed">
                    {bookSummary.bookOverview}
                  </Paragraph>
                </Card>
              )}

              {Array.isArray(bookSummary.coreThemes) && bookSummary.coreThemes.length > 0 && (
                <Card
                  size="small"
                  title="Chủ đề cốt lõi"
                  className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                >
                  <div className="space-y-2">
                    {bookSummary.coreThemes.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700"
                      >
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <Text strong className="text-xs text-indigo-700 dark:text-indigo-300">
                            {item.theme}
                          </Text>
                          {item.pdfPageNumber && (
                            <Tag
                              color="blue"
                              className="cursor-pointer shrink-0 m-0!"
                              onClick={() => goToPdfPage(item.pdfPageNumber, item.theme)}
                            >
                              Tr. {item.pdfPageNumber}
                            </Tag>
                          )}
                        </div>
                        <Text className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed block">
                          {item.description}
                        </Text>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {Array.isArray(bookSummary.learningRoadmap) &&
                bookSummary.learningRoadmap.length > 0 && (
                  <Card
                    size="small"
                    title="Lộ trình học tập đề xuất"
                    className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                  >
                    <ol className="m-0 pl-0 list-none space-y-2">
                      {bookSummary.learningRoadmap.map((step, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-200 leading-relaxed"
                        >
                          <span className="shrink-0 w-5 h-5 rounded-full bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700 inline-flex items-center justify-center text-[11px] font-semibold mt-0.5">
                            {idx + 1}
                          </span>
                          <span className="flex-1">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </Card>
                )}

              {Array.isArray(bookSummary.chapterSummaries) &&
                bookSummary.chapterSummaries.length > 0 && (
                  <Card
                    size="small"
                    title="Tóm tắt các chương"
                    className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
                  >
                    <div className="space-y-2">
                      {bookSummary.chapterSummaries.map((ch, idx) => (
                        <div
                          key={ch.chapterIndex ?? idx}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            if (ch.pdfPageStart) {
                              goToPdfPage(ch.pdfPageStart, ch.chapterTitle);
                            }
                          }}
                          onKeyDown={(e) => {
                            if ((e.key === 'Enter' || e.key === ' ') && ch.pdfPageStart) {
                              e.preventDefault();
                              goToPdfPage(ch.pdfPageStart, ch.chapterTitle);
                            }
                          }}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 cursor-pointer transition"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <Text strong className="text-xs text-slate-800 dark:text-slate-100">
                              {ch.chapterTitle || `Chương ${Number(ch.chapterIndex ?? idx) + 1}`}
                            </Text>
                            {ch.pdfPageStart && (
                              <Tag color="cyan" className="m-0! shrink-0 text-[11px]!">
                                Tr. {ch.pdfPageStart}
                                {ch.pdfPageEnd && ch.pdfPageEnd !== ch.pdfPageStart
                                  ? `–${ch.pdfPageEnd}`
                                  : ''}
                              </Tag>
                            )}
                          </div>
                          <Text className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed block">
                            {ch.overview}
                          </Text>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
            </>
          )}
        </div>
      )}
    </div>
  );

  const quizScopeOptions = [
    ...(validChatExchangeCount > 0
      ? [
          {
            value: 'CHAT',
            label: 'Theo nội dung vừa hỏi đáp',
          },
        ]
      : []),
    { value: 'BOOK', label: 'Toàn bộ sách' },
    ...effectiveChapters.map((ch) => ({
      value: ch.chapterIndex,
      label: ch.title,
    })),
  ];

  const quizTabContent = (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-col gap-2 mb-3">
        <Select
          size="small"
          value={quizScope}
          onChange={(val) => {
            userPickedQuizScopeRef.current = true;
            setQuizScope(val ?? 'BOOK');
          }}
          className="sl-multiline-select w-full"
          popupClassName="sl-multiline-select-popup"
          placement="bottomRight"
          options={quizScopeOptions}
        />
        <div className="flex items-center gap-2">
          <Select
            size="small"
            value={quizCount}
            onChange={setQuizCount}
            style={{ width: 96 }}
            options={[
              { value: 5, label: '5 câu' },
              { value: 10, label: '10 câu' },
            ]}
          />
          <Button
            size="small"
            type="primary"
            icon={<TrophyOutlined />}
            loading={generatingQuiz}
            onClick={handleGenerateQuiz}
            className="flex-1"
          >
            Tạo trắc nghiệm
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
        {generatingQuiz ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2">
            <Spin />
            <Text type="secondary" className="text-xs">
              Đang sinh {quizCount} câu hỏi trắc nghiệm bám sát trang tài liệu...
            </Text>
          </div>
        ) : quizResult ? (
          <div className="space-y-3">
            <Alert
              type={quizResult.percentage >= 70 ? 'success' : 'warning'}
              showIcon
              message={
                <div className="flex items-center justify-between">
                  <Text strong className="text-xs">
                    Kết quả: {quizResult.score}/{quizResult.totalQuestions} câu đúng (
                    {quizResult.percentage}%)
                  </Text>
                  <Badge
                    count={`${quizResult.percentage}%`}
                    style={{
                      backgroundColor: quizResult.percentage >= 70 ? '#16a34a' : '#d97706',
                    }}
                  />
                </div>
              }
            />

            {(quizResult.results || []).map((r, idx) => (
              <Card
                key={r.questionId || idx}
                size="small"
                className={`shadow-none! dark:bg-slate-800/70! ${
                  r.isCorrect
                    ? 'border-emerald-200! dark:border-emerald-800!'
                    : 'border-rose-200! dark:border-rose-800! bg-rose-50/50! dark:bg-rose-950/30!'
                }`}
              >
                <div className="flex items-start gap-1.5 mb-2">
                  {r.isCorrect ? (
                    <CheckCircleOutlined className="text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                  ) : (
                    <CloseCircleOutlined className="text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
                  )}
                  <Text strong className="text-xs leading-snug text-slate-800 dark:text-slate-100">
                    Câu {idx + 1}: {r.prompt}
                  </Text>
                </div>

                <div className="space-y-1 mb-2">
                  {(r.options || []).map((opt, oIdx) => {
                    const isCorrectOpt = oIdx === r.correctOptionIndex;
                    const isSelectedOpt = oIdx === r.selectedOptionIndex;
                    let cls =
                      'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200';
                    if (isCorrectOpt) {
                      cls =
                        'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-medium';
                    } else if (isSelectedOpt && !r.isCorrect) {
                      cls =
                        'bg-rose-50 dark:bg-rose-950/60 border-rose-400 dark:border-rose-700 text-rose-900 dark:text-rose-200';
                    }
                    return (
                      <div key={oIdx} className={`text-xs px-2 py-1 rounded border ${cls}`}>
                        {String.fromCharCode(65 + oIdx)}. {opt}
                      </div>
                    );
                  })}
                </div>

                <Paragraph className="text-[11px]! text-slate-600 dark:text-slate-300 mb-2!">
                  {r.explanation}
                </Paragraph>

                <Button
                  size="small"
                  type={r.isCorrect ? 'default' : 'primary'}
                  danger={!r.isCorrect}
                  ghost={!r.isCorrect}
                  icon={<CompassOutlined />}
                  onClick={() => goToPdfPage(r.sourcePdfPage, r.quoteSnippet)}
                  className="text-xs!"
                >
                  Xem lại kiến thức tại Trang {r.sourcePdfPage}
                </Button>
              </Card>
            ))}

            <Button block onClick={handleGenerateQuiz} loading={generatingQuiz}>
              Làm bộ trắc nghiệm mới
            </Button>
          </div>
        ) : currentQuiz ? (
          <div className="space-y-3">
            <AiSourceTag result={currentQuiz} />
            {currentQuiz.totalQuestions < currentQuiz.requestedCount && (
              <Alert
                type="info"
                showIcon
                message={`Chỉ có đủ căn cứ để tạo ${currentQuiz.totalQuestions}/${currentQuiz.requestedCount} câu trong phạm vi đã chọn.`}
              />
            )}
            {currentQuiz.basedOnChat && (
              <Alert
                type="info"
                showIcon
                className="py-1.5! px-2.5! text-xs!"
                message="Bộ câu hỏi được tạo bám sát các nội dung và trang tài liệu bạn vừa trao đổi với AI."
              />
            )}
            {(currentQuiz.questions || []).map((q, idx) => (
              <Card
                key={q.questionId || idx}
                size="small"
                className="shadow-none! dark:bg-slate-800/70! dark:border-slate-700!"
              >
                <Text
                  strong
                  className="text-xs block mb-2 leading-snug text-slate-800 dark:text-slate-100"
                >
                  Câu {idx + 1}: {q.prompt}
                </Text>
                <Radio.Group
                  className="flex flex-col gap-1.5!"
                  value={selectedAnswers[q.questionId]}
                  onChange={(e) =>
                    setSelectedAnswers((prev) => ({
                      ...prev,
                      [q.questionId]: e.target.value,
                    }))
                  }
                >
                  {(q.options || []).map((opt, oIdx) => (
                    <Radio
                      key={oIdx}
                      value={oIdx}
                      className="text-xs! whitespace-normal! text-slate-700! dark:text-slate-200!"
                    >
                      {String.fromCharCode(65 + oIdx)}. {opt}
                    </Radio>
                  ))}
                </Radio.Group>
              </Card>
            ))}
            <Button
              type="primary"
              block
              loading={submittingQuiz}
              onClick={handleSubmitQuiz}
            >
              Nộp bài & Chấm điểm
            </Button>
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              validChatExchangeCount > 0
                ? 'Tạo trắc nghiệm ôn lại nội dung bạn vừa hỏi đáp, hoặc đổi sang từng chương / toàn bộ sách'
                : 'Chọn chương (hoặc toàn bộ sách) và bấm "Tạo trắc nghiệm" để ôn tập'
            }
          />
        )}
      </div>
    </div>
  );

  const flashcardTabContent = (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-col gap-2 mb-3">
        <Select
          size="small"
          allowClear
          placeholder="Phạm vi: Toàn bộ sách"
          value={flashcardChapterIdx}
          onChange={(val) => setFlashcardChapterIdx(val ?? null)}
          className="sl-multiline-select w-full"
          popupClassName="sl-multiline-select-popup"
          placement="bottomRight"
          options={effectiveChapters.map((ch) => ({
            value: ch.chapterIndex,
            label: `${ch.title} (Tr. ${ch.pdfPageStart}–${ch.pdfPageEnd})`,
          }))}
        />
        <div className="flex items-center gap-2">
          <Select
            size="small"
            value={flashcardCount}
            onChange={setFlashcardCount}
            style={{ width: 96 }}
            options={[
              { value: 6, label: '6 thẻ' },
              { value: 10, label: '10 thẻ' },
            ]}
          />
          <Button
            size="small"
            type="primary"
            icon={<BulbOutlined />}
            loading={generatingFlashcards}
            onClick={handleGenerateFlashcards}
            className="flex-1"
          >
            Tạo thẻ ghi nhớ
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
        {generatingFlashcards ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2">
            <Spin />
            <Text type="secondary" className="text-xs">
              Đang sinh {flashcardCount} thẻ ghi nhớ nhanh từ sách...
            </Text>
          </div>
        ) : !currentFlashcard ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description='Chọn chương (hoặc toàn bộ sách) và bấm "Tạo thẻ ghi nhớ" để bắt đầu ôn tập'
          />
        ) : (
          <div className="space-y-3">
            <AiSourceTag result={flashSource} />
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700">
              <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                <Text strong className="text-xs text-slate-800 dark:text-slate-100">
                  Thẻ {flashcardIndex + 1} / {flashcards.length}
                </Text>
                <div className="flex items-center gap-1.5">
                  <Tag color="green" className="m-0! text-[11px]!">
                    Đã thuộc: {knownCount}
                  </Tag>
                  <Tag color="orange" className="m-0! text-[11px]!">
                    Cần ôn: {reviewCount}
                  </Tag>
                </div>
              </div>
              <Progress
                percent={Math.round((knownCount / flashcards.length) * 100)}
                showInfo={false}
                size="small"
                strokeColor="#10b981"
                className="m-0!"
              />
            </div>

            {knownCount === flashcards.length && flashcards.length > 0 && (
              <Alert
                type="success"
                showIcon
                className="text-xs!"
                message={`Xuất sắc! Bạn đã thuộc toàn bộ ${flashcards.length} thẻ ghi nhớ.`}
              />
            )}

            <div
              role="button"
              tabIndex={0}
              onClick={() => setIsCardFlipped((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setIsCardFlipped((prev) => !prev);
                }
              }}
              className={`min-h-[215px] rounded-xl border p-4 flex flex-col justify-between cursor-pointer select-none transition-all duration-200 ${
                isCardFlipped
                  ? 'bg-indigo-50/60 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700 text-slate-800 dark:text-slate-100'
                  : 'bg-slate-50 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 text-slate-800 dark:text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Tag
                    color={isCardFlipped ? 'geekblue' : 'default'}
                    className="m-0! text-[10px]!"
                  >
                    {isCardFlipped ? 'Mặt sau · Đáp án' : 'Mặt trước · Câu hỏi'}
                  </Tag>
                  {currentCardStatus === 'known' && (
                    <Tag color="green" className="m-0! text-[10px]!">
                      Đã thuộc
                    </Tag>
                  )}
                  {currentCardStatus === 'review' && (
                    <Tag color="orange" className="m-0! text-[10px]!">
                      Cần ôn lại
                    </Tag>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <SwapOutlined />
                  Lật thẻ
                </span>
              </div>

              {!isCardFlipped ? (
                <div className="my-4 flex flex-col items-center justify-center gap-3 text-center">
                  <Text
                    strong
                    className="text-sm leading-relaxed text-slate-800 dark:text-slate-100 block"
                  >
                    {currentFlashcard.front}
                  </Text>

                  {currentFlashcard.hint && (
                    <div
                      className="w-full flex flex-col items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        type="link"
                        size="small"
                        icon={<BulbOutlined />}
                        className="p-0! h-auto! text-xs!"
                        onClick={() => setShowHint((prev) => !prev)}
                      >
                        {showHint ? 'Ẩn gợi ý' : 'Xem gợi ý'}
                      </Button>
                      {showHint && (
                        <div className="w-full text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-700/70 rounded-lg px-2.5 py-1.5 text-left">
                          {currentFlashcard.hint}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="my-3 flex flex-col gap-3">
                  <div className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line">
                    {currentFlashcard.back}
                  </div>
                  {currentFlashcard.pdfPageNumber && (
                    <div
                      className="pt-2 border-t border-indigo-200/70 dark:border-indigo-800/70 flex items-center justify-between"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Button
                        size="small"
                        type="default"
                        icon={<CompassOutlined />}
                        className="text-xs!"
                        onClick={() =>
                          goToPdfPage(currentFlashcard.pdfPageNumber, currentFlashcard.front)
                        }
                      >
                        Trang PDF {currentFlashcard.pdfPageNumber}
                        {currentFlashcard.printedPageLabel
                          ? ` (in ${currentFlashcard.printedPageLabel})`
                          : ''}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                {isCardFlipped
                  ? 'Nhấn vào thẻ để quay lại mặt trước'
                  : 'Nhấn vào thẻ để lật xem đáp án'}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={() => handleMarkCard('review')}
                className={
                  currentCardStatus === 'review'
                    ? 'border-amber-500! text-amber-700! dark:text-amber-300! bg-amber-50! dark:bg-amber-950/50!'
                    : ''
                }
              >
                Cần ôn lại
              </Button>
              <Button
                size="small"
                icon={<CheckCircleOutlined />}
                onClick={() => handleMarkCard('known')}
                className={
                  currentCardStatus === 'known'
                    ? 'border-emerald-500! text-emerald-700! dark:text-emerald-300! bg-emerald-50! dark:bg-emerald-950/50!'
                    : ''
                }
              >
                Đã thuộc
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                size="small"
                icon={<LeftOutlined />}
                disabled={flashcardIndex <= 0}
                onClick={handlePrevCard}
              >
                Trước
              </Button>
              <Button
                size="small"
                type="text"
                icon={<SwapOutlined />}
                onClick={() => setIsCardFlipped((prev) => !prev)}
                className="text-xs! text-slate-600! dark:text-slate-300!"
              >
                {isCardFlipped ? 'Mặt trước' : 'Xem đáp án'}
              </Button>
              <Button
                size="small"
                disabled={flashcardIndex >= flashcards.length - 1}
                onClick={handleNextCard}
              >
                <span>Tiếp theo</span>
                <RightOutlined className="ml-1" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const tabItems = [
    {
      key: 'qa',
      label: (
        <span className="text-xs inline-flex items-center gap-1">
          <RobotOutlined />
          Hỏi đáp
        </span>
      ),
      children: qaTabContent,
    },
    {
      key: 'summary',
      label: (
        <span className="text-xs inline-flex items-center gap-1">
          <BookOutlined />
          Tóm tắt
        </span>
      ),
      children: summaryTabContent,
    },
    ...(user?.role === 'READER'
      ? [
          {
            key: 'quiz',
            label: (
              <span className="text-xs inline-flex items-center gap-1">
                <QuestionCircleOutlined />
                Trắc nghiệm
              </span>
            ),
            children: quizTabContent,
          },
          {
            key: 'flashcards',
            label: (
              <span className="text-xs inline-flex items-center gap-1">
                <IdcardOutlined />
                Thẻ ghi nhớ
              </span>
            ),
            children: flashcardTabContent,
          },
        ]
      : []),
  ];

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-900 p-3.5 overflow-hidden text-slate-800 dark:text-slate-100">
      <div className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b border-slate-100 dark:border-slate-800">
        <Space size={6}>
          <FileTextOutlined className="text-indigo-600 dark:text-indigo-400" />
          <Text strong className="text-sm text-slate-800 dark:text-slate-100">
            Trợ lý AI
          </Text>
        </Space>
        {ready ? (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <span>Sẵn sàng</span>
          </span>
        ) : (
          <Tag
            color={needsOcr ? 'warning' : statusInfo.ingestionStatus === 'FAILED' ? 'error' : 'processing'}
            className="m-0! text-[11px]!"
          >
            {needsOcr ? 'Cần OCR' : statusInfo.ingestionStatus === 'FAILED' ? 'Lỗi xử lý' : statusInfo.ingestionStatus === 'PROCESSING' ? 'Đang xử lý' : 'Đang chờ'}
          </Tag>
        )}
      </div>

      {renderStatusBanner()}

      {ready && <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        size="small"
        tabBarGutter={12}
        className="flex-1 flex flex-col min-h-0 [&_.ant-tabs-content-holder]:flex-1 [&_.ant-tabs-content-holder]:min-h-0 [&_.ant-tabs-content]:h-full [&_.ant-tabs-tabpane]:h-full"
      />}

      <Modal
        title="Báo cáo chất lượng câu trả lời AI"
        open={dislikeModal.open}
        onCancel={() => setDislikeModal((prev) => ({ ...prev, open: false }))}
        onOk={handleSubmitDislike}
        okText="Gửi phản hồi"
        cancelText="Hủy"
        confirmLoading={feedbackSubmittingIdx !== null}
        destroyOnClose
      >
        <div className="space-y-3 pt-1">
          <div>
            <Text strong className="text-xs block mb-2 text-slate-700 dark:text-slate-200">
              Vấn đề bạn gặp phải:
            </Text>
            <Radio.Group
              className="flex flex-col gap-2!"
              value={dislikeModal.issueType}
              onChange={(e) =>
                setDislikeModal((prev) => ({ ...prev, issueType: e.target.value }))
              }
            >
              {FEEDBACK_ISSUE_OPTIONS.map((opt) => (
                <Radio key={opt.value} value={opt.value} className="text-xs!">
                  {opt.label}
                </Radio>
              ))}
            </Radio.Group>
          </div>
          <div>
            <Text strong className="text-xs block mb-1.5 text-slate-700 dark:text-slate-200">
              Ghi chú bổ sung (không bắt buộc):
            </Text>
            <TextArea
              rows={3}
              maxLength={500}
              showCount
              value={dislikeModal.comment}
              onChange={(e) =>
                setDislikeModal((prev) => ({ ...prev, comment: e.target.value }))
              }
              placeholder="Ví dụ: Nội dung nằm ở trang 42 nhưng AI trích dẫn trang 38..."
              className="text-xs!"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default AiReaderPanel;
