import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import {
  Alert,
  Button,
  Card,
  Col,
  Dropdown,
  Empty,
  Input,
  Progress,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  AuditOutlined,
  BarChartOutlined,
  BookOutlined,
  CompassOutlined,
  DislikeOutlined,
  DownOutlined,
  DownloadOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  LikeOutlined,
  ReadOutlined,
  RobotOutlined,
  SearchOutlined,
  ShoppingCartOutlined,
  WalletOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import BookCoverArt from '../../shared/components/BookCoverArt';
import { useThemeMode } from '../../shared/context/ThemeContext';

const { Title, Text } = Typography;

const REASON_LABELS = {
  OVERDUE: 'Trễ hạn trả sách',
  DAMAGED: 'Làm hư hỏng sách',
  LOST: 'Làm mất sách',
};

const PRIORITY_CONFIG = {
  CRITICAL: { color: 'red', label: 'CRITICAL', tooltip: 'Ưu tiên khẩn cấp' },
  HIGH: { color: 'orange', label: 'HIGH', tooltip: 'Ưu tiên cao' },
  NORMAL: { color: 'blue', label: 'NORMAL', tooltip: 'Ưu tiên bình thường' },
};

const AI_ISSUE_LABELS = {
  WRONG_CITATION: 'Trích dẫn sai trang',
  INCOMPLETE: 'Thiếu nội dung',
  INACCURATE: 'Giải thích chưa chuẩn',
  OTHER: 'Khác',
};

const AI_ISSUE_COLORS = {
  WRONG_CITATION: 'red',
  INCOMPLETE: 'orange',
  INACCURATE: 'volcano',
  OTHER: 'default',
};

const CSV_EXPORT_LABELS = {
  restock: 'Dự toán mua bổ sung sách',
  fines: 'Sổ phạt & công nợ',
  overdue: 'Danh sách sách quá hạn',
  audit: 'Nhật ký kiểm toán hệ thống',
};

const SAMPLE_NL_PROMPTS = [
  'Những sách nào về hệ điều hành đang được mượn nhiều?',
  'Dự báo số lượng bản sách cần mua bổ sung học kỳ này',
  'Thống kê sách đang quá hạn và phí phạt chưa thu',
  'Kiểm tra các đầu sách đang thiếu metadata ISBN hoặc nhà xuất bản',
];

function formatDynamicCell(value) {
  if (value === null || value === undefined || value === '') {
    return <Text type="secondary">—</Text>;
  }
  if (typeof value === 'boolean') {
    return <Tag color={value ? 'green' : 'default'}>{value ? 'Có' : 'Không'}</Tag>;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(', ') : <Text type="secondary">—</Text>;
  }
  if (typeof value === 'number') {
    return value.toLocaleString('vi-VN');
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  if (typeof value === 'string' && PRIORITY_CONFIG[value]) {
    const cfg = PRIORITY_CONFIG[value];
    return (
      <Tag color={cfg.color} className="m-0!">
        {cfg.label}
      </Tag>
    );
  }
  return String(value);
}

export default function AnalyticsDashboardPage() {
  const { isDark } = useThemeMode();
  const [days, setDays] = useState(14);
  const [exportingCsv, setExportingCsv] = useState(false);

  const [showNl, setShowNl] = useState(false);
  const [nlInput, setNlInput] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlResult, setNlResult] = useState(null);
  const [nlError, setNlError] = useState(null);

  const dashboardQuery = useQuery({
    queryKey: ['admin-analytics-dashboard', days],
    queryFn: async () => {
      const res = await axiosClient.get(`/admin/analytics/dashboard?days=${days}`);
      return res?.data;
    },
  });

  const handleExportCsv = async (type) => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const resData = await axiosClient.get('/admin/analytics/export-csv', {
        params: { type },
        responseType: 'blob',
      });
      const blob =
        resData instanceof Blob
          ? resData
          : new Blob([resData], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `smartlib-${type}-${dayjs().format('YYYYMMDD-HHmm')}.csv`
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 500);
      message.success(`Đã xuất báo cáo: ${CSV_EXPORT_LABELS[type] || type} (.csv)`);
    } catch (err) {
      message.error(err?.message || 'Không thể xuất báo cáo CSV. Vui lòng thử lại.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleNaturalQuery = async (rawQuery) => {
    const queryText = String(rawQuery ?? nlInput).trim();
    if (!queryText) {
      message.warning('Vui lòng nhập câu hỏi tra cứu số liệu.');
      return;
    }
    setNlInput(queryText);
    setNlLoading(true);
    setNlError(null);
    try {
      const res = await axiosClient.post('/admin/analytics/natural-query', {
        query: queryText,
      });
      const payload = res?.data || res;
      setNlResult(payload || null);
    } catch (err) {
      const errMsg = err?.message || 'Không thể thực hiện truy vấn số liệu lúc này.';
      setNlError(errMsg);
      message.error(errMsg);
    } finally {
      setNlLoading(false);
    }
  };

  if (dashboardQuery.isLoading) {
    return (
      <div className="py-16 text-center">
        <Spin size="large" tip="Đang tổng hợp dữ liệu điều hành..." />
      </div>
    );
  }

  const data = dashboardQuery.data || {};
  const kpis = data.kpis || {};
  const trend = data.loanCirculationTrend || [];
  const maxTrendVal = Math.max(
    1,
    ...trend.map((t) => Math.max(t.borrowed || 0, t.returned || 0))
  );

  const topBorrowed = data.topBorrowedBooks || [];
  const maxBorrowCount = Math.max(1, ...topBorrowed.map((b) => b.borrowCount || 0));

  const outOfStockDemand = data.syllabusDemandGaps?.outOfStockDemandBooks || [];
  const unmatchedTopics = data.syllabusDemandGaps?.topUnmatchedTopics || [];
  const fineSummary = data.fineSummary || {};

  const purchaseRecommendations = data.purchaseRecommendations || [];
  const totalRecommendedCopies = purchaseRecommendations.reduce(
    (sum, item) => sum + (Number(item.recommendedExtraCopies) || 0),
    0
  );

  const aiQualityStats = data.aiQualityStats || {};
  const aiTotalSessions = aiQualityStats.totalSessions || 0;
  const aiTotalAssistantMessages = aiQualityStats.totalAssistantMessages || 0;
  const aiTotalRated = aiQualityStats.totalRated || 0;
  const aiUpCount = aiQualityStats.upCount || 0;
  const aiDownCount = aiQualityStats.downCount || 0;
  const aiSatisfactionRate = Number(aiQualityStats.satisfactionRate ?? 0);
  const aiIssueBreakdown = Array.isArray(aiQualityStats.issueBreakdown)
    ? aiQualityStats.issueBreakdown
    : [];

  const csvMenuItems = [
    {
      key: 'restock',
      label: 'Dự toán mua bổ sung sách (.csv)',
      icon: <ShoppingCartOutlined />,
    },
    {
      key: 'fines',
      label: 'Sổ phạt & công nợ (.csv)',
      icon: <WalletOutlined />,
    },
    {
      key: 'overdue',
      label: 'Danh sách sách quá hạn (.csv)',
      icon: <WarningOutlined />,
    },
    {
      key: 'audit',
      label: 'Nhật ký kiểm toán hệ thống (.csv)',
      icon: <AuditOutlined />,
    },
  ];

  const cardClass = 'shadow-none border-slate-200 dark:border-slate-700 rounded-lg h-full';
  const neutralBoxClass = isDark
    ? 'bg-slate-800/70 border-slate-700 dark:bg-slate-800/70 dark:border-slate-700'
    : 'bg-slate-50 border-slate-200 dark:bg-slate-800/70 dark:border-slate-700';
  const redBoxClass = isDark
    ? 'bg-red-950/40 border-red-900/60 dark:bg-red-950/40 dark:border-red-900/60'
    : 'bg-red-50 border-red-100 dark:bg-red-950/40 dark:border-red-900/60';
  const emeraldBoxClass = isDark
    ? 'bg-emerald-950/40 border-emerald-900/60 dark:bg-emerald-950/40 dark:border-emerald-900/60'
    : 'bg-emerald-50 border-emerald-100 dark:bg-emerald-950/40 dark:border-emerald-900/60';

  const nlColumns = Array.isArray(nlResult?.columns)
    ? nlResult.columns.map((col) => ({
        title: col.label || col.key,
        dataIndex: col.key,
        key: col.key,
        render: (val) => formatDynamicCell(val),
      }))
    : [];
  const nlRows = Array.isArray(nlResult?.rows) ? nlResult.rows : [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Title level={3} className="m-0!">
          <BarChartOutlined className="mr-2 text-indigo-600 dark:text-indigo-400" />
          Thống kê Điều hành
        </Title>

        <Space wrap>
          <Segmented
            value={days}
            onChange={setDays}
            options={[
              { label: '7 ngày', value: 7 },
              { label: '14 ngày', value: 14 },
              { label: '30 ngày', value: 30 },
            ]}
          />

          <Button
            icon={<SearchOutlined />}
            onClick={() => setShowNl((prev) => !prev)}
          >
            Tra cứu số liệu
          </Button>

          <Dropdown
            menu={{
              items: csvMenuItems,
              onClick: ({ key }) => handleExportCsv(key),
            }}
            placement="bottomRight"
            disabled={exportingCsv}
          >
            <Button icon={<DownloadOutlined />} loading={exportingCsv}>
              Xuất báo cáo (.CSV)
              <DownOutlined className="text-[11px] ml-1" />
            </Button>
          </Dropdown>
        </Space>
      </div>

      {/* Summary metrics */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} xl={6}>
          <Card className={cardClass}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Kho sách
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {(kpis.totalBookTitles || 0).toLocaleString('vi-VN')}
              </span>
              <span className="text-xs text-slate-500">
                đầu sách · {(kpis.totalBookCopies || 0).toLocaleString('vi-VN')} bản
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Còn trên kệ: <span className="font-medium text-slate-700 dark:text-slate-200">{(kpis.availableCopies || 0).toLocaleString('vi-VN')}</span> bản
              {(kpis.totalBookCopies || 0) - (kpis.availableCopies || 0) - (kpis.borrowedCopies || 0) > 0 && (
                <>
                  {' · '}Không sẵn sàng:{' '}
                  <span className="font-medium text-amber-700 dark:text-amber-300">
                    {(
                      (kpis.totalBookCopies || 0) -
                      (kpis.availableCopies || 0) -
                      (kpis.borrowedCopies || 0)
                    ).toLocaleString('vi-VN')}
                  </span>{' '}
                  bản
                </>
              )}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6}>
          <Card className={cardClass}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Mượn / trả
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {(kpis.activeLoans || 0).toLocaleString('vi-VN')}
              </span>
              <span className="text-xs text-slate-500">đang mượn</span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Quá hạn:{' '}
              <span className={(kpis.overdueLoans || 0) > 0 ? 'font-medium text-red-600 dark:text-red-400' : 'font-medium text-slate-700 dark:text-slate-200'}>
                {(kpis.overdueLoans || 0).toLocaleString('vi-VN')}
              </span>{' '}
              cuốn
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6}>
          <Card className={cardClass}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Tài liệu số
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {(kpis.readyDigitalDocs || 0).toLocaleString('vi-VN')}
              </span>
              <span className="text-xs text-slate-500">
                sẵn sàng / {(kpis.totalDigitalDocs || 0).toLocaleString('vi-VN')}
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Thành viên hoạt động:{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {(kpis.activeUsers || 0).toLocaleString('vi-VN')}
              </span>{' '}
              / {(kpis.totalUsers || 0).toLocaleString('vi-VN')}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} xl={6}>
          <Card className={cardClass}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Phạt & công nợ
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {(kpis.collectedFineTotal || 0).toLocaleString('vi-VN')}
              </span>
              <span className="text-xs text-slate-500">đ đã thu</span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Chưa thu:{' '}
              <span className={(kpis.unpaidFineTotal || 0) > 0 ? 'font-medium text-red-600 dark:text-red-400' : 'font-medium text-slate-700 dark:text-slate-200'}>
                {(kpis.unpaidFineTotal || 0).toLocaleString('vi-VN')} đ
              </span>
            </div>
          </Card>
        </Col>
      </Row>

      {/* Natural-Language Librarian Query Card (collapsed by default) */}
      {showNl && (
      <Card
        className={cardClass}
        title={
          <Space>
            <SearchOutlined className="text-slate-500" />
            <span>Tra cứu số liệu nâng cao</span>
          </Space>
        }
        extra={
          nlResult ? (
            <Button
              size="small"
              type="text"
              onClick={() => {
                setNlResult(null);
                setNlError(null);
              }}
            >
              Xóa kết quả
            </Button>
          ) : null
        }
      >
        <div className="space-y-3">
          <Input.Search
            size="large"
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Nhập câu hỏi tra cứu số liệu thư viện (VD: sách quá hạn, dự báo mua thêm, thiếu ISBN...)"
            enterButton="Tra cứu"
            value={nlInput}
            onChange={(e) => setNlInput(e.target.value)}
            onSearch={(val) => handleNaturalQuery(val)}
            loading={nlLoading}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Text type="secondary" className="text-xs">
              Gợi ý nhanh:
            </Text>
            {SAMPLE_NL_PROMPTS.map((prompt) => (
              <Tag
                key={prompt}
                color="geekblue"
                className="cursor-pointer m-0! px-2.5 py-0.5 rounded-full hover:opacity-85 transition-opacity"
                onClick={() => handleNaturalQuery(prompt)}
              >
                {prompt}
              </Tag>
            ))}
          </div>

          {nlError && (
            <Alert
              type="error"
              showIcon
              closable
              onClose={() => setNlError(null)}
              message={nlError}
            />
          )}

          {nlResult && (
            <div className="pt-2 space-y-3 border-t border-slate-200 dark:border-slate-700">
              <div className="flex flex-wrap items-center gap-2">
                {nlResult.interpretedQuery && (
                  <Tag color="geekblue" className="m-0!">
                    Diễn giải: {nlResult.interpretedQuery}
                  </Tag>
                )}
                <Tag color="green" className="m-0!">
                  Khớp {nlResult.totalMatched ?? nlRows.length} bản ghi
                </Tag>
                {nlResult.topicKeyword && (
                  <Tag color="purple" className="m-0!">
                    Chủ đề: {nlResult.topicKeyword}
                  </Tag>
                )}
              </div>

              {nlResult.answerMarkdown && (
                <div className={`p-3.5 rounded-lg border ${neutralBoxClass}`}>
                  <div className="text-sm leading-relaxed [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_strong]:font-semibold">
                    <ReactMarkdown>{nlResult.answerMarkdown}</ReactMarkdown>
                  </div>
                </div>
              )}

              {nlColumns.length > 0 && (
                <Table
                  rowKey={(r, i) => r._id || r.id || i}
                  size="small"
                  scroll={{ x: 'max-content' }}
                  pagination={{ pageSize: 6 }}
                  dataSource={nlRows}
                  columns={nlColumns}
                  locale={{ emptyText: 'Không có bản ghi dữ liệu phù hợp' }}
                />
              )}
            </div>
          )}
        </div>
      </Card>
      )}

      {/* Quantitative Restock Forecast & M4 AI Quality Stats */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <Card
            className={cardClass}
            title={
              <Space>
                <ShoppingCartOutlined className="text-slate-500 dark:text-slate-400" />
                <span>Dự báo & Đề xuất Số lượng Bản sao Cần Mua Bổ sung</span>
              </Space>
            }
            extra={
              <Space size={8} wrap>
                <Tag className="m-0!">
                  Thiếu đề cương: {kpis.totalDemandMisses || 0} lượt ({kpis.totalSyllabusAnalyses || 0} phân tích)
                </Tag>
                {purchaseRecommendations.length > 0 && (
                  <Tag color="green" className="m-0! font-semibold">
                    Tổng đề xuất: +{totalRecommendedCopies} cuốn
                  </Tag>
                )}
              </Space>
            }
          >
            <Table
              rowKey={(r, i) => r._id || i}
              size="small"
              scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 6, hideOnSinglePage: true }}
              dataSource={purchaseRecommendations}
              locale={{
                emptyText: 'Kho sách hiện đang đáp ứng tốt nhu cầu, chưa cần mua bổ sung',
              }}
              columns={[
                {
                  title: 'Đầu sách',
                  dataIndex: 'title',
                  render: (val, rec) => (
                    <div className="min-w-[180px]">
                      <div className="flex items-center gap-2 mb-1">
                        <BookCoverArt variant="mini" title={val} category={rec.category} />
                        <Text strong className="text-xs block">
                          {val}
                        </Text>
                      </div>
                      <Text type="secondary" className="text-[11px]">
                        {[rec.category, rec.isbn ? `ISBN: ${rec.isbn}` : null]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </Text>
                    </div>
                  ),
                },
                {
                  title: 'Tồn kho',
                  width: 105,
                  render: (_, rec) => (
                    <div>
                      <Tag
                        color={
                          rec.availableCopies === 0
                            ? 'red'
                            : rec.availableCopies <= 1
                            ? 'orange'
                            : 'green'
                        }
                        className="m-0!"
                      >
                        {rec.availableCopies ?? 0}/{rec.totalCopies ?? 0}
                      </Tag>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {rec.borrowCount || 0} lượt mượn
                      </div>
                    </div>
                  ),
                },
                {
                  title: 'Thiếu đề cương',
                  width: 130,
                  render: (_, rec) => (
                    <Tag
                      color={(rec.demandMissCount || 0) > 0 ? 'volcano' : 'default'}
                      className="m-0! text-[11px]"
                    >
                      Thiếu: {rec.demandMissCount || 0}
                    </Tag>
                  ),
                },
                {
                  title: 'Căn cứ đề xuất',
                  render: (_, rec) => (
                    <Tooltip title={rec.formulaBreakdown || ''}>
                      <span className="text-xs text-slate-600 dark:text-slate-300">
                        Thiếu ĐC {rec.demandMissCount || 0} · {rec.borrowCount || 0} lượt mượn
                      </span>
                    </Tooltip>
                  ),
                },
                {
                  title: 'Mức ưu tiên',
                  dataIndex: 'priority',
                  width: 105,
                  render: (val) => {
                    const cfg = PRIORITY_CONFIG[val] || {
                      color: 'default',
                      label: val || 'NORMAL',
                      tooltip: '',
                    };
                    return (
                      <Tooltip title={cfg.tooltip}>
                        <Tag color={cfg.color} className="m-0! font-semibold">
                          {cfg.label}
                        </Tag>
                      </Tooltip>
                    );
                  },
                },
                {
                  title: 'Đề xuất mua',
                  dataIndex: 'recommendedExtraCopies',
                  width: 110,
                  align: 'right',
                  render: (val) => (
                    <Tag color="green" className="m-0! font-bold text-xs">
                      +{val || 0} cuốn
                    </Tag>
                  ),
                },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={8}>
          <Card
            className={cardClass}
            title={
              <Space>
                <RobotOutlined className="text-slate-500 dark:text-slate-400" />
                <span>Chất lượng hỗ trợ AI</span>
              </Space>
            }
          >
            <div className="flex flex-col items-center justify-center py-1">
              {aiTotalRated === 0 ? (
                <div className="h-32 flex items-center justify-center">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={<span className="text-xs">Chưa có lượt đánh giá</span>}
                  />
                </div>
              ) : (
                <Progress
                  type="dashboard"
                  size={136}
                  percent={Math.round(aiSatisfactionRate)}
                  strokeColor={
                    aiSatisfactionRate >= 80
                      ? '#10b981'
                      : aiSatisfactionRate >= 50
                        ? '#f59e0b'
                        : '#ef4444'
                  }
                  format={() => (
                    <div className="flex flex-col items-center">
                      <span className="text-xl font-bold">
                        {Number.isInteger(aiSatisfactionRate)
                          ? `${aiSatisfactionRate}%`
                          : `${aiSatisfactionRate.toFixed(1)}%`}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Hài lòng
                      </span>
                    </div>
                  )}
                />
              )}
              <Text type="secondary" className="text-xs -mt-1">
                {aiTotalRated > 0
                  ? `Dựa trên ${aiTotalRated} lượt đánh giá phản hồi`
                  : 'Chưa có lượt đánh giá phản hồi nào'}
              </Text>
            </div>

            <Row gutter={10} className="my-3">
              <Col span={12}>
                <div className={`p-2.5 rounded-lg border text-center ${emeraldBoxClass}`}>
                  <div
                    className={`text-xs flex items-center justify-center gap-1 ${
                      isDark ? 'text-emerald-300' : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    <LikeOutlined />
                    <span>Hài lòng</span>
                  </div>
                  <div
                    className={`text-lg font-bold mt-0.5 ${
                      isDark ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {aiUpCount}
                  </div>
                </div>
              </Col>
              <Col span={12}>
                <div className={`p-2.5 rounded-lg border text-center ${redBoxClass}`}>
                  <div
                    className={`text-xs flex items-center justify-center gap-1 ${
                      isDark ? 'text-red-300' : 'text-red-700 dark:text-red-300'
                    }`}
                  >
                    <DislikeOutlined />
                    <span>Chưa hài lòng</span>
                  </div>
                  <div
                    className={`text-lg font-bold mt-0.5 ${
                      isDark ? 'text-red-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {aiDownCount}
                  </div>
                </div>
              </Col>
            </Row>

            <div className={`p-2.5 rounded-lg border mb-3 ${neutralBoxClass}`}>
              <Row gutter={8}>
                <Col span={12}>
                  <Statistic
                    title={<span className="text-xs">Phiên hỏi đáp AI</span>}
                    value={aiTotalSessions}
                    valueStyle={{ fontSize: 18 }}
                  />
                </Col>
                <Col span={12}>
                  <Statistic
                    title={<span className="text-xs">Câu trả lời AI</span>}
                    value={aiTotalAssistantMessages}
                    valueStyle={{ fontSize: 18 }}
                  />
                </Col>
              </Row>
            </div>

            <div>
              <Text
                strong
                className="text-xs uppercase text-slate-500 dark:text-slate-400 block mb-2"
              >
                Phân loại phản hồi lỗi
              </Text>
              {aiIssueBreakdown.length === 0 ? (
                <Text type="secondary" className="text-xs">
                  Chưa ghi nhận phản hồi báo lỗi nào.
                </Text>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {aiIssueBreakdown.map((item) => (
                    <Tag
                      key={item.issueType}
                      color={AI_ISSUE_COLORS[item.issueType] || 'default'}
                      className="m-0!"
                    >
                      {AI_ISSUE_LABELS[item.issueType] || item.issueType}:{' '}
                      <strong>{item.count}</strong>
                    </Tag>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </Col>
      </Row>

      {/* Loan Circulation Trend & Top Borrowed Books */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={13}>
          <Card
            className={cardClass}
            title={`Lưu thông Mượn / Trả (${days} ngày gần nhất)`}
            extra={
              <Space size="middle" className="text-xs">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500 inline-block" /> Mượn mới
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Đã trả
                </span>
              </Space>
            }
          >
            {trend.length === 0 ? (
              <Empty description="Chưa có dữ liệu lưu thông" />
            ) : (
              <div className="overflow-x-auto">
                <div className="flex items-end gap-2 h-52 min-w-[480px] pt-4 pb-2 px-1 border-b border-slate-200 dark:border-slate-700">
                  {trend.map((pt) => {
                    const borrowPct = Math.round(((pt.borrowed || 0) / maxTrendVal) * 100);
                    const returnPct = Math.round(((pt.returned || 0) / maxTrendVal) * 100);
                    return (
                      <div key={pt.date} className="flex-1 flex flex-col items-center h-full justify-end">
                        <div className="flex items-end gap-1 w-full justify-center h-40">
                          <div
                            title={`Mượn ${pt.borrowed} (${pt.date})`}
                            className="w-2.5 sm:w-3 bg-indigo-500 rounded-t transition-all"
                            style={{ height: `${Math.max(pt.borrowed > 0 ? 10 : 2, borrowPct)}%` }}
                          />
                          <div
                            title={`Trả ${pt.returned} (${pt.date})`}
                            className="w-2.5 sm:w-3 bg-emerald-500 rounded-t transition-all"
                            style={{ height: `${Math.max(pt.returned > 0 ? 10 : 2, returnPct)}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-1.5">
                          {dayjs(pt.date).format('DD/MM')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={11}>
          <Card
            className={cardClass}
            title="Top Đầu sách Được mượn Nhiều nhất"
          >
            <div className="space-y-3">
              {topBorrowed.length === 0 ? (
                <Empty description="Chưa có dữ liệu mượn sách" />
              ) : (
                topBorrowed.map((b, idx) => (
                  <div key={b._id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <BookCoverArt variant="mini" title={b.title} category={b.category} />
                        <Text strong className="truncate">
                          {idx + 1}. {b.title}
                        </Text>
                      </div>
                      <Space size={4} className="shrink-0">
                        <Tag color="blue" className="m-0!">
                          {b.borrowCount} lượt
                        </Tag>
                        <Tag color={b.availableCopies > 0 ? 'green' : 'orange'} className="m-0!">
                          Còn {b.availableCopies}/{b.totalCopies}
                        </Tag>
                      </Space>
                    </div>
                    <Progress
                      percent={Math.round(((b.borrowCount || 0) / maxBorrowCount) * 100)}
                      showInfo={false}
                      size="small"
                      strokeColor="#4f46e5"
                    />
                  </div>
                ))
              )}
            </div>
          </Card>
        </Col>
      </Row>

      {/* Top Missing/High-Demand Syllabus Topics & Out-of-Stock Gap */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={12}>
          <Card
            className={cardClass}
            title={
              <Space>
                <WarningOutlined className="text-slate-500 dark:text-slate-400" />
                <span>Sách Đề cương Thiếu bản in (Out-of-Stock Gap)</span>
              </Space>
            }
          >
            <Table
              rowKey="_id"
              size="small"
              pagination={false}
              dataSource={outOfStockDemand}
              locale={{ emptyText: 'Chưa ghi nhận đầu sách nào bị thiếu từ đề cương' }}
              columns={[
                {
                  title: 'Đầu sách',
                  dataIndex: 'title',
                  render: (val, rec) => (
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <BookCoverArt variant="mini" title={val} category={rec.category} />
                        <Text strong className="text-xs block">
                          {val}
                        </Text>
                      </div>
                      <Text type="secondary" className="text-[11px]">
                        {rec.category}
                      </Text>
                    </div>
                  ),
                },
                {
                  title: 'Tồn kho',
                  width: 90,
                  render: (_, rec) => (
                    <Tag color={rec.availableCopies === 0 ? 'red' : 'orange'}>
                      {rec.availableCopies}/{rec.totalCopies}
                    </Tag>
                  ),
                },
                {
                  title: 'Thiếu đề cương',
                  dataIndex: 'demandMissCount',
                  width: 120,
                  render: (val) => (
                    <Tag color={val > 0 ? 'volcano' : 'default'}>{val || 0} lượt</Tag>
                  ),
                },
              ]}
            />
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            className={cardClass}
            title={
              <Space>
                <FileSearchOutlined className="text-red-600 dark:text-red-400" />
                <span>Top Chủ đề Đề cương Chưa có trong kho (Gợi ý Mua mới)</span>
              </Space>
            }
          >
            <Table
              rowKey="topicTitle"
              size="small"
              pagination={false}
              dataSource={unmatchedTopics}
              locale={{ emptyText: 'Chưa có chủ đề đề cương nào chưa có sách' }}
              columns={[
                {
                  title: 'Chủ đề Đề cương thiếu tài liệu',
                  dataIndex: 'topicTitle',
                  render: (val, rec) => (
                    <div>
                      <Text strong className="text-xs block">
                        {val}
                      </Text>
                      <Text type="secondary" className="text-[11px]">
                        Môn: {rec.latestCourse || '—'}
                      </Text>
                    </div>
                  ),
                },
                {
                  title: 'Số lần yêu cầu',
                  dataIndex: 'missCount',
                  width: 120,
                  render: (val) => <Tag color="red">{val} lần</Tag>,
                },
              ]}
            />
          </Card>
        </Col>
</Row>

      <Row gutter={[16, 16]}>
        <Col xs={24}>
          <Card
            className={cardClass}
            title="Tổng hợp Sổ nợ & Doanh thu Phí phạt (FineLedger)"
          >
            <Row gutter={12} className="mb-4">
              <Col span={12}>
                <div className={`p-3 rounded-lg border ${redBoxClass}`}>
                  <div
                    className={`text-xs ${
                      isDark ? 'text-red-300' : 'text-red-700 dark:text-red-300'
                    }`}
                  >
                    Đang nợ chưa thu ({fineSummary.unpaidCount || 0})
                  </div>
                  <div
                    className={`text-lg font-bold mt-1 ${
                      isDark ? 'text-red-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {(fineSummary.unpaidAmount || 0).toLocaleString('vi-VN')} VNĐ
                  </div>
                </div>
              </Col>
              <Col span={12}>
                <div className={`p-3 rounded-lg border ${emeraldBoxClass}`}>
                  <div
                    className={`text-xs ${
                      isDark ? 'text-emerald-300' : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    Đã thu thành công ({fineSummary.collectedCount || 0})
                  </div>
                  <div
                    className={`text-lg font-bold mt-1 ${
                      isDark ? 'text-emerald-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {(fineSummary.collectedAmount || 0).toLocaleString('vi-VN')} VNĐ
                  </div>
                </div>
              </Col>
            </Row>

            <Table
              rowKey="reason"
              size="small"
              pagination={false}
              dataSource={fineSummary.byReason || []}
              locale={{ emptyText: 'Chưa phát sinh khoản phạt nào' }}
              columns={[
                {
                  title: 'Loại vi phạm',
                  dataIndex: 'reason',
                  render: (val) => REASON_LABELS[val] || val,
                },
                {
                  title: 'Số phiếu',
                  dataIndex: 'count',
                  width: 85,
                },
                {
                  title: 'Tổng tiền',
                  dataIndex: 'totalAmount',
                  width: 130,
                  render: (val) => `${(val || 0).toLocaleString('vi-VN')} đ`,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
