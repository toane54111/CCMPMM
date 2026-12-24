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
  Select,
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
  OVERDUE: 'Trễ hạn',
  DAMAGED: 'Hư hỏng',
  LOST: 'Mất sách',
};

const REASON_COLORS = {
  OVERDUE: 'orange',
  DAMAGED: 'gold',
  LOST: 'red',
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
  'Kiểm tra các đầu sách đang thiếu thông tin ISBN hoặc nhà xuất bản',
];

function formatDynamicCell(value) {
  if (value === null || value === undefined || value === '') {
    return <Text type="secondary">Không có</Text>;
  }
  if (typeof value === 'boolean') {
    return <Tag color={value ? 'green' : 'default'}>{value ? 'Có' : 'Không'}</Tag>;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(', ') : <Text type="secondary">Không có</Text>;
  }
  if (typeof value === 'number') {
    return value.toLocaleString('vi-VN');
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

export default function AnalyticsDashboardPage() {
  const [activeTab, setActiveTab] = useState('circulation');
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileData, setProfileData] = useState(null);

  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [outOfStockSearch, setOutOfStockSearch] = useState('');
  const [topicSearch, setTopicSearch] = useState('');
  const [debtorSearch, setDebtorSearch] = useState('');
  const [debtorReason, setDebtorReason] = useState('ALL');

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

  const outOfStockBooks = data.outOfStockBooks || [];
  const facultyInventory = data.facultyInventory || [];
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
                <span>Đề xuất mua bổ sung</span>
              </Space>
            }
            extra={
              <Space size={8} wrap>
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined className="text-slate-400" />}
                  placeholder="Tìm sách, ISBN..."
                  className="w-44!"
                  value={purchaseSearch}
                  onChange={(e) => setPurchaseSearch(e.target.value)}
                />
                <Tag className="m-0!">
                  Hết bản trên kệ: {kpis.outOfStockTitlesCount ?? outOfStockBooks.length} đầu sách
                </Tag>
                {purchaseRecommendations.length > 0 && (
                  <Tag color="green" className="m-0! font-semibold">
                    Mua thêm: +{totalRecommendedCopies} cuốn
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
              dataSource={purchaseRecommendations.filter((rec) => {
                const q = purchaseSearch.trim().toLowerCase();
                if (!q) return true;
                return [rec.title, rec.category, rec.isbn]
                  .filter(Boolean)
                  .join(' ')
                  .toLowerCase()
                  .includes(q);
              })}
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
                          .join(' · ') || 'Chưa phân loại'}
                      </Text>
                    </div>
                  ),
                },
                {
                  title: 'Tồn kho',
                  width: 110,
                  render: (_, rec) => (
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
                  ),
                },
                {
                  title: 'Lượt mượn',
                  dataIndex: 'borrowCount',
                  width: 110,
                  render: (val) => (
                    <Tag color="blue" className="m-0! text-[11px]">
                      {val || 0} lượt
                    </Tag>
                  ),
                },
                {
                  title: 'Căn cứ',
                  render: (_, rec) => (
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {rec.formulaBreakdown || 'Không có'}
                    </span>
                  ),
                },
                {
                  title: 'Mua thêm',
                  dataIndex: 'recommendedExtraCopies',
                  width: 100,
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
                <span>Sách đang hết bản trên kệ</span>
              </Space>
            }
            extra={
              <Input
                allowClear
                size="small"
                prefix={<SearchOutlined className="text-slate-400" />}
                placeholder="Tìm sách..."
                className="w-40!"
                value={outOfStockSearch}
                onChange={(e) => setOutOfStockSearch(e.target.value)}
              />
            }
          >
            <Table
              rowKey="_id"
              size="small"
              pagination={{ pageSize: 6, hideOnSinglePage: true }}
              dataSource={outOfStockBooks.filter((rec) => {
                const q = outOfStockSearch.trim().toLowerCase();
                if (!q) return true;
                return [rec.title, rec.category].filter(Boolean).join(' ').toLowerCase().includes(q);
              })}
              locale={{ emptyText: 'Tất cả đầu sách hiện đều còn bản sẵn sàng trên kệ' }}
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
                  title: 'Trên kệ / Tổng',
                  width: 110,
                  render: (_, rec) => (
                    <Tag color="red" className="m-0!">
                      {rec.availableCopies}/{rec.totalCopies}
                    </Tag>
                  ),
                },
                {
                  title: 'Lượt mượn',
                  dataIndex: 'borrowCount',
                  width: 100,
                  render: (val) => (
                    <Tag color="blue" className="m-0!">{val || 0} lượt</Tag>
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
                <BookOutlined className="text-indigo-600 dark:text-indigo-400" />
                <span>Tồn kho</span>
              </Space>
            }
            extra={
              <Input
                allowClear
                size="small"
                prefix={<SearchOutlined className="text-slate-400" />}
                placeholder="Tìm khoa..."
                className="w-40!"
                value={topicSearch}
                onChange={(e) => setTopicSearch(e.target.value)}
              />
            }
          >
            <Table
              rowKey="faculty"
              size="small"
              pagination={{ pageSize: 7, hideOnSinglePage: true }}
              dataSource={facultyInventory.filter((rec) => {
                const q = topicSearch.trim().toLowerCase();
                if (!q) return true;
                return String(rec.faculty || '').toLowerCase().includes(q);
              })}
              locale={{ emptyText: 'Chưa có dữ liệu tồn kho theo khoa' }}
              columns={[
                {
                  title: 'Khoa / Ngành',
                  dataIndex: 'faculty',
                  render: (val) => (
                    <Text strong className="text-xs block">
                      {val || 'Chưa phân khoa'}
                    </Text>
                  ),
                },
                {
                  title: 'Đầu sách',
                  dataIndex: 'titleCount',
                  width: 90,
                  align: 'center',
                  render: (val) => <Tag color="geekblue" className="m-0!">{val || 0}</Tag>,
                },
                {
                  title: 'Trên kệ / Tổng',
                  width: 115,
                  align: 'right',
                  render: (_, rec) => (
                    <Tag color={(rec.availableCopies || 0) > 0 ? 'green' : 'orange'} className="m-0!">
                      {rec.availableCopies || 0}/{rec.totalCopies || 0}
                    </Tag>
                  ),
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
              Bạn đọc thanh toán trực tuyến tại mục Mượn sách; Thủ thư thu tiền mặt tại Quầy mượn trả.
            </div>

            <div className="mb-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Người đang nợ phạt ({(fineSummary.debtors || []).length})
                </div>
                <Space wrap size={8}>
                  <Input
                    allowClear
                    size="small"
                    prefix={<SearchOutlined className="text-slate-400" />}
                    placeholder="Tìm người đọc, sách..."
                    className="w-48!"
                    value={debtorSearch}
                    onChange={(e) => setDebtorSearch(e.target.value)}
                  />
                  <Select
                    size="small"
                    className="w-36!"
                    value={debtorReason}
                    onChange={setDebtorReason}
                    options={[
                      { value: 'ALL', label: 'Tất cả vi phạm' },
                      { value: 'OVERDUE', label: 'Trễ hạn' },
                      { value: 'DAMAGED', label: 'Hư hỏng' },
                      { value: 'LOST', label: 'Mất sách' },
                    ]}
                  />
                </Space>
              </div>
              <Table
                rowKey="userId"
                size="small"
                pagination={{ pageSize: 6, hideOnSinglePage: true }}
                dataSource={(fineSummary.debtors || []).filter((rec) => {
                  const userRecords = (fineSummary.unpaidRecords || []).filter(
                    (r) => (r.user?._id ? String(r.user._id) : 'unknown') === rec.userId
                  );
                  const reasons = Array.isArray(rec.reasons)
                    ? rec.reasons
                    : Array.from(new Set(userRecords.map((r) => r.reason).filter(Boolean)));
                  if (debtorReason !== 'ALL' && !reasons.includes(debtorReason)) return false;
                  const q = debtorSearch.trim().toLowerCase();
                  if (!q) return true;
                  const hay = [
                    rec.fullName,
                    rec.studentCode,
                    rec.email,
                    ...userRecords.map((r) => `${r.bookTitle || ''} ${r.copyCode || ''}`),
                  ]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                  return hay.includes(q);
                })}
                locale={{ emptyText: 'Không có người đọc nào khớp bộ lọc nợ phạt' }}
                expandable={{
                  expandedRowRender: (rec) => {
                    const records = (fineSummary.unpaidRecords || []).filter(
                      (r) => (r.user?._id ? String(r.user._id) : 'unknown') === rec.userId
                    );
                    return (
                      <Table
                        rowKey="_id"
                        size="small"
                        pagination={{ pageSize: 5, hideOnSinglePage: true }}
                        dataSource={records}
                        locale={{ emptyText: 'Không có khoản phạt chưa thu' }}
                        columns={[
                          {
                            title: 'Sách',
                            render: (_, r) => `${r.bookTitle}${r.copyCode ? ' (' + r.copyCode + ')' : ''}`,
                          },
                          {
                            title: 'Loại vi phạm',
                            dataIndex: 'reason',
                            width: 150,
                            render: (v) => (
                              <Tag color={REASON_COLORS[v] || 'default'} className="m-0!">
                                {REASON_LABELS[v] || v}
                              </Tag>
                            ),
                          },
                          {
                            title: 'Số tiền',
                            dataIndex: 'amount',
                            width: 110,
                            align: 'right',
                            render: (v) => (v || 0).toLocaleString('vi-VN') + ' đ',
                          },
                          {
                            title: 'Ngày tạo',
                            dataIndex: 'createdAt',
                            width: 100,
                            render: (v) => (v ? new Date(v).toLocaleDateString('vi-VN') : 'Chưa có'),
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
                          {rec.studentCode || rec.email || 'Chưa cập nhật'}
                        </div>
                      </button>
                    ),
                  },
                  {
                    title: 'Vi phạm',
                    width: 190,
                    render: (_, rec) => {
                      const userRecords = (fineSummary.unpaidRecords || []).filter(
                        (r) => (r.user?._id ? String(r.user._id) : 'unknown') === rec.userId
                      );
                      const reasons = Array.isArray(rec.reasons) && rec.reasons.length > 0
                        ? rec.reasons
                        : Array.from(new Set(userRecords.map((r) => r.reason).filter(Boolean)));
                      return (
                        <Space size={[4, 4]} wrap>
                          {reasons.map((reason) => (
                            <Tag key={reason} color={REASON_COLORS[reason] || 'default'} className="m-0! text-[11px]">
                              {REASON_LABELS[reason] || reason}
                            </Tag>
                          ))}
                        </Space>
                      );
                    },
                  },
                  { title: 'Số khoản', dataIndex: 'count', width: 100, align: 'center' },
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
                  {profileData.user.studentCode || 'Chưa cập nhật'} · {profileData.user.email || 'Chưa cập nhật'}
                </div>
              </div>
              <Space>
                <Tag color={profileData.user.role === 'ADMIN' ? 'red' : profileData.user.role === 'LIBRARIAN' ? 'cyan' : 'green'}>
                  {profileData.user.role === 'ADMIN' ? 'Quản trị viên' : profileData.user.role === 'LIBRARIAN' ? 'Thủ thư' : 'Bạn đọc'}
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
                { key: 'code', label: 'Mã thư viện', children: profileData.user.studentCode || 'Chưa cập nhật' },
                { key: 'dept', label: 'Khoa / Đơn vị', children: profileData.user.department || 'Chưa cập nhật' },
                { key: 'email', label: 'Email', children: profileData.user.email || 'Chưa cập nhật' },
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
                    : 'Chưa có',
                },
              ]}
            />

            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                Sách mượn & vi phạm ({profileData.activeLoans?.length || 0})
              </div>
              <Table
                rowKey="_id"
                size="small"
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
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
                          <div className="text-[11px] text-slate-500">{rec.copyCode || 'Chưa có mã'}</div>
                        </div>
                      </div>
                    ),
                  },
                  {
                    title: 'Hạn trả',
                    dataIndex: 'dueDate',
                    width: 110,
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : 'Chưa có'),
                  },
                  {
                    title: 'Trạng thái',
                    dataIndex: 'status',
                    width: 135,
                    render: (val, rec) => {
                      if (val === 'LOST' || rec.conditionIn === 'LOST') {
                        return <Tag color="red">Mất sách</Tag>;
                      }
                      if (rec.conditionIn === 'DAMAGED') {
                        return <Tag color="gold">Hư hỏng</Tag>;
                      }
                      if (val === 'OVERDUE' || rec.daysOverdue > 0) {
                        return <Tag color="orange">Quá hạn {rec.daysOverdue || 0} ngày</Tag>;
                      }
                      return <Tag color="blue">Đang mượn</Tag>;
                    },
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
                    render: (val) => (val ? dayjs(val).format('DD/MM/YYYY') : 'Chưa có'),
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
