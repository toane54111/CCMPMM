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
  Modal,
  Pagination,
  Popconfirm,
  Row,
  Segmented,
  Select,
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
  DeleteOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  InboxOutlined,
  QuestionCircleOutlined,
  ReadOutlined,
  SearchOutlined,
  SwapOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;
const { Dragger } = Upload;

export default function SyllabusMatcherPage() {
  const navigate = useNavigate();
  const [guideOpen, setGuideOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const queryClient = useQueryClient();

  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [syllabusText, setSyllabusText] = useState('');
  const [fileList, setFileList] = useState([]);
  const [inputMode, setInputMode] = useState('text');
  const [activeAnalysis, setActiveAnalysis] = useState(null);
  const [historySearch, setHistorySearch] = useState('');
  const [recSearch, setRecSearch] = useState('');
  const [recStatusFilter, setRecStatusFilter] = useState('ALL');
  const [recPage, setRecPage] = useState(1);

  const historyQuery = useQuery({
    queryKey: ['syllabus-history'],
    queryFn: async () => {
      const res = await axiosClient.get('/syllabus/history?limit=50');
      return res?.data || [];
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: async () => {
      const formData = new FormData();
      if (inputMode === 'file' && fileList[0]?.originFileObj) {
        formData.append('file', fileList[0].originFileObj);
      }
      if (inputMode === 'text' && syllabusText.trim()) {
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
      setRecSearch('');
      setRecStatusFilter('ALL');
      setRecPage(1);
      setResultOpen(true);
      message.success('Phân tích đề cương và đối chiếu kho sách hoàn tất!');
      queryClient.invalidateQueries({ queryKey: ['syllabus-history'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể phân tích đề cương');
    },
  });

  const handleSelectHistory = async (item) => {
    try {
      const res = await axiosClient.get(`/syllabus/${item._id}`);
      setActiveAnalysis(res?.data || item);
    } catch (err) {
      setActiveAnalysis(item);
    }
    setRecSearch('');
    setRecStatusFilter('ALL');
    setRecPage(1);
    setResultOpen(true);
  };

  const deleteHistoryMutation = useMutation({
    mutationFn: async (id) => {
      await axiosClient.delete(`/syllabus/${id}`);
      return id;
    },
    onSuccess: (deletedId) => {
      message.success('Đã xóa mục lịch sử đề cương');
      if (activeAnalysis?._id === deletedId) {
        setActiveAnalysis(null);
        setResultOpen(false);
      }
      queryClient.invalidateQueries({ queryKey: ['syllabus-history'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể xóa mục lịch sử này');
    },
  });

  const clearHistoryMutation = useMutation({
    mutationFn: async () => {
      await axiosClient.delete('/syllabus/history');
    },
    onSuccess: () => {
      message.success('Đã xóa toàn bộ lịch sử gợi ý đề cương');
      setActiveAnalysis(null);
      setResultOpen(false);
      queryClient.invalidateQueries({ queryKey: ['syllabus-history'] });
    },
    onError: (err) => {
      message.error(err.message || 'Không thể xóa lịch sử đề cương');
    },
  });

  const recs = activeAnalysis?.matchedRecommendations || [];
  const filteredRecs = recs.filter((rec) => {
    if (recStatusFilter !== 'ALL' && rec.availabilityStatus !== recStatusFilter) return false;
    const q = recSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      rec.matchedTitle,
      rec.matchedCategory,
      ...(rec.relevantWeeks || []),
      rec.shelfLocationLabel,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
  const REC_PAGE_SIZE = 5;
  const pagedRecs = filteredRecs.slice(
    (recPage - 1) * REC_PAGE_SIZE,
    recPage * REC_PAGE_SIZE
  );
  const filteredHistory = (historyQuery.data || []).filter((item) => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return true;
    return [item.courseCode, item.courseName, item.sourceFileName]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
  const inStockCount = recs.filter((r) => r.availabilityStatus === 'IN_STOCK').length;
  const outStockCount = recs.filter((r) => r.availabilityStatus === 'OUT_OF_STOCK').length;
  const digitalOnlyCount = recs.filter((r) => r.availabilityStatus === 'DIGITAL_ONLY').length;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Title level={3} className="m-0!">
            <FileSearchOutlined className="mr-2 text-indigo-600" />
            Gợi ý theo đề cương của bạn
          </Title>
          <Tooltip title="Quy trình đối chiếu 3 bước">
            <Button
              type="text"
              shape="circle"
              icon={<QuestionCircleOutlined />}
              onClick={() => setGuideOpen(true)}
            />
          </Tooltip>
        </div>
      </div>

      <div className="w-full">
          <div className="space-y-6">
            <Card
              className="shadow-sm border-slate-200 rounded-xl"
              title="Nhập Đề cương"
            >
              <div className="space-y-4">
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
                        AI sẽ tự bóc tách tài liệu tham khảo và các chủ đề học phần
                      </p>
                    </Dragger>
                  ) : (
                    <TextArea
                      rows={8}
                      placeholder="Dán nội dung đề cương hoặc các chủ đề học phần..."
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
                  disabled={inputMode === 'file' ? !fileList[0]?.originFileObj : syllabusText.trim().length < 10}
                  onClick={() => analyzeMutation.mutate()}
                >
                  Phân tích
                </Button>
              </div>
            </Card>

            <Card
              className="shadow-sm border-slate-200 rounded-xl"
              title={
                <Space>
                  <HistoryOutlined className="text-indigo-600" />
                  <span>Lịch sử gần đây</span>
                </Space>
              }
              extra={
                <Space size={8} wrap>
                  <Input
                    allowClear
                    size="small"
                    prefix={<SearchOutlined className="text-slate-400" />}
                    placeholder="Tìm môn học..."
                    className="w-44"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                  />
                  {(historyQuery.data || []).length > 0 && (
                    <Popconfirm
                      title="Xóa toàn bộ lịch sử?"
                      description="Tất cả lịch sử gợi ý đề cương của bạn sẽ bị xóa vĩnh viễn."
                      okText="Xóa tất cả"
                      cancelText="Hủy"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => clearHistoryMutation.mutate()}
                    >
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        loading={clearHistoryMutation.isPending}
                      >
                        Xóa tất cả
                      </Button>
                    </Popconfirm>
                  )}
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
                  dataSource={filteredHistory}
                  pagination={{ pageSize: 5, hideOnSinglePage: true, size: 'small' }}
                  locale={{ emptyText: 'Không tìm thấy lịch sử phân tích nào' }}
                  renderItem={(item) => {
                    const isSelected = activeAnalysis?._id === item._id;
                    return (
                      <List.Item
                        onClick={() => handleSelectHistory(item)}
                        className={`cursor-pointer rounded-lg px-2.5 transition ${
                          isSelected ? 'bg-indigo-50 border border-indigo-200' : 'hover:bg-slate-50'
                        }`}
                        actions={[
                          <div key="del" onClick={(e) => e.stopPropagation()}>
                            <Popconfirm
                              title="Xóa mục lịch sử này?"
                              okText="Xóa"
                              cancelText="Hủy"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => deleteHistoryMutation.mutate(item._id)}
                            >
                              <Button
                                type="text"
                                size="small"
                                danger
                                icon={<DeleteOutlined />}
                                loading={
                                  deleteHistoryMutation.isPending &&
                                  deleteHistoryMutation.variables === item._id
                                }
                              />
                            </Popconfirm>
                          </div>,
                        ]}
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
                              {dayjs(item.createdAt).format('DD/MM/YYYY HH:mm')}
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
      </div>

      <Modal
        open={resultOpen}
        onCancel={() => setResultOpen(false)}
        footer={null}
        width={1120}
        centered
        title="Gợi ý theo đề cương"
        styles={{ body: { maxHeight: '76vh', overflowY: 'auto' } }}
      >
          {analyzeMutation.isPending ? (
            <Card className="shadow-sm border-slate-200 rounded-xl py-16 text-center">
              <Spin size="large" />
              <div className="mt-4 text-slate-600 font-medium">
                Đang bóc tách đề cương và đối chiếu 3 tầng với kho sách vật lý & PDF số...
              </div>
            </Card>
          ) : !activeAnalysis ? (
            <Card className="shadow-none border-slate-200 dark:border-slate-700 rounded-xl">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Nhập đề cương ở bên trái rồi bấm Phân tích để xem gợi ý."
              />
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
                      {dayjs(activeAnalysis.createdAt).format('DD/MM/YYYY HH:mm')}
                      {activeAnalysis.sourceFileName ? ` • ${activeAnalysis.sourceFileName}` : ''}
                    </div>
                  </div>
                  <Space wrap size={6}>
                    {inStockCount > 0 && <Tag color="green">Còn sách: {inStockCount}</Tag>}
                    {outStockCount > 0 && <Tag color="orange">Hết bản in: {outStockCount}</Tag>}
                    {digitalOnlyCount > 0 && <Tag color="blue">Bản PDF: {digitalOnlyCount}</Tag>}
                  </Space>
                </div>

                {(activeAnalysis.weeklyTopics?.length > 0 ||
                  activeAnalysis.extractedReferences?.length > 0) && (
                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Text strong className="text-xs text-slate-600 uppercase block mb-2">
                        Chủ đề trong đề cương ({activeAnalysis.weeklyTopics?.length || 0})
                      </Text>
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {(activeAnalysis.weeklyTopics || []).map((t, idx) => (
                          <div
                            key={`${t.weekLabel}-${idx}`}
                            className="text-xs p-2 rounded bg-slate-50 border border-slate-100"
                          >
                            <Text strong className="text-indigo-700! dark:text-indigo-300!">
                              Chủ đề {idx + 1}:
                            </Text>{' '}
                            <span>{t.topicTitle}</span>
                            {activeAnalysis.unmatchedTopics?.some(item => item.topicTitle === t.topicTitle) && (
                              <Tag color="gold" className="mt-1!">Chưa tìm thấy tài liệu phù hợp</Tag>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <Text strong className="text-xs text-slate-600 uppercase block mb-2">
                        Sách tham khảo ({activeAnalysis.extractedReferences?.length || 0})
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
                          Đề cương không ghi sách tham khảo cụ thể.
                        </Text>
                      )}
                    </div>
                  </div>
                )}
              </Card>

              <Card
                className="shadow-sm border-slate-200 rounded-xl"
                title={
                  <Space>
                    <BookOutlined className="text-indigo-600" />
                    <span>Sách gợi ý ({recs.length})</span>
                  </Space>
                }
                extra={
                  recs.length > 0 ? (
                    <Space wrap size={8}>
                      <Input
                        allowClear
                        size="small"
                        prefix={<SearchOutlined className="text-slate-400" />}
                        placeholder="Tìm sách..."
                        className="w-44"
                        value={recSearch}
                        onChange={(e) => {
                          setRecSearch(e.target.value);
                          setRecPage(1);
                        }}
                      />
                      <Select
                        size="small"
                        className="w-36"
                        value={recStatusFilter}
                        onChange={(v) => {
                          setRecStatusFilter(v);
                          setRecPage(1);
                        }}
                        options={[
                          { value: 'ALL', label: 'Tất cả' },
                          { value: 'IN_STOCK', label: 'Còn sách' },
                          { value: 'OUT_OF_STOCK', label: 'Hết sách' },
                          { value: 'DIGITAL_ONLY', label: 'Bản PDF' },
                        ]}
                      />
                    </Space>
                  ) : null
                }
              >
                {recs.length === 0 ? (
                  <Empty description="Không tìm thấy tài liệu phù hợp trong kho thư viện" />
                ) : filteredRecs.length === 0 ? (
                  <Empty description="Không có sách gợi ý nào khớp bộ lọc tìm kiếm" />
                ) : (
                  <div className="space-y-4">
                    {pagedRecs.map((rec, idx) => {
                      const isInStock = rec.availabilityStatus === 'IN_STOCK';
                      const isOutOfStock = rec.availabilityStatus === 'OUT_OF_STOCK';
                      const isDigitalOnly = rec.availabilityStatus === 'DIGITAL_ONLY';
                      const shelfShort = (rec.shelfLocationLabel || '')
                        .split(' - ')
                        .slice(-2)
                        .join(' · ');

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
                                <BookCoverArt
                                  variant="mini"
                                  title={rec.matchedTitle}
                                  category={rec.matchedCategory}
                                  coverUrl={rec.coverUrl}
                                />
                                <Text strong className="text-base text-slate-900 dark:text-slate-100">
                                  {rec.matchedTitle}
                                </Text>
                              </div>

                              {Array.isArray(rec.relevantWeeks) && rec.relevantWeeks.length > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  {rec.relevantWeeks.join(', ')}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col items-end gap-2 shrink-0">
                              {isInStock && (
                                <Tag
                                  icon={<CheckCircleOutlined />}
                                  color="success"
                                  title={rec.shelfLocationLabel || ''}
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Còn {rec.availableCopiesSnapshot} cuốn
                                  {shelfShort ? ` · ${shelfShort}` : ''}
                                </Tag>
                              )}

                              {isOutOfStock && (
                                <Tag
                                  icon={<ClockCircleOutlined />}
                                  color="warning"
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Hết bản in
                                  {rec.earliestReturnDate
                                    ? ` · Dự kiến ${dayjs(rec.earliestReturnDate).format('DD/MM/YYYY')}`
                                    : ' · Chưa có ngày trả dự kiến'}
                                </Tag>
                              )}

                              {isDigitalOnly && (
                                <Tag
                                  icon={<FilePdfOutlined />}
                                  color="processing"
                                  className="text-xs px-2.5 py-1 m-0!"
                                >
                                  Đọc trực tuyến (PDF)
                                </Tag>
                              )}

                              <Space wrap>
                                {rec.bookTitleId && (
                                  <Button
                                    type={isInStock ? 'primary' : 'default'}
                                    size="small"
                                    icon={<ReadOutlined />}
                                    onClick={() => navigate(`/books/${rec.bookTitleId}`)}
                                  >
                                    Xem sách
                                  </Button>
                                )}

                                {rec.digitalDocumentId && (
                                  <Button
                                    type="primary"
                                    size="small"
                                    icon={<FilePdfOutlined />}
                                    className="bg-teal-600! hover:bg-teal-500! border-teal-600! text-white!"
                                    onClick={() => navigate(`/digital/${rec.digitalDocumentId}`)}
                                  >
                                    Đọc trực tuyến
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
                                  <span>Sách thay thế có sẵn:</span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  {rec.substituteBooks.map((sub) => (
                                    <div
                                      key={sub.bookTitleId}
                                      className="p-2.5 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0 flex items-center gap-2">
                                        <BookCoverArt variant="mini" title={sub.title} coverUrl={sub.coverUrl} />
                                        <div
                                          className="text-xs font-semibold text-slate-800 truncate cursor-pointer hover:text-indigo-600"
                                          onClick={() => navigate(`/books/${sub.bookTitleId}`)}
                                        >
                                          {sub.title}
                                        </div>
                                        <div className="text-[11px] text-emerald-700">
                                          Còn {sub.availableCopies} cuốn
                                        </div>
                                      </div>
                                      <Button
                                        size="small"
                                        type="primary"
                                        ghost
                                        onClick={() => navigate(`/books/${sub.bookTitleId}`)}
                                      >
                                        Xem sách
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                        </div>
                      );
                    })}
                    <div className="flex justify-end pt-2">
                      <Pagination
                        current={recPage}
                        pageSize={REC_PAGE_SIZE}
                        total={filteredRecs.length}
                        onChange={setRecPage}
                        showSizeChanger={false}
                        hideOnSinglePage
                      />
                    </div>
                  </div>
                )}
              </Card>
            </div>
          )}
      </Modal>

      <Modal
        open={guideOpen}
        onCancel={() => setGuideOpen(false)}
        footer={null}
        title="Quy trình đối chiếu 3 bước"
        width={680}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1">
              <div className="font-semibold text-xs text-indigo-700 dark:text-indigo-300">1. Nạp đề cương</div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Dán văn bản hoặc tải .pdf / .docx / .txt.
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1">
              <div className="font-semibold text-xs text-indigo-700 dark:text-indigo-300">2. AI đối chiếu</div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Bóc tách sách tham khảo và chủ đề học phần, khớp kho sách.
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1">
              <div className="font-semibold text-xs text-indigo-700 dark:text-indigo-300">3. Nhận danh mục</div>
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Xem vị trí kệ hoặc đọc trực tuyến.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
              <CheckCircleOutlined /> Còn trên kệ → Xem vị trí kệ
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
              <SwapOutlined /> Hết bản in → Đọc PDF / Sách thay thế có sẵn
            </span>
          </div>
        </div>
      </Modal>
    </div>
  );
}
