import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Card,
  Col,
  Empty,
  Progress,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  BarChartOutlined,
  BookOutlined,
  CompassOutlined,
  FilePdfOutlined,
  FileSearchOutlined,
  ReadOutlined,
  WalletOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text } = Typography;

const REASON_LABELS = {
  OVERDUE: 'Trễ hạn trả sách',
  DAMAGED: 'Làm hư hỏng sách',
  LOST: 'Làm mất sách',
};

export default function AnalyticsDashboardPage() {
  const [days, setDays] = useState(14);

  const dashboardQuery = useQuery({
    queryKey: ['admin-analytics-dashboard', days],
    queryFn: async () => {
      const res = await axiosClient.get(`/admin/analytics/dashboard?days=${days}`);
      return res?.data;
    },
  });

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
  const byFloor = data.spaceStats?.byFloor || [];
  const byShift = data.spaceStats?.byShift || [];
  const fineSummary = data.fineSummary || {};

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Title level={3} className="m-0!">
            <BarChartOutlined className="mr-2 text-indigo-600" />
            Dashboard Thống kê & Điều hành Thư viện
          </Title>
          <Text type="secondary">
            Theo dõi lưu thông sách, nhu cầu tài liệu thiếu từ đề cương, tỷ lệ lấp đầy & NO_SHOW không gian tự học, công nợ phạt
          </Text>
        </div>

        <Segmented
          value={days}
          onChange={setDays}
          options={[
            { label: '7 ngày', value: 7 },
            { label: '14 ngày', value: 14 },
            { label: '30 ngày', value: 30 },
          ]}
        />
      </div>

      {/* KPI Row */}
      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Kho Đầu sách / Bản sao"
              value={kpis.totalBookTitles || 0}
              prefix={<BookOutlined className="text-indigo-600" />}
              suffix={<span className="text-xs text-slate-400">/ {kpis.totalBookCopies || 0}</span>}
            />
            <div className="text-xs text-emerald-600 mt-1">
              Còn trên kệ: {kpis.availableCopies || 0} bản
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Sách Đang mượn"
              value={kpis.activeLoans || 0}
              prefix={<ReadOutlined className="text-blue-600" />}
            />
            <div className={`text-xs mt-1 ${(kpis.overdueLoans || 0) > 0 ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
              Quá hạn: {kpis.overdueLoans || 0} cuốn
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Tài liệu Số AI Ready"
              value={kpis.readyDigitalDocs || 0}
              prefix={<FilePdfOutlined className="text-purple-600" />}
              suffix={<span className="text-xs text-slate-400">/ {kpis.totalDigitalDocs || 0}</span>}
            />
            <div className="text-xs text-slate-500 mt-1">
              Thành viên hoạt động: {kpis.activeUsers || 0}/{kpis.totalUsers || 0}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Đặt chỗ & NO_SHOW"
              value={kpis.overallNoShowRate || 0}
              precision={1}
              suffix="%"
              prefix={<CompassOutlined className="text-cyan-600" />}
              valueStyle={{ color: (kpis.overallNoShowRate || 0) > 20 ? '#dc2626' : '#0f172a' }}
            />
            <div className="text-xs text-slate-500 mt-1">
              Tổng lượt đặt: {kpis.totalBookings || 0} ({kpis.totalStudySpaces || 0} chỗ)
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Phạt Đã thu (VNĐ)"
              value={kpis.collectedFineTotal || 0}
              prefix={<WalletOutlined className="text-emerald-600" />}
            />
            <div className="text-xs text-red-600 mt-1">
              Chưa thu: {(kpis.unpaidFineTotal || 0).toLocaleString('vi-VN')} đ
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={8} xl={4}>
          <Card className="shadow-sm border-slate-200 rounded-xl h-full">
            <Statistic
              title="Lượt Thiếu Đề cương"
              value={kpis.totalDemandMisses || 0}
              prefix={<FileSearchOutlined className="text-amber-600" />}
            />
            <div className="text-xs text-slate-500 mt-1">
              Từ {kpis.totalSyllabusAnalyses || 0} lần phân tích
            </div>
          </Card>
        </Col>
      </Row>

      {/* Loan Circulation Trend & Top Borrowed Books */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={13}>
          <Card
            className="shadow-sm border-slate-200 rounded-xl h-full"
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
                <div className="flex items-end gap-2 h-52 min-w-[480px] pt-4 pb-2 px-1 border-b border-slate-200">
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
                        <span className="text-[10px] text-slate-500 mt-1.5">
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
            className="shadow-sm border-slate-200 rounded-xl h-full"
            title="Top Đầu sách Được mượn Nhiều nhất"
          >
            <div className="space-y-3">
              {topBorrowed.length === 0 ? (
                <Empty description="Chưa có dữ liệu mượn sách" />
              ) : (
                topBorrowed.map((b, idx) => (
                  <div key={b._id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <Text strong className="truncate flex-1">
                        {idx + 1}. {b.title}
                      </Text>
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
            className="shadow-sm border-slate-200 rounded-xl h-full"
            title={
              <Space>
                <WarningOutlined className="text-amber-600" />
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
                      <Text strong className="text-xs block">
                        {val}
                      </Text>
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
                  title: 'Lượt thiếu (Miss)',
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
            className="shadow-sm border-slate-200 rounded-xl h-full"
            title={
              <Space>
                <FileSearchOutlined className="text-red-600" />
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

      {/* Space Utilization & NO_SHOW + Fine Summary */}
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Card
            className="shadow-sm border-slate-200 rounded-xl h-full"
            title="Tỷ lệ Sử dụng Không gian Tự học & NO_SHOW theo Tầng / Ca"
          >
            <Row gutter={[16, 16]}>
              <Col xs={24} md={11}>
                <Text strong className="text-xs uppercase text-slate-500 block mb-2">
                  Theo Tầng
                </Text>
                {byFloor.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có booking" />
                ) : (
                  <div className="space-y-3">
                    {byFloor.map((f) => (
                      <div key={f.floor} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <Text strong>Tầng {f.floor}</Text>
                          <Space size={4}>
                            <Tag color="green">{f.checkedInOrCompleted} check-in</Tag>
                            <Tag color={f.noShowRate > 20 ? 'red' : 'orange'}>
                              NO_SHOW {f.noShowRate}%
                            </Tag>
                          </Space>
                        </div>
                        <Progress
                          percent={f.utilizationRate}
                          size="small"
                          status="active"
                          format={(p) => `Lấp đầy ${p}%`}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </Col>

              <Col xs={24} md={13}>
                <Text strong className="text-xs uppercase text-slate-500 block mb-2">
                  Theo Ca học
                </Text>
                <Table
                  rowKey="shiftId"
                  size="small"
                  pagination={false}
                  dataSource={byShift}
                  locale={{ emptyText: 'Chưa có dữ liệu theo ca' }}
                  columns={[
                    {
                      title: 'Ca',
                      render: (_, r) => (
                        <div className="text-xs">
                          <Text strong>{r.name}</Text>
                          <div className="text-[11px] text-slate-400">
                            {r.startTime} - {r.endTime}
                          </div>
                        </div>
                      ),
                    },
                    {
                      title: 'Lượt đặt',
                      dataIndex: 'totalBookings',
                      width: 80,
                    },
                    {
                      title: 'NO_SHOW',
                      dataIndex: 'noShowRate',
                      width: 95,
                      render: (v) => (
                        <Tag color={v > 20 ? 'red' : v > 0 ? 'orange' : 'green'}>
                          {v}%
                        </Tag>
                      ),
                    },
                  ]}
                />
              </Col>
            </Row>
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card
            className="shadow-sm border-slate-200 rounded-xl h-full"
            title="Tổng hợp Sổ nợ & Doanh thu Phí phạt (FineLedger)"
          >
            <Row gutter={12} className="mb-4">
              <Col span={12}>
                <div className="p-3 rounded-lg bg-red-50 border border-red-100">
                  <div className="text-xs text-red-700">Đang nợ chưa thu ({fineSummary.unpaidCount || 0})</div>
                  <div className="text-lg font-bold text-red-600 mt-1">
                    {(fineSummary.unpaidAmount || 0).toLocaleString('vi-VN')} VNĐ
                  </div>
                </div>
              </Col>
              <Col span={12}>
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-100">
                  <div className="text-xs text-emerald-700">Đã thu thành công ({fineSummary.collectedCount || 0})</div>
                  <div className="text-lg font-bold text-emerald-600 mt-1">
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
