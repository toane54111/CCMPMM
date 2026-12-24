import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ReactMarkdown from 'react-markdown';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Dropdown,
  Empty,
  Modal,
  Input,
  Progress,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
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
import { useAuth } from '../../shared/context/AuthContext';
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
  fines: 'Sổ phạt',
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
  const [activeTab, setActiveTab] = useState('circulation');
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileData, setProfileData] = useState(null);

  const handleOpenProfile = async (userId) => {
    if (!userId || userId === 'unknown') return;
    setProfileOpen(true);
    setProfileLoading(true);
    setProfileData(null);
    try {
      const res = await axiosClient.get(`/admin/users/${userId}/profile`);
      setProfileData(res?.data || null);
    } catch (err) {
      message.error(err.message || 'Không tải được hồ sơ người dùng');
      setProfileOpen(false);
    } finally {
      setProfileLoading(false);
    }
  };
  const { user } = useAuth();
  const { isDark } = useThemeMode();
  const [days, setDays] = useState(30);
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
        params: { type, format: 'xlsx' },
        responseType: 'blob',
      });
      const blob =
        resData instanceof Blob
          ? resData
          : new Blob([resData], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute(
        'download',
        `smartlib-${type}-${dayjs().format('YYYYMMDD-HHmm')}.xlsx`
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 500);
      message.success(`Đã xuất báo cáo Excel: ${CSV_EXPORT_LABELS[type] || type} (.xlsx)`);
    } catch (err) {
      message.error(err?.message || 'Không thể xuất báo cáo Excel. Vui lòng thử lại.');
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
      label: 'Dự toán mua bổ sung sách (.xlsx)',
      icon: <ShoppingCartOutlined />,
    },
    {
      key: 'fines',
      label: 'Sổ phạt (.xlsx)',
      icon: <WalletOutlined />,
    },
    {
      key: 'overdue',
      label: 'Danh sách sách quá hạn (.xlsx)',
      icon: <WarningOutlined />,
    },
    ...(user?.role === 'ADMIN'
      ? [
          {
            key: 'audit',
            label: 'Nhật ký kiểm toán hệ thống (.xlsx)',
            icon: <AuditOutlined />,
          },
        ]
      : []),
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
              { label: '30 ngày', value: 30 },
              { label: 'Toàn bộ thời gian', value: 0 },
            ]}
          />

          <Dropdown
            menu={{
              items: csvMenuItems,
              onClick: ({ key }) => handleExportCsv(key),
            }}
            placement="bottomRight"
            disabled={exportingCsv}
          >
            <Button icon={<DownloadOutlined />} loading={exportingCsv}>
              Xuất báo cáo Excel (.xlsx)
              <DownOutlined className="text-[11px] ml-1" />
            </Button>
          </Dropdown>
        </Space>
      </div>

      {/* Summary metrics — always visible */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} xl={6}>
          <Card className={cardClass}>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Kho sách
            </div>
            <div className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span>Đầu sách</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {(kpis.totalBookTitles || 0).toLocaleString('vi-VN')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Tổng bản sao</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {(kpis.totalBookCopies || 0).toLocaleString('vi-VN')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Còn trên kệ</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  {(kpis.availableCopies || 0).toLocaleString('vi-VN')}
                </span>
              </div>
              {(kpis.totalBookCopies || 0) - (kpis.availableCopies || 0) - (kpis.borrowedCopies || 0) > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span>Không sẵn sàng</span>
                  <span className="font-semibold text-amber-700 dark:text-amber-300">
                    {(
                      (kpis.totalBookCopies || 0) -
                      (kpis.availableCopies || 0) -
                      (kpis.borrowedCopies || 0)
                    ).toLocaleString('vi-VN')}
                  </span>
                </div>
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
              Tiền phạt
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {(kpis.collectedFineTotal || 0).toLocaleString('vi-VN')}
              </span>
              <span className="text-xs text-slate-500">đ đã thu</span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Còn phải thu:{' '}
              <span className={(kpis.unpaidFineTotal || 0) > 0 ? 'font-medium text-red-600 dark:text-red-400' : 'font-medium text-slate-700 dark:text-slate-200'}>
                {(kpis.unpaidFineTotal || 0).toLocaleString('vi-VN')} đ
              </span>
            </div>
          </Card>
        </Col>
      </Row>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'circulation', label: 'Mượn / trả' },
          { key: 'inventory', label: 'Kho' },
          { key: 'purchase', label: 'Đề xuất mua' },
          { key: 'fines', label: 'Sổ phạt' },
        ]}
      />

      {/* Quantitative Restock Forecast */}
      <Row gutter={[16, 16]} style={{ display: activeTab === 'purchase' ? undefined : 'none' }}>
        <Col xs={24}>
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
                        <BookCoverArt variant="mini" title={val} category={rec.category} coverUrl={rec.coverUrl} />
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

      </Row>

      {/* Loan Circulation Trend & Top Borrowed Books */}
      <Row gutter={[16, 16]} style={{ display: activeTab === 'circulation' ? undefined : 'none' }}>
        <Col xs={24} lg={13}>
          <Card
            className={cardClass}
            title={`Lưu thông Mượn / Trả (${days === 0 ? 'toàn bộ thời gian' : `${days} ngày gần nhất`})`}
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
                        <BookCoverArt variant="mini" title={b.title} category={b.category} coverUrl={b.coverUrl} />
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
      <Row gutter={[16, 16]} style={{ display: activeTab === 'inventory' ? undefined : 'none' }}>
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
                        <BookCoverArt variant="mini" title={val} category={rec.category} coverUrl={rec.coverUrl} />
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

      <Row gutter={[16, 16]} style={{ display: activeTab === 'fines' ? undefined : 'none' }}>
        <Col xs={24}>
          <Card
            className={cardClass}
            title="Sổ phạt"
          >
            <Row gutter={[12, 12]} className="mb-4">
              <Col span={24}>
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
              <Col span={24}>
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

            <div className="mb-4 text-xs text-slate-500">
              Reader thanh toán trực tuyến tại mục Mượn sách; Thủ thư thu tiền mặt tại Quầy POS.
            </div>

            <div className="mb-5">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Người đang nợ phạt ({(fineSummary.debtors || []).length})
              </div>
              <Table
                rowKey="userId"
                size="small"
                pagination={false}
                dataSource={fineSummary.debtors || []}
                locale={{ emptyText: 'Không có ai đang nợ phạt' }}
                expandable={{
                  expandedRowRender: (rec) => {
                    const records = (fineSummary.unpaidRecords || []).filter(
                      (r) => (r.user?._id ? String(r.user._id) : 'unknown') === rec.userId
                    );
                    return (
                      <Table
                        rowKey="_id"
                        size="small"
                        pagination={false}
                        dataSource={records}
                        locale={{ emptyText: 'Không có khoản phạt chưa thu' }}
                        columns={[
                          {
                            title: 'Sách',
                            render: (_, r) => `${r.bookTitle}${r.copyCode ? ` (${r.copyCode})` : ''}`,
                          },
                          {
                            title: 'Lý do',
                            dataIndex: 'reason',
                            width: 130,
                            render: (v) => REASON_LABELS[v] || v,
                          },
                          {
                            title: 'Số tiền',
                            dataIndex: 'amount',
                            width: 110,
                            align: 'right',
                            render: (v) => `${(v || 0).toLocaleString('vi-VN')} đ`,
                          },
                          {
                            title: 'Ngày tạo',
                            dataIndex: 'createdAt',
                            width: 100,
                            render: (v) => (v ? new Date(v).toLocaleDateString('vi-VN') : '—'),
                          },
                        ]}
                      />
                    );
                  },
                }}
                columns={[
                  {
                    title: 'Người đọc',
                    render: (_, rec) => (
                      <button
                        type="button"
                        className="text-left hover:text-indigo-600 cursor-pointer bg-transparent border-0 p-0"
                        onClick={() => handleOpenProfile(rec.userId)}
                      >
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                          {rec.fullName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {rec.studentCode || rec.email || '—'}
                        </div>
                      </button>
                    ),
                  },
                  { title: 'Số khoản chưa thu', dataIndex: 'count', width: 140, align: 'center' },
                  {
                    title: 'Còn nợ',
                    dataIndex: 'totalAmount',
                    width: 130,
                    align: 'right',
                    render: (val) => (
                      <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                        {(val || 0).toLocaleString('vi-VN')} đ
                      </span>
                    ),
                  },
                  {
                    title: '',
                    width: 90,
                    align: 'center',
                    render: (_, rec) => (
                      <Button
                        size="small"
                        type="link"
                        className="p-0!"
                        onClick={() => handleOpenProfile(rec.userId)}
                      >
                        Hồ sơ
                      </Button>
                    ),
                  },
                ]}
              />
            </div>

            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                  Người đang nợ phạt ({(fineSummary.debtors || []).length})
                </div>
                <Table
                  rowKey="userId"
                  size="small"
                  pagination={false}
                  dataSource={fineSummary.debtors || []}
                  locale={{ emptyText: 'Không có ai đang nợ phạt' }}
                  columns={[
                    {
                      title: 'Người đọc',
                      render: (_, rec) => (
                        <button
                          type="button"
                          className="text-left hover:text-indigo-600 cursor-pointer bg-transparent border-0 p-0"
                          onClick={() => handleOpenProfile(rec.userId)}
                        >
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                            {rec.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rec.studentCode || rec.email || '—'}
                          </div>
                        </button>
                      ),
                    },
                    { title: 'Số khoản', dataIndex: 'count', width: 80, align: 'center' },
                    {
                      title: 'Còn nợ',
                      dataIndex: 'totalAmount',
                      width: 120,
                      align: 'right',
                      render: (val) => (
                        <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                          {(val || 0).toLocaleString('vi-VN')} đ
                        </span>
                      ),
                    },
                    {
                      title: '',
                      width: 90,
                      align: 'center',
                      render: (_, rec) => (
                        <Button
                          size="small"
                          type="link"
                          className="p-0!"
                          onClick={() => handleOpenProfile(rec.userId)}
                        >
                          Hồ sơ
                        </Button>
                      ),
                    },
                  ]}
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                  Khoản phạt chưa thu ({(fineSummary.unpaidRecords || []).length})
                </div>
                <Table
                  rowKey="_id"
                  size="small"
                  pagination={{ pageSize: 5, hideOnSinglePage: true }}
                  dataSource={fineSummary.unpaidRecords || []}
                  locale={{ emptyText: 'Không có khoản phạt chưa thu' }}
                  columns={[
                    {
                      title: 'Người nộp',
                      width: 150,
                      render: (_, rec) => (
                        <div>
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                            {rec.user?.fullName || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rec.user?.studentCode || rec.user?.email || ''}
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: 'Sách / Lý do',
                      render: (_, rec) => (
                        <div>
                          <div className="text-xs text-slate-700 dark:text-slate-200 line-clamp-1">
                            {rec.bookTitle}
                            {rec.copyCode ? ` (${rec.copyCode})` : ''}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {REASON_LABELS[rec.reason] || rec.reason}
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: 'Số tiền',
                      dataIndex: 'amount',
                      width: 100,
                      align: 'right',
                      render: (val) => (
                        <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                          {(val || 0).toLocaleString('vi-VN')} đ
                        </span>
                      ),
                    },
                    {
                      title: 'Ngày tạo',
                      dataIndex: 'createdAt',
                      width: 95,
                      render: (val) =>
                        val ? new Date(val).toLocaleDateString('vi-VN') : '—',
                    },
                  ]}
                />
              </div>
            </div>

            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
              Tổng hợp theo loại vi phạm
            </div>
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

      <Modal
        open={profileOpen}
        onCancel={() => setProfileOpen(false)}
        footer={null}
        width={880}
        title="Hồ sơ người đọc"
      >
        {profileLoading ? (
          <div className="py-10 flex justify-center">
            <Spin />
          </div>
        ) : profileData?.user ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {profileData.user.fullName}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {profileData.user.studentCode || '—'} · {profileData.user.email || '—'}
                </div>
              </div>
              <Space>
                <Tag color={profileData.user.role === 'ADMIN' ? 'red' : profileData.user.role === 'LIBRARIAN' ? 'cyan' : 'green'}>
                  {profileData.user.role === 'ADMIN' ? 'Quản trị viên' : profileData.user.role === 'LIBRARIAN' ? 'Thủ thư' : 'Reader'}
                </Tag>
                <Tag color={profileData.user.status === 'ACTIVE' ? 'green' : 'red'}>
                  {profileData.user.status === 'ACTIVE' ? 'Hoạt động' : 'Tạm khóa'}
                </Tag>
              </Space>
            </div>

            <Descriptions
              size="small"
              bordered
              column={2}
              items={[
                { key: 'code', label: 'Mã thư viện', children: profileData.user.studentCode || '—' },
                { key: 'dept', label: 'Khoa / Đơn vị', children: profileData.user.department || '—' },
                { key: 'email', label: 'Email', children: profileData.user.email || '—' },
                {
                  key: 'card',
                  label: 'Hạn thẻ bạn đọc',
                  children: profileData.user.cardExpiryDate
                    ? dayjs(profileData.user.cardExpiryDate).format('DD/MM/YYYY')
                    : 'Không giới hạn',
                },
                {
                  key: 'fine',
                  label: 'Nợ phạt hiện tại',
                  children: `${(profileData.user.unpaidFineTotal || 0).toLocaleString('vi-VN')} đ`,
                },
                {
                  key: 'created',
                  label: 'Ngày tạo tài khoản',
                  children: profileData.user.createdAt
                    ? dayjs(profileData.user.createdAt).format('DD/MM/YYYY')
                    : '—',
                },
              ]}
            />

            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Sách đang mượn ({profileData.activeLoans?.length || 0})
              </div>
              <Table
                rowKey="_id"
                size="small"
                pagination={false}
                dataSource={profileData.activeLoans || []}
                locale={{ emptyText: 'Không có sách đang mượn' }}
                columns={[
                  {
                    title: 'Đầu sách',
                    render: (_, rec) => (
                      <div className="flex items-center gap-2">
                        <BookCoverArt variant="mini" title={rec.title} category={rec.category} coverUrl={rec.coverUrl} />
                        <div>
                          <div className="text-xs font-medium">{rec.title}</div>
                          <div className="text-[11px] text-slate-500">{rec.copyCode || '—'}</div>
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: 'Hạn trả',
                    dataIndex: 'dueDate',
                    width: 110,
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : '—'),
                  },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    width: 120,
                    render: (val, rec) => (
                      <Tag color={val === 'OVERDUE' || rec.daysOverdue > 0 ? 'red' : 'blue'}>
                        {val === 'OVERDUE' || rec.daysOverdue > 0
                          ? `Quá hạn ${rec.daysOverdue || 0} ngày`
                          : 'Đang mượn'}
                      </Tag>
                    ),
                  },
                ]}
              />
            </div>

            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Lịch sử phạt ({profileData.fines?.length || 0})
              </div>
              <Table
                rowKey="_id"
                size="small"
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                dataSource={profileData.fines || []}
                locale={{ emptyText: 'Chưa có khoản phạt nào' }}
                columns={[
                  {
                    title: 'Sách',
                    render: (_, rec) => `${rec.title}${rec.copyCode ? ` (${rec.copyCode})` : ''}`,
                  },
                  {
                    title: 'Lý do',
                    dataIndex: 'reason',
                    width: 110,
                    render: (val) => REASON_LABELS[val] || val,
                  },
                  {
                    title: 'Số tiền',
                    dataIndex: 'amount',
                    width: 110,
                    align: 'right',
                    render: (val) => `${(val || 0).toLocaleString('vi-VN')} đ`,
                  },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    width: 110,
                    render: (val) => (
                      <Tag color={val === 'PAID' ? 'green' : val === 'UNPAID' ? 'red' : 'default'}>
                        {val === 'PAID' ? 'Đã thu' : val === 'UNPAID' ? 'Chưa thu' : 'Miễn giảm'}
                      </Tag>
                    ),
                  },
                  {
                    title: 'Ngày',
                    dataIndex: 'createdAt',
                    width: 95,
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : '—'),
                  },
                ]}
              />
            </div>
          </div>
        ) : (
          <Empty description="Không có dữ liệu hồ sơ" />
        )}
      </Modal>
    </div>
  );
}
