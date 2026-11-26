import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert,
  Button,
  Card,
  Empty,
  Progress,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CompassOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  ScanOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useSocket } from '../../shared/context/SocketContext';
import QrScannerModal from '../../shared/components/QrScannerModal';
import m2Api from './m2Api';

const { Title, Text } = Typography;

export default function CheckinKioskPage() {
  const { socket, connected } = useSocket();

  const [loading, setLoading] = useState(true);
  const [kioskData, setKioskData] = useState({ bookings: [], groupRoomMinCheckinCount: 2 });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [targetBooking, setTargetBooking] = useState(null);
  const [bypassWindow, setBypassWindow] = useState(false);

  const [lastScanOutcome, setLastScanOutcome] = useState(null);
  const [sweepLoading, setSweepLoading] = useState(false);

  const loadKioskBookings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await m2Api.getKioskToday();
      setKioskData(res?.data || { bookings: [], groupRoomMinCheckinCount: 2 });
    } catch (err) {
      message.error(err.message || 'Không tải được danh sách check-in hôm nay');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKioskBookings();
  }, [loadKioskBookings]);

  useEffect(() => {
    if (!socket) return undefined;
    const handler = () => loadKioskBookings();
    socket.on('space:status_changed', handler);
    return () => {
      socket.off('space:status_changed', handler);
    };
  }, [socket, loadKioskBookings]);

  const openScannerForBooking = (booking = null) => {
    setTargetBooking(booking);
    setScannerOpen(true);
  };

  const handleScanSuccess = async (qrToken) => {
    try {
      const res = targetBooking
        ? await m2Api.checkinQr(targetBooking._id, {
            studentQrToken: qrToken,
            bypassWindow,
          })
        : await m2Api.checkinAutoQr({
            studentQrToken: qrToken,
            bypassWindow,
          });

      const data = res?.data;
      setLastScanOutcome({
        ok: true,
        message: res?.message,
        data,
        timestamp: new Date().toISOString(),
      });
      message.success(res?.message || 'Check-in thành công!');
      await loadKioskBookings();
    } catch (err) {
      setLastScanOutcome({
        ok: false,
        errorCode: err.errorCode,
        message: err.message || 'Check-in thất bại',
        timestamp: new Date().toISOString(),
      });
      message.error(err.message || 'Check-in thất bại');
    }
  };

  const handleRunNoShowSweep = async (includeCurrentShift = false) => {
    setSweepLoading(true);
    try {
      const res = await m2Api.runNoShowSweep({ includeCurrentShift });
      message.success(res?.message || 'Đã chạy quét No-Show');
      await loadKioskBookings();
    } catch (err) {
      message.error(err.message || 'Không thể chạy quét No-Show');
    } finally {
      setSweepLoading(false);
    }
  };

  const bookings = kioskData.bookings || [];
  const minGroupCheckin = kioskData.groupRoomMinCheckinCount || 2;

  const columns = [
    {
      title: 'Không gian',
      key: 'space',
      render: (_, b) => (
        <div>
          <Space size={6}>
            <Tag color={b.spaceId?.type === 'GROUP_ROOM' ? 'purple' : 'cyan'}>
              {b.spaceId?.type === 'GROUP_ROOM' ? 'Nhóm' : 'Ghế đơn'}
            </Tag>
            <Text strong>{b.spaceId?.code}</Text>
          </Space>
          <div className="text-xs text-slate-500">
            {b.spaceId?.name} • Tầng {b.spaceId?.floor}
          </div>
        </div>
      ),
    },
    {
      title: 'Ca học',
      key: 'shift',
      render: (_, b) => (
        <div className="text-xs">
          <div className="font-semibold">{b.shiftId?.name}</div>
          <div className="text-slate-500">
            {b.shiftId?.startTime} – {b.shiftId?.endTime}
          </div>
        </div>
      ),
    },
    {
      title: 'Thành viên',
      key: 'members',
      render: (_, b) => {
        const checkedIds = new Set(
          (b.checkedInParticipants || []).map((c) => String(c.userId?._id || c.userId))
        );
        return (
          <div className="flex flex-wrap gap-1">
            <Tag
              icon={<UserOutlined />}
              color={checkedIds.has(String(b.hostUserId?._id)) ? 'green' : 'default'}
            >
              {b.hostUserId?.studentCode} (Host)
              {checkedIds.has(String(b.hostUserId?._id)) ? ' ✓' : ''}
            </Tag>
            {(b.memberUserIds || []).map((m) => (
              <Tag key={m._id} color={checkedIds.has(String(m._id)) ? 'green' : 'default'}>
                {m.studentCode}
                {checkedIds.has(String(m._id)) ? ' ✓' : ''}
              </Tag>
            ))}
          </div>
        );
      },
    },
    {
      title: 'Tiến độ QR',
      key: 'progress',
      width: 210,
      render: (_, b) => {
        const isGroup = b.spaceId?.type === 'GROUP_ROOM';
        const req = isGroup ? minGroupCheckin : 1;
        const done = b.checkedInParticipants?.length || 0;
        return (
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span>
                {done}/{req} đã check-in
              </span>
              <Tag color={b.status === 'CHECKED_IN' ? 'green' : done > 0 ? 'blue' : 'gold'}>
                {b.status === 'CHECKED_IN'
                  ? 'CHECKED_IN'
                  : done > 0
                    ? 'PARTIAL_CHECKIN'
                    : 'CONFIRMED'}
              </Tag>
            </div>
            <Progress
              percent={Math.min(100, Math.round((done / req) * 100))}
              status={b.status === 'CHECKED_IN' ? 'success' : 'active'}
              size="small"
              showInfo={false}
            />
          </div>
        );
      },
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 170,
      render: (_, b) => (
        <Button
          type="primary"
          size="small"
          icon={<QrcodeOutlined />}
          disabled={b.status === 'CHECKED_IN' && b.spaceId?.type !== 'GROUP_ROOM'}
          onClick={() => openScannerForBooking(b)}
        >
          {b.status === 'CHECKED_IN' ? 'Quét thêm TV' : 'Quét QR Check-in'}
        </Button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ScanOutlined className="text-indigo-600 text-2xl" />
            <Title level={3} className="m-0!">
              Kiosk Check-in QR Không gian Tự học
            </Title>
            <Tag color={connected ? 'green' : 'default'}>
              {connected ? 'Live Socket.IO' : 'Offline'}
            </Tag>
            {kioskData.demoFastTimers && <Tag color="purple">DEMO_FAST_TIMERS</Tag>}
          </div>
          <Text type="secondary">
            Quét Thẻ QR Động 60s của sinh viên (3 chế độ: Camera / Tải ảnh / Demo nhanh) để check-in vào chỗ.
          </Text>
        </div>

        <Space wrap>
          <Link to="/spaces">
            <Button icon={<CompassOutlined />}>Xem Sơ đồ</Button>
          </Link>
          <Button icon={<ReloadOutlined />} onClick={loadKioskBookings}>
            Làm mới
          </Button>
          <Button
            type="primary"
            size="large"
            icon={<QrcodeOutlined />}
            onClick={() => openScannerForBooking(null)}
          >
            Quét QR Sinh viên (Tự động khớp lịch)
          </Button>
        </Space>
      </div>

      {/* Kiosk Control Strip */}
      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <Space wrap>
            <ClockCircleOutlined className="text-indigo-600" />
            <Text strong>Ngày hôm nay: {dayjs(kioskData.date).format('DD/MM/YYYY')}</Text>
            <Tag color="blue">Cửa sổ: ±{kioskData.checkinGraceMinutes || 15} phút</Tag>
            <Tag color="purple">Phòng nhóm cần tối thiểu {minGroupCheckin} QR khác nhau</Tag>
          </Space>

          <Space wrap>
            <Space size={6}>
              <Switch checked={bypassWindow} onChange={setBypassWindow} size="small" />
              <Text className="text-xs">Bỏ qua khung giờ (Thủ thư Demo)</Text>
            </Space>
            <Button
              size="small"
              icon={<ThunderboltOutlined />}
              loading={sweepLoading}
              onClick={() => handleRunNoShowSweep(false)}
            >
              Quét No-Show đến hạn
            </Button>
            <Button
              size="small"
              danger
              icon={<ThunderboltOutlined />}
              loading={sweepLoading}
              onClick={() => handleRunNoShowSweep(true)}
            >
              Ép quét No-Show (Demo)
            </Button>
          </Space>
        </div>
      </Card>

      {/* Latest Scan Outcome Banner */}
      {lastScanOutcome && (
        <Alert
          closable
          onClose={() => setLastScanOutcome(null)}
          type={
            !lastScanOutcome.ok
              ? 'error'
              : lastScanOutcome.data?.isFullyCheckedIn
                ? 'success'
                : 'info'
          }
          showIcon
          icon={lastScanOutcome.ok ? <CheckCircleOutlined /> : undefined}
          message={
            <span className="font-semibold">
              {lastScanOutcome.ok
                ? lastScanOutcome.data?.isFullyCheckedIn
                  ? `CHECK-IN HOÀN TẤT — ${lastScanOutcome.data?.booking?.spaceId?.code}`
                  : `ĐÃ QUÉT ${lastScanOutcome.data?.checkedInCount}/${lastScanOutcome.data?.requiredCheckinCount} THÀNH VIÊN — ${lastScanOutcome.data?.booking?.spaceId?.code}`
                : `TỪ CHỐI CHECK-IN (${lastScanOutcome.errorCode || 'ERROR'})`}
            </span>
          }
          description={
            lastScanOutcome.ok ? (
              <div className="space-y-1 text-sm">
                <div>{lastScanOutcome.message}</div>
                <div>
                  Người vừa quét:{' '}
                  <strong>
                    {lastScanOutcome.data?.scannerUser?.fullName} (
                    {lastScanOutcome.data?.scannerUser?.studentCode})
                  </strong>
                </div>
                {!lastScanOutcome.data?.isFullyCheckedIn && (
                  <div className="text-indigo-700 font-medium">
                    Đang ở trạng thái chờ nhóm ({lastScanOutcome.data?.checkedInCount}/
                    {lastScanOutcome.data?.requiredCheckinCount} đã check-in). Mời thành viên tiếp
                    theo quét QR!
                  </div>
                )}
              </div>
            ) : (
              lastScanOutcome.message
            )
          }
        />
      )}

      {/* Active Bookings Table */}
      <Card
        className="shadow-sm border-slate-200 rounded-xl"
        title={`Danh sách Lịch đặt chỗ hôm nay (${bookings.length})`}
      >
        <Spin spinning={loading}>
          {bookings.length === 0 ? (
            <Empty description="Hôm nay chưa có lịch đặt chỗ nào đang chờ check-in hoặc đang sử dụng" />
          ) : (
            <Table
              rowKey="_id"
              columns={columns}
              dataSource={bookings}
              pagination={{ pageSize: 10 }}
              scroll={{ x: 820 }}
            />
          )}
        </Spin>
      </Card>

      {/* 3-Mode QR Scanner Modal */}
      <QrScannerModal
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          setTargetBooking(null);
        }}
        onScanSuccess={handleScanSuccess}
        title={
          targetBooking
            ? `Quét QR Check-in — ${targetBooking.spaceId?.code} (${targetBooking.shiftId?.name})`
            : 'Quét QR Sinh viên tại Kiosk'
        }
      />
    </div>
  );
}
