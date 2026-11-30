import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  List,
  message,
  Row,
  Segmented,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from 'antd';
import {
  BookOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExperimentOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  InboxOutlined,
  ReadOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;
const { Dragger } = Upload;

const SAMPLE_SYLLABI = [
  {
    key: 'os',
    label: 'IT301 - Hệ điều hành & Cấu trúc dữ liệu',
    courseCode: 'IT301',
    courseName: 'Hệ điều hành & Cấu trúc dữ liệu',
    text: `ĐỀ CƯƠNG HỌC PHẦN: IT301 - Hệ điều hành & Cấu trúc dữ liệu
Tài liệu tham khảo:
- Think OS: A Brief Introduction to Operating Systems (ISBN: 9781491952856)
- Open Data Structures (C++ Edition)

Nội dung theo tuần:
Tuần 1: Tiến trình, bộ nhớ ảo và cấp phát bộ nhớ
Tuần 2: Đồng bộ hóa tiến trình với Semaphore & Mutex
Tuần 3: Cây tìm kiếm, bảng băm và đồ thị`,
  },
  {
    key: 'se_ai',
    label: 'SE402 - Công nghệ Phần mềm & AI RAG',
    courseCode: 'SE402',
    courseName: 'Công nghệ Phần mềm & AI RAG',
    text: `ĐỀ CƯƠNG HỌC PHẦN: SE402 - Công nghệ Phần mềm & AI RAG
Tài liệu tham khảo:
- Pro Git (2nd Edition) (ISBN: 9781484200773)
- Retrieval-Augmented Generation for Large Language Models

Nội dung theo tuần:
Tuần 1: Quản lý mã nguồn Git & quy trình phát triển nhóm
Tuần 2: Kiến trúc Microservices & kiểm thử tự động
Tuần 3: Vector Database và hệ thống AI RAG trích dẫn trang`,
  },
  {
    key: 'gap',
    label: 'MK205 - Chủ đề chưa có trong kho',
    courseCode: 'MK205',
    courseName: 'Nghệ thuật Thủ công & Công nghệ Sinh học',
    text: `ĐỀ CƯƠNG HỌC PHẦN: MK205
Tuần 1: Giao thức mạng TCP/IP cơ bản
Tuần 2: Nghệ thuật gốm sứ Raku truyền thống Kyoto
Tuần 3: Phẫu thuật vi mô robot ứng dụng vật liệu nano lượng tử`,
  },
];

export default function SyllabusMatcherPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [syllabusText, setSyllabusText] = useState('');
  const [fileList, setFileList] = useState([]);
  const [inputMode, setInputMode] = useState('text');
  const [activeAnalysis, setActiveAnalysis] = useState(null);
  const [reservingBookId, setReservingBookId] = useState(null);

  const historyQuery = useQuery({
    queryKey: ['syllabus-history'],
    queryFn: async () => {
      const res = await axiosClient.get('/syllabus/history?limit=15');
      return res?.data || [];
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: async () => {
      const formData = new FormData();
      if (fileList.length > 0 && fileList[0].originFileObj) {
        formData.append('file', fileList[0].originFileObj);
      }
      if (syllabusText.trim()) {
        formData.append('syllabusText', syllabusText.trim());
      }
      if (courseCode.trim()) {
        formData.append('courseCode', courseCode.trim());
      }
      if (courseName.trim()) {
        formData.append('courseName', courseName.trim());
      }

      const res = await axiosClient.post('/syllabus/analyze', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res?.data;
    },
    onSuccess: (data) => {
      setActiveAnalysis(data);
      message.success('Phân tích đề cương và đối chiếu kho sách hoàn tất!');
      queryClient.invalidateQueries({ queryKey: ['syllabus-history'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể phân tích đề cương');
    },
  });

  const handleLoadSample = (sample) => {
    setCourseCode(sample.courseCode);
    setCourseName(sample.courseName);
    setSyllabusText(sample.text);
    setFileList([]);
    setInputMode('text');
    message.info(`Đã nạp đề cương mẫu: ${sample.courseCode}`);
  };

  const handleReserveBook = async (bookTitleId, bookTitle) => {
    if (!bookTitleId) return;
    setReservingBookId(String(bookTitleId));
    try {
      const res = await axiosClient.post('/reservations', { bookTitleId });
      const data = res?.data;
      if (data?.status === 'WAITLISTED') {
        message.success(
          `Đã xếp hàng chờ "${bookTitle}" ở vị trí #${data.queuePosition || 1}`
        );
      } else {
        message.success(
          `Đã đặt giữ thành công "${bookTitle}"! Kiểm tra tại mục Mượn & Đặt giữ.`
        );
      }
    } catch (err) {
      message.error(err.message || 'Không thể đặt giữ sách lúc này');
    } finally {
      setReservingBookId(null);
    }
  };

  const handleSelectHistory = async (item) => {
    try {
      const res = await axiosClient.get(`/syllabus/${item._id}`);
      setActiveAnalysis(res?.data || item);
    } catch (err) {
      setActiveAnalysis(item);
    }
  };

  const recs = activeAnalysis?.matchedRecommendations || [];
  const inStockCount = recs.filter((r) => r.availabilityStatus === 'IN_STOCK').length;
  const outStockCount = recs.filter((r) => r.availabilityStatus === 'OUT_OF_STOCK').length;
  const digitalOnlyCount = recs.filter((r) => r.availabilityStatus === 'DIGITAL_ONLY').length;
  const unmatchedTopics = activeAnalysis?.unmatchedTopics || [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Title level={3} className="m-0!">
          <FileSearchOutlined className="mr-2 text-indigo-600" />
          AI Gợi ý theo Đề cương
        </Title>
      </div>

      <Row gutter={[20, 20]}>
        <Col xs={24} lg={9}>
          <div className="space-y-4">
            <Card
              className="shadow-sm border-slate-200 rounded-xl"
              title="Nhập Đề cương"
            >
              <div className="space-y-4">
                <div>
                  <Text strong className="text-xs text-slate-600 block mb-2">
                    Đề cương mẫu:
                  </Text>
                  <div className="flex flex-col gap-2">
                    {SAMPLE_SYLLABI.map((s) => {
                      const isPicked = courseCode === s.courseCode && syllabusText === s.text;
                      return (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => handleLoadSample(s)}
                          className={`w-full text-left px-3 py-2 rounded-lg border transition cursor-pointer flex items-center gap-2 ${
                            isPicked
                              ? 'border-indigo-400 bg-indigo-50/60 text-indigo-950'
                              : 'border-slate-200 bg-white hover:border-indigo-300 hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <ExperimentOutlined className="text-indigo-600 shrink-0" />
                          <span className="text-xs leading-snug font-medium whitespace-normal">
                            {s.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Divider className="my-2!" />

                <Row gutter={10}>
                  <Col span={9}>
                    <Text className="text-xs text-slate-600 block mb-1">Mã môn</Text>
                    <Input
                      placeholder="VD: IT301"
                      value={courseCode}
                      onChange={(e) => setCourseCode(e.target.value)}
                    />
                  </Col>
                  <Col span={15}>
                    <Text className="text-xs text-slate-600 block mb-1">Tên môn học</Text>
                    <Input
                      placeholder="VD: Hệ điều hành"
                      value={courseName}
                      onChange={(e) => setCourseName(e.target.value)}
                    />
                  </Col>
                </Row>

                <div className="space-y-2.5">
                  <Segmented
                    block
                    value={inputMode}
                    onChange={setInputMode}
                    options={[
                      { label: 'Dán nội dung văn bản', value: 'text' },
                      { label: 'Tải tệp (.pdf / .docx)', value: 'file' },
                    ]}
                  />

                  {inputMode === 'file' ? (
                    <Dragger
                      multiple={false}
                      maxCount={1}
                      accept=".pdf,.docx,.txt,.md"
                      fileList={fileList}
                      beforeUpload={() => false}
                      onChange={({ fileList: nextList }) => setFileList(nextList.slice(-1))}
                      className="bg-slate-50!"
                    >
                      <p className="ant-upload-drag-icon mb-1!">
                        <InboxOutlined className="text-indigo-500!" />
                      </p>
                      <p className="ant-upload-text text-sm!">
                        Kéo thả hoặc bấm chọn tệp đề cương (.pdf, .docx, .txt)
                      </p>
                      <p className="ant-upload-hint text-xs!">
                        AI sẽ tự bóc tách ISBN tham khảo và danh sách chủ đề tuần học
                      </p>
                    </Dragger>
                  ) : (
                    <TextArea
                      rows={5}
                      placeholder="Dán nội dung đề cương hoặc chủ đề các tuần học..."
                      value={syllabusText}
                      onChange={(e) => setSyllabusText(e.target.value)}
                    />
                  )}
                </div>

                <Button
                  type="primary"
                  size="large"
                  block
                  icon={<FileSearchOutlined />}
                  loading={analyzeMutation.isPending}
                  disabled={fileList.length === 0 && syllabusText.trim().length < 10}
                  onClick={() => analyzeMutation.mutate()}
                >
                  Phân tích Đề cương
                </Button>
              </div>
            </Card>

            <Card
              className="shadow-sm border-slate-200 rounded-xl"
              title={
                <Space>
                  <HistoryOutlined className="text-indigo-600" />
                  <span>Lịch sử Phân tích gần đây</span>
                </Space>
              }
            >
              {historyQuery.isLoading ? (
                <div className="py-6 text-center">
                  <Spin />
                </div>
              ) : (
                <List
                  size="small"
                  dataSource={historyQuery.data || []}
                  locale={{ emptyText: 'Chưa có lịch sử phân tích nào' }}
                  renderItem={(item) => {
                    const isSelected = activeAnalysis?._id === item._id;
                    return (
                      <List.Item
                        onClick={() => handleSelectHistory(item)}
                        className={`cursor-pointer rounded-lg px-2.5 transition ${
                          isSelected ? 'bg-indigo-50 border border-indigo-200' : 'hover:bg-slate-50'
                        }`}
                      >
                        <List.Item.Meta
                          title={
                            <div className="flex items-center justify-between gap-2">
                              <Text strong className="text-xs truncate">
                                {item.courseCode ? `[${item.courseCode}] ` : ''}
                                {item.courseName || item.sourceFileName}
                              </Text>
                              <Tag color="blue" className="m-0! text-[11px]">
                                {item.matchedRecommendations?.length || 0} sách
                              </Tag>
                            </div>
                          }
                          description={
                            <Text type="secondary" className="text-[11px]">
                              {dayjs(item.createdAt).format('DD/MM/YYYY HH:mm')} •{' '}
                              {item.unmatchedTopics?.length || 0} chủ đề chưa có sách
                            </Text>
                          }
                        />
                      </List.Item>
                    );
                  }}
                />
              )}
            </Card>
          </div>
        </Col>

        <Col xs={24} lg={15}>
          {analyzeMutation.isPending ? (
            <Card className="shadow-sm border-slate-200 rounded-xl py-16 text-center">
              <Spin size="large" />
              <div className="mt-4 text-slate-600 font-medium">
                Đang bóc tách đề cương và đối chiếu 3 tầng với kho sách vật lý & PDF số...
              </div>
            </Card>
          ) : !activeAnalysis ? (
            <Card className="shadow-xs border-slate-200 rounded-xl">
              <div className="space-y-4 py-1">
                <Title level={4} className="m-0!">
                  Quy trình đối chiếu 3 bước
                </Title>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-xs text-indigo-700">1. Nạp đề cương</div>
                    <div className="text-xs text-slate-600">
                      Chọn mẫu, dán văn bản hoặc tải .pdf / .docx.
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-xs text-indigo-700">2. AI đối chiếu</div>
                    <div className="text-xs text-slate-600">
                      Bóc tách ISBN và chủ đề từng tuần khớp kho sách.
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="font-semibold text-xs text-indigo-700">3. Nhận danh mục</div>
                    <div className="text-xs text-slate-600">
                      Đặt giữ bản in, đọc PDF ngay hoặc báo thiếu kho.
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <CheckCircleOutlined /> Còn trên kệ → Đặt giữ
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                    <SwapOutlined /> Hết bản in → PDF / Sách thay thế
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200">
                    <WarningOutlined /> Thiếu kho → Báo Thủ thư
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {(historyQuery.data || []).length > 0 ? (
                    <div className="space-y-2 w-full pt-2 border-t border-slate-100">
                      <div className="text-xs font-semibold text-slate-700">
                        Kết quả phân tích gần đây:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {(historyQuery.data || []).slice(0, 4).map((item) => (
                          <Button
                            key={item._id}
                            size="small"
                            icon={<HistoryOutlined className="text-indigo-600" />}
                            onClick={() => handleSelectHistory(item)}
                          >
                            {item.courseCode ? `[${item.courseCode}] ` : ''}
                            {item.courseName || item.sourceFileName}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="w-full pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                      <Text type="secondary" className="text-xs">
                        Chưa có kết quả nào — thử nạp nhanh mẫu IT301 rồi bấm Phân tích Đề cương.
                      </Text>
                      <Button
                        type="primary"
                        icon={<ExperimentOutlined />}
                        onClick={() => handleLoadSample(SAMPLE_SYLLABI[0])}
                      >
                        Nạp mẫu IT301
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </Card>
          ) : (
            <div className="space-y-4">
              <Card className="shadow-sm border-slate-200 rounded-xl">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <Space wrap>
                      {activeAnalysis.courseCode && (
                        <Tag color="indigo" className="font-semibold">
                          {activeAnalysis.courseCode}
                        </Tag>
                      )}
                      <Title level={4} className="m-0!">
                        {activeAnalysis.courseName || 'Kết quả Đối chiếu Đề cương'}
                      </Title>
                    </Space>
                    <div className="text-xs text-slate-500 mt-1">
                      Nguồn: {activeAnalysis.sourceFileName} • Phân tích lúc{' '}
                      {dayjs(activeAnalysis.createdAt).format('DD/MM/YYYY HH:mm')}
                    </div>
                  </div>
                  <Space wrap>
                    <Tag color="green">Còn bản in: {inStockCount}</Tag>
                    <Tag color="orange">Hết bản in: {outStockCount}</Tag>
                    <Tag color="blue">Chỉ bản PDF: {digitalOnlyCount}</Tag>
                    <Tag color={unmatchedTopics.length > 0 ? 'red' : 'default'}>
                      Thiếu kho: {unmatchedTopics.length}
                    </Tag>
                  </Space>
                </div>

                {(activeAnalysis.weeklyTopics?.length > 0 ||
                  activeAnalysis.extractedReferences?.length > 0) && (
                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Text strong className="text-xs text-slate-600 uppercase block mb-2">
                        Chủ đề tuần học bóc tách ({activeAnalysis.weeklyTopics?.length || 0})
                      </Text>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {(activeAnalysis.weeklyTopics || []).map((t, idx) => (
                          <div
                            key={`${t.weekLabel}-${idx}`}
                            className="text-xs p-2 rounded bg-slate-50 border border-slate-100"
                          >
                            <Text strong className="text-indigo-700!">
                              {t.weekLabel}:
                            </Text>{' '}
                            <span>{t.topicTitle}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <Text strong className="text-xs text-slate-600 uppercase block mb-2">
                        Tài liệu tham khảo trích xuất ({activeAnalysis.extractedReferences?.length || 0})
                      </Text>
                      {activeAnalysis.extractedReferences?.length > 0 ? (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                          {activeAnalysis.extractedReferences.map((r, idx) => (
                            <div
                              key={`${r.rawTitle}-${idx}`}
                              className="text-xs p-2 rounded bg-slate-50 border border-slate-100 flex items-start justify-between gap-2"
                            >
                              <div>
                                <div className="font-medium text-slate-800">{r.rawTitle}</div>
                                {(r.authors || r.isbn) && (
                                  <div className="text-[11px] text-slate-500">
                                    {[r.authors, r.isbn ? `ISBN: ${r.isbn}` : '']
                                      .filter(Boolean)
                                      .join(' • ')}
                                  </div>
                                )}
                              </div>
                              <Tag
                                color={r.matchedInLibrary ? 'green' : 'default'}
                                className="m-0! shrink-0 text-[11px]"
                              >
                                {r.matchedInLibrary ? 'Có trong kho' : 'Chưa khớp'}
                              </Tag>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <Text type="secondary" className="text-xs">
                          Không phát hiện danh mục tài liệu tham khảo tường minh — hệ thống đã đối chiếu ngữ nghĩa theo chủ đề từng tuần.
                        </Text>
                      )}
                    </div>
                  </div>
                )}
              </Card>

              {unmatchedTopics.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  icon={<WarningOutlined />}
                  className="rounded-xl!"
                  message={
                    <Text strong>
                      Cảnh báo: {unmatchedTopics.length} chủ đề "Chưa có trong kho"
                    </Text>
                  }
                  description={
                    <div className="mt-2 space-y-2">
                      <Text className="text-xs text-slate-600 block">
                        Hệ thống áp dụng nguyên tắc Zero-Hallucination (không tự bịa sách ngoài thư viện) và đã ghi nhận nhu cầu bổ sung cho Thủ thư:
                      </Text>
                      {unmatchedTopics.map((ut, idx) => (
                        <div
                          key={`${ut.topicTitle}-${idx}`}
                          className="p-2.5 bg-white rounded-lg border border-amber-200 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <Tag color="red" className="mr-2">
                              Chưa có trong kho
                            </Tag>
                            <Text strong className="text-xs">
                              {ut.topicTitle}
                            </Text>
                            {ut.suggestedPurchaseTitle && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Đề xuất bổ sung: {ut.suggestedPurchaseTitle}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  }
                />
              )}

              <Card
                className="shadow-sm border-slate-200 rounded-xl"
                title={
                  <Space>
                    <BookOutlined className="text-indigo-600" />
                    <span>Tài liệu Phù hợp trong Thư viện ({recs.length})</span>
                  </Space>
                }
              >
                {recs.length === 0 ? (
                  <Empty description="Không tìm thấy tài liệu phù hợp trong kho thư viện" />
                ) : (
                  <div className="space-y-4">
                    {recs.map((rec, idx) => {
                      const isInStock = rec.availabilityStatus === 'IN_STOCK';
                      const isOutOfStock = rec.availabilityStatus === 'OUT_OF_STOCK';
                      const isDigitalOnly = rec.availabilityStatus === 'DIGITAL_ONLY';

                      return (
                        <div
                          key={`${rec.bookTitleId || rec.digitalDocumentId || idx}`}
                          className={`p-4 rounded-xl border transition ${
                            isInStock
                              ? 'border-emerald-200 bg-emerald-50/30'
                              : isOutOfStock
                              ? 'border-amber-200 bg-amber-50/30'
                              : 'border-blue-200 bg-blue-50/30'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-1 flex-1 min-w-[240px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  color={
                                    isInStock ? 'green' : isOutOfStock ? 'orange' : 'blue'
                                  }
                                />
                                <Text strong className="text-base text-slate-900">
                                  {rec.matchedTitle}
                                </Text>
                                <Tag
                                  color={
                                    rec.matchSource === 'EXPLICIT_REFERENCE'
                                      ? 'purple'
                                      : 'geekblue'
                                  }
                                >
                                  {rec.matchSource === 'EXPLICIT_REFERENCE'
                                    ? 'Tài liệu trong Đề cương'
                                    : 'Khớp Chủ đề Ngữ nghĩa'}
                                </Tag>
                              </div>

                              <Paragraph className="text-xs text-slate-600 m-0!">
                                {rec.aiReason}
                              </Paragraph>

                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {(rec.relevantWeeks || []).map((w, wIdx) => (
                                  <Tag key={wIdx} className="text-[11px] bg-white">
                                    {w}
                                  </Tag>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-2 shrink-0">
                              {isInStock && (
                                <Tag
                                  icon={<CheckCircleOutlined />}
                                  color="success"
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Còn {rec.availableCopiesSnapshot} cuốn -{' '}
                                  {rec.shelfLocationLabel || 'Tại kệ thư viện'}
                                </Tag>
                              )}

                              {isOutOfStock && (
                                <Tag
                                  icon={<ClockCircleOutlined />}
                                  color="warning"
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Hết bản in -{' '}
                                  {rec.earliestReturnDate
                                    ? `Dự kiến trả ngày ${dayjs(rec.earliestReturnDate).format('DD/MM/YYYY')}`
                                    : 'Đang được mượn hết'}
                                </Tag>
                              )}

                              {isDigitalOnly && (
                                <Tag
                                  icon={<FilePdfOutlined />}
                                  color="processing"
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Tài liệu Số trực tuyến (PDF)
                                </Tag>
                              )}

                              <Space wrap>
                                {rec.bookTitleId && (
                                  <>
                                    <Button
                                      type={isInStock ? 'primary' : 'default'}
                                      size="small"
                                      icon={<ReadOutlined />}
                                      loading={reservingBookId === String(rec.bookTitleId)}
                                      onClick={() =>
                                        handleReserveBook(rec.bookTitleId, rec.matchedTitle)
                                      }
                                    >
                                      {isInStock ? 'Đặt giữ sách ngay' : 'Xếp hàng chờ'}
                                    </Button>
                                    <Tooltip title="Xem chi tiết đầu sách">
                                      <Button
                                        size="small"
                                        onClick={() => navigate(`/books/${rec.bookTitleId}`)}
                                      >
                                        Chi tiết
                                      </Button>
                                    </Tooltip>
                                  </>
                                )}

                                {rec.digitalDocumentId && (
                                  <Button
                                    type={isOutOfStock || isDigitalOnly ? 'primary' : 'default'}
                                    size="small"
                                    icon={<FilePdfOutlined />}
                                    onClick={() => navigate(`/digital/${rec.digitalDocumentId}`)}
                                  >
                                    Đọc bản PDF & AI
                                  </Button>
                                )}
                              </Space>
                            </div>
                          </div>

                          {isOutOfStock &&
                            Array.isArray(rec.substituteBooks) &&
                            rec.substituteBooks.length > 0 && (
                              <div className="mt-3 pt-3 border-t border-amber-200/80">
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 mb-2">
                                  <SwapOutlined />
                                  <span>Sách thay thế cùng chủ đề đang có sẵn trên kệ:</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  {rec.substituteBooks.map((sub) => (
                                    <div
                                      key={sub.bookTitleId}
                                      className="p-2.5 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div
                                          className="text-xs font-semibold text-slate-800 truncate cursor-pointer hover:text-indigo-600"
                                          onClick={() => navigate(`/books/${sub.bookTitleId}`)}
                                        >
                                          {sub.title}
                                        </div>
                                        <div className="text-[11px] text-emerald-700">
                                          Còn {sub.availableCopies} cuốn •{' '}
                                          {sub.shelfLocationLabel || 'Kệ thư viện'}
                                        </div>
                                      </div>
                                      <Button
                                        size="small"
                                        type="primary"
                                        ghost
                                        loading={reservingBookId === String(sub.bookTitleId)}
                                        onClick={() =>
                                          handleReserveBook(sub.bookTitleId, sub.title)
                                        }
                                      >
                                        Đặt giữ
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>
          )}
        </Col>
      </Row>
    </div>
  );
}
