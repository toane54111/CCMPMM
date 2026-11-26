import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Radio,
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
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloseOutlined,
  CompassOutlined,
  FileTextOutlined,
  HighlightOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  RobotOutlined,
  SendOutlined,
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

function normalizeSelectedSnippet(selectedSnippet, activePdfPage) {
  if (!selectedSnippet) return null;
  if (typeof selectedSnippet === 'string') {
    const text = selectedSnippet.trim();
    if (!text) return null;
    return { text, pageNumber: Number(activePdfPage) || 1 };
  }
  if (typeof selectedSnippet === 'object') {
    const text = String(selectedSnippet.text || '').trim();
    if (!text) return null;
    return {
      text,
      pageNumber: Number(selectedSnippet.pageNumber || activePdfPage) || 1,
    };
  }
  return null;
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
  });

  // Q&A state
  const [messages, setMessages] = useState([]);
  const [questionInput, setQuestionInput] = useState('');
  const [qaChapterFilter, setQaChapterFilter] = useState(null);
  const [asking, setAsking] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const chatEndRef = useRef(null);

  // Summary state
  const [selectedChapterIdx, setSelectedChapterIdx] = useState(null);
  const [summaryMap, setSummaryMap] = useState({});
  const [summarizing, setSummarizing] = useState(false);

  // Quiz state
  const [quizChapterIdx, setQuizChapterIdx] = useState(null);
  const [quizCount, setQuizCount] = useState(5);
  const [currentQuiz, setCurrentQuiz] = useState(null);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [quizResult, setQuizResult] = useState(null);
  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [reindexing, setReindexing] = useState(false);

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
    () => normalizeSelectedSnippet(selectedSnippet, activePdfPage),
    [selectedSnippet, activePdfPage]
  );

  const canReindex = ['LIBRARIAN', 'ADMIN', 'LECTURER'].includes(user?.role);

  const fetchStatus = useCallback(async () => {
    if (!docId) return;
    try {
      const res = await axiosClient.get(`/ai-reader/${docId}/status`);
      const data = res?.data;
      if (data) {
        setStatusInfo({
          ingestionStatus: data.ingestionStatus,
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
    if (statusInfo.ingestionStatus !== 'PROCESSING') return undefined;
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
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, asking, explaining]);

  const handleReindex = async () => {
    if (!docId) return;
    setReindexing(true);
    try {
      await axiosClient.post(`/ai-reader/${docId}/reindex`, { sync: true });
      message.success('Đã lập chỉ mục AI hoàn tất!');
      setSummaryMap({});
      await fetchStatus();
    } catch (err) {
      message.error(err.message || 'Không thể lập chỉ mục lại tài liệu');
    } finally {
      setReindexing(false);
    }
  };

  const handleAsk = async (overrideQuestion) => {
    const q = String(overrideQuestion ?? questionInput).trim();
    if (!q || !docId) return;
    if (!overrideQuestion) setQuestionInput('');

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
        chapterIndex: qaChapterFilter,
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
    const { text, pageNumber } = normalizedSnippet;
    setActiveTab('qa');
    setExplaining(true);

    setMessages((prev) => [
      ...prev,
      {
        role: 'USER',
        mode: 'EXPLAIN_SELECTION',
        content: `Giải thích đoạn tại Trang PDF ${pageNumber}: "${text.slice(0, 160)}${text.length > 160 ? '...' : ''}"`,
        createdAt: new Date().toISOString(),
      },
    ]);

    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/explain-selection`, {
        selectedText: text,
        pdfPageNumber: pageNumber,
      });
      const data = res?.data;
      setMessages((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          mode: 'EXPLAIN_SELECTION',
          content: data?.answerMarkdown || '',
          isAnsweredInBook: true,
          citations: data?.citations || [{ pdfPageNumber: pageNumber, quoteSnippet: text.slice(0, 180) }],
          suggestedFollowUps: data?.suggestedFollowUps || [],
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

  const loadChapterSummary = useCallback(
    async (chapIdx) => {
      if (!docId || chapIdx === null || chapIdx === undefined || !isAuthenticated) return;
      if (summaryMap[chapIdx]) return;
      setSummarizing(true);
      try {
        const res = await axiosClient.post(`/ai-reader/${docId}/summarize-chapter`, {
          chapterIndex: chapIdx,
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

  useEffect(() => {
    if (activeTab === 'summary' && selectedChapterIdx !== null) {
      loadChapterSummary(selectedChapterIdx);
    }
  }, [activeTab, selectedChapterIdx, loadChapterSummary]);

  const handleGenerateQuiz = async () => {
    if (!docId) return;
    setGeneratingQuiz(true);
    setQuizResult(null);
    setSelectedAnswers({});
    try {
      const res = await axiosClient.post(`/ai-reader/${docId}/quiz/generate`, {
        chapterIndex: quizChapterIdx,
        count: quizCount,
      });
      setCurrentQuiz(res?.data || null);
    } catch (err) {
      message.error(err.message || 'Không thể tạo bài quiz ôn tập');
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
      message.error(err.message || 'Không thể chấm điểm quiz');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const renderStatusBanner = () => {
    const st = statusInfo.ingestionStatus;
    if (st === 'PROCESSING' || st === 'PENDING') {
      return (
        <Alert
          type="info"
          showIcon
          icon={<Spin size="small" />}
          className="mb-2!"
          message={
            <span className="text-xs">
              AI đang phân tích & lập chỉ mục từng trang PDF ({st})...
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
          message={<span className="text-xs">Lỗi lập chỉ mục AI: {statusInfo.ingestionError || 'Không xác định'}</span>}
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
      <div className="h-full flex flex-col items-center justify-center p-4 bg-white rounded-xl border border-slate-200 text-center">
        <RobotOutlined className="text-4xl text-indigo-500 mb-3" />
        <Text strong className="text-base mb-1">
          Trợ lý AI Đọc hiểu SmartLib
        </Text>
        <Paragraph type="secondary" className="text-xs mb-3">
          Vui lòng đăng nhập để sử dụng Hỏi đáp trích dẫn trang, Tóm tắt chương và Quiz ôn tập.
        </Paragraph>
        <Button type="primary" href="/login">
          Đăng nhập ngay
        </Button>
      </div>
    );
  }

  const activeSummary = selectedChapterIdx !== null ? summaryMap[selectedChapterIdx] : null;

  const qaTabContent = (
    <div className="flex flex-col h-full min-h-0">
      {normalizedSnippet && (
        <div className="mb-2.5 p-2.5 rounded-lg bg-amber-50 border border-amber-300 shadow-xs">
          <div className="flex items-center justify-between gap-2 mb-1">
            <Space size={6}>
              <HighlightOutlined className="text-amber-600" />
              <Text strong className="text-xs text-amber-900">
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
          <Text className="text-xs text-slate-700 block line-clamp-2 italic mb-2">
            &ldquo;{normalizedSnippet.text}&rdquo;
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

      <div className="mb-2 flex items-center gap-2">
        <Select
          size="small"
          allowClear
          placeholder="Phạm vi: Toàn bộ tài liệu"
          value={qaChapterFilter}
          onChange={(val) => setQaChapterFilter(val ?? null)}
          className="flex-1"
          options={effectiveChapters.map((ch) => ({
            value: ch.chapterIndex,
            label: `${ch.title} (Tr. ${ch.pdfPageStart}-${ch.pdfPageEnd})`,
          }))}
        />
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

      <div className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-0">
        {messages.length === 0 ? (
          <div className="py-6 text-center">
            <RobotOutlined className="text-3xl text-indigo-400 mb-2" />
            <Text className="block text-xs text-slate-500 mb-3">
              Đặt câu hỏi về nội dung giáo trình. Mọi câu trả lời đều kèm trích dẫn nhảy tới đúng trang PDF.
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
            return (
              <div
                key={`${msg.createdAt || idx}_${idx}`}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[94%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                    isUser
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  {!isUser && msg.isAnsweredInBook === false && (
                    <Alert
                      type="warning"
                      showIcon
                      icon={<WarningOutlined />}
                      message="Ngoài phạm vi giáo trình"
                      className="mb-2! py-1! px-2! text-xs!"
                    />
                  )}

                  {isUser ? (
                    <span>{msg.content}</span>
                  ) : (
                    <div className="prose prose-xs max-w-none prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                    </div>
                  )}

                  {!isUser && Array.isArray(msg.citations) && msg.citations.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-slate-200/80 flex flex-wrap gap-1.5">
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
                            className="text-[11px] text-left bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md px-2 py-0.5 cursor-pointer transition"
                          >
                            + {fup}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              </div>
            );
          })
        )}

        {(asking || explaining) && (
          <div className="flex items-center gap-2 text-xs text-slate-500 px-2">
            <Spin size="small" />
            <span>AI đang đối chiếu trang tài liệu...</span>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      <div className="pt-2 mt-2 border-t border-slate-200 flex gap-2 items-end">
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
      <div className="flex items-center gap-2 mb-3">
        <Select
          className="flex-1"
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
          onClick={() => {
            setSummaryMap((prev) => {
              const next = { ...prev };
              delete next[selectedChapterIdx];
              return next;
            });
            loadChapterSummary(selectedChapterIdx);
          }}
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
            <div className="flex items-center justify-between">
              <Tag color={activeSummary.fromCache ? 'green' : 'geekblue'}>
                {activeSummary.fromCache ? 'Cache Hit (<100ms)' : 'Mới tổng hợp'}
                {activeSummary.latencyMs !== undefined ? ` • ${activeSummary.latencyMs}ms` : ''}
              </Tag>
              <Text type="secondary" className="text-[11px]">
                {activeSummary.chapterTitle}
              </Text>
            </div>

            <Card size="small" title="Tổng quan chương" className="shadow-none!">
              <Paragraph className="text-xs! mb-0! text-slate-700 leading-relaxed">
                {activeSummary.overview}
              </Paragraph>
            </Card>

            <Card size="small" title="Ý chính trọng tâm" className="shadow-none!">
              <div className="space-y-2">
                {(activeSummary.keyPoints || []).map((kp, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-2 text-xs bg-slate-50 p-2 rounded-md border border-slate-100"
                  >
                    <span className="text-slate-700 flex-1">{kp.point}</span>
                    <Tag
                      color="blue"
                      className="cursor-pointer shrink-0 m-0!"
                      onClick={() => goToPdfPage(kp.pdfPageNumber, kp.point.slice(0, 70))}
                    >
                      Trang {kp.pdfPageNumber}
                    </Tag>
                  </div>
                ))}
              </div>
            </Card>

            <Card size="small" title="Thuật ngữ cốt lõi" className="shadow-none!">
              <div className="space-y-2">
                {(activeSummary.keyTerms || []).map((kt, idx) => (
                  <div
                    key={idx}
                    className="text-xs p-2 rounded-md border border-slate-100 bg-white"
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <Text strong className="text-xs text-indigo-700">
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
                    <Text className="text-xs text-slate-600">{kt.definition}</Text>
                  </div>
                ))}
              </div>
            </Card>

            {Array.isArray(activeSummary.selfCheckQuestions) &&
              activeSummary.selfCheckQuestions.length > 0 && (
                <Card size="small" title="Câu hỏi tự kiểm tra" className="shadow-none!">
                  <ul className="pl-4 m-0 space-y-1.5 text-xs text-slate-700">
                    {activeSummary.selfCheckQuestions.map((q, idx) => (
                      <li key={idx} className="leading-snug">
                        <span>{q} </span>
                        <Button
                          type="link"
                          size="small"
                          className="p-0! h-auto! text-xs!"
                          onClick={() => {
                            setActiveTab('qa');
                            handleAsk(q);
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
    </div>
  );

  const quizTabContent = (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Select
          size="small"
          allowClear
          placeholder="Toàn bộ sách"
          value={quizChapterIdx}
          onChange={(val) => setQuizChapterIdx(val ?? null)}
          className="flex-1 min-w-[140px]"
          options={effectiveChapters.map((ch) => ({
            value: ch.chapterIndex,
            label: ch.title,
          }))}
        />
        <Select
          size="small"
          value={quizCount}
          onChange={setQuizCount}
          style={{ width: 92 }}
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
        >
          Tạo Quiz
        </Button>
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
                className={`shadow-none! ${
                  r.isCorrect ? 'border-emerald-200!' : 'border-rose-200! bg-rose-50/30!'
                }`}
              >
                <div className="flex items-start gap-1.5 mb-2">
                  {r.isCorrect ? (
                    <CheckCircleOutlined className="text-emerald-600 mt-0.5 shrink-0" />
                  ) : (
                    <CloseCircleOutlined className="text-rose-600 mt-0.5 shrink-0" />
                  )}
                  <Text strong className="text-xs leading-snug">
                    Câu {idx + 1}: {r.prompt}
                  </Text>
                </div>

                <div className="space-y-1 mb-2">
                  {(r.options || []).map((opt, oIdx) => {
                    const isCorrectOpt = oIdx === r.correctOptionIndex;
                    const isSelectedOpt = oIdx === r.selectedOptionIndex;
                    let cls = 'bg-white border-slate-200 text-slate-700';
                    if (isCorrectOpt) {
                      cls = 'bg-emerald-50 border-emerald-400 text-emerald-900 font-medium';
                    } else if (isSelectedOpt && !r.isCorrect) {
                      cls = 'bg-rose-50 border-rose-400 text-rose-900';
                    }
                    return (
                      <div key={oIdx} className={`text-xs px-2 py-1 rounded border ${cls}`}>
                        {String.fromCharCode(65 + oIdx)}. {opt}
                      </div>
                    );
                  })}
                </div>

                <Paragraph className="text-[11px]! text-slate-600 mb-2!">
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
              Làm bộ Quiz mới
            </Button>
          </div>
        ) : currentQuiz ? (
          <div className="space-y-3">
            {(currentQuiz.questions || []).map((q, idx) => (
              <Card key={q.questionId || idx} size="small" className="shadow-none!">
                <Text strong className="text-xs block mb-2 leading-snug">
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
                    <Radio key={oIdx} value={oIdx} className="text-xs! whitespace-normal!">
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
            description='Chọn chương (hoặc toàn bộ sách) và bấm "Tạo Quiz" để ôn tập'
          />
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
          Hỏi đáp (RAG)
        </span>
      ),
      children: qaTabContent,
    },
    {
      key: 'summary',
      label: (
        <span className="text-xs inline-flex items-center gap-1">
          <BookOutlined />
          Tóm tắt Chương
        </span>
      ),
      children: summaryTabContent,
    },
    {
      key: 'quiz',
      label: (
        <span className="text-xs inline-flex items-center gap-1">
          <QuestionCircleOutlined />
          Quiz Ôn tập
        </span>
      ),
      children: quizTabContent,
    },
  ];

  return (
    <div className="h-full flex flex-col bg-white rounded-xl border border-slate-200 p-3 overflow-hidden">
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100">
        <Space size={6}>
          <FileTextOutlined className="text-indigo-600" />
          <Text strong className="text-sm text-slate-800">
            Trợ lý AI Đọc hiểu
          </Text>
        </Space>
        <Tag
          color={
            statusInfo.ingestionStatus === 'READY'
              ? 'success'
              : statusInfo.ingestionStatus === 'FAILED'
              ? 'error'
              : 'processing'
          }
          className="m-0! text-[11px]!"
        >
          {statusInfo.ingestionStatus === 'READY'
            ? `Sẵn sàng (${statusInfo.chunksCount || effectiveChapters.length || 1} phần)`
            : statusInfo.ingestionStatus}
        </Tag>
      </div>

      {renderStatusBanner()}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        size="small"
        className="flex-1 flex flex-col min-h-0 [&_.ant-tabs-content-holder]:flex-1 [&_.ant-tabs-content-holder]:min-h-0 [&_.ant-tabs-content]:h-full [&_.ant-tabs-tabpane]:h-full"
      />
    </div>
  );
}

export default AiReaderPanel;
