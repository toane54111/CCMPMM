import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  List,
  Popconfirm,
  Progress,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CompassOutlined,
  LogoutOutlined,
  QrcodeOutlined,
  SafetyCertificateOutlined,
  SwapOutlined,
  UserAddOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import QrScannerModal from '../../shared/components/QrScannerModal';
import m2Api from './m2Api';

const { Title, Text } = Typography;

const BOOKING_STATUS_TAG = {
  CONFIRMED: { label: 'Đã xác nhận (Chờ check-in)', color: 'gold' },
  CHECKED_IN: { label: 'Đang sử dụng (Đã check-in)', color: 'green' },
  COMPLETED: { label: 'Đã hoàn tất', color: 'blue' },
  CANCELLED: { label: 'Đã hủy', color: 'default' },
  CANCELLED_BY_SYSTEM: { label: 'Hệ thống hủy (Miễn phạt)', color: 'purple' },
  NO_SHOW: { label: 'No-Show (Bị trừ uy tín)', color: 'red' },
};

export default function MyBookingsPage() {
  const { user, refreshUser } = useAuth();
  const { socket } = useSocket();

  const [loading, setLoading] = useState(true);
  const [bookings, setBookings] = useState([]);
  const [userStatus, setUserStatus] = useState(null);
  const [policySummary, setPolicySummary] = useState({});
  const [activeTab, setActiveTab] = useState('upcoming');
  const [actionLoadingId, setActionLoadingId] = useState('');
  const didAutoPickTab = useRef(false);

  // Add replacement member inline input
  const [addMemberMap, setAddMemberMap] = useState({});

  // QR check-in modal for specific booking
  const [qrModalBooking, setQrModalBooking] = useState(null);

  const loadBookings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await m2Api.getMyBookings();
      const data = res?.data || {};
      setBookings(data.bookings || []);
      setUserStatus(data.userStatus || null);
      setPolicySummary(data.policySummary || {});
    } catch (err) {
      message.error(err.message || 'Không tải được lịch đặt chỗ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBookings();
  }, [loadBookings]);

  useEffect(() => {
    if (!socket) return undefined;
    const refreshHandler = () => loadBookings();
    socket.on('space:status_changed', refreshHandler);
    socket.on('notification:new', refreshHandler);
    return () => {
      socket.off('space:status_changed', refreshHandler);
      socket.off('notification:new', refreshHandler);
    };
  }, [socket, loadBookings]);

  const { upcomingBookings, historyBookings } = useMemo(() => {
    const upcoming = [];
    const history = [];
    for (const b of bookings) {
      const myResp = (b.memberResponses || []).find(
        (r) => String(r.userId) === String(user?._id)
      );
      if (myResp?.status === 'DECLINED' && !b.participantIds?.some((id) => String(id) === String(user?._id))) {
        history.push(b);
      } else if (['CONFIRMED', 'CHECKED_IN'].includes(b.status)) {
        upcoming.push(b);
      } else {
        history.push(b);
      }
    }
    return { upcomingBookings: upcoming, historyBookings: history };
  }, [bookings, user?._id]);

  useEffect(() => {
    if (!loading && !didAutoPickTab.current && bookings.length > 0) {
      didAutoPickTab.current = true;
      if (upcomingBookings.length === 0 && historyBookings.length > 0) {
        setActiveTab('history');
      }
    }
  }, [loading, bookings.length, upcomingBookings.length, historyBookings.length]);

  const handleRespondInvite = async (bookingId, response) => {
    setActionLoadingId(bookingId);
    try {
      const res = await m2Api.respondInvite(bookingId, response);
      message.success(
        response === 'ACCEPTED' ? 'Đã xác nhận tham gia' : 'Đã từ chối lời mời tham gia'
      );
      if (res?.data?.autoCancelled) {
        message.warning('Lịch đã tự động hủy do không đủ số lượng thành viên tối thiểu.');
      }
      await loadBookings();
    } catch (err) {
      message.error(err.message || 'Không thể phản hồi lời mời');
    } finally {
      setActionLoadingId('');
    }
  };

  const handleAddMember = async (bookingId) => {
    const code = (addMemberMap[bookingId] || '').trim().toUpperCase();
    if (!code) {
      message.warning('Vui lòng nhập MSSV cần bổ sung');
      return;
    }
    setActionLoadingId(bookingId);
    try {
      await m2Api.addMember(bookingId, code);
      message.success(`Đã bổ sung thành viên ${code} vào nhóm`);
      setAddMemberMap((prev) => ({ ...prev, [bookingId]: '' }));
      await loadBookings();
    } catch (err) {
      message.error(err.message || 'Không thể bổ sung thành viên');
    } finally {
      setActionLoadingId('');
    }
  };

  const handleCheckoutEarly = async (bookingId) => {
    setActionLoadingId(bookingId);
    try {
      const res = await m2Api.checkoutEarly(bookingId);
      message.success(res?.message || 'Trả chỗ sớm thành công!');
      await Promise.all([loadBookings(), refreshUser()]);
    } catch (err) {
      message.error(err.message || 'Không thể trả chỗ sớm');
    } finally {
      setActionLoadingId('');
    }
  };

  const handleCancelBooking = async (bookingId) => {
    setActionLoadingId(bookingId);
    try {
      await m2Api.cancelBooking(bookingId, 'Người đặt chủ động hủy lịch');
      message.success('Đã hủy lịch đặt chỗ và giải phóng không gian');
      await loadBookings();
    } catch (err) {
      message.error(err.message || 'Không thể hủy lịch');
    } finally {
      setActionLoadingId('');
    }
  };

  const handleQrCheckin = async (qrToken) => {
    if (!qrModalBooking) return;
    setActionLoadingId(qrModalBooking._id);
    try {
      const payload = String(qrToken).startsWith('BOOKING_CODE:')
        ? { bookingCode: String(qrToken).slice('BOOKING_CODE:'.length) }
        : { studentQrToken: qrToken };
      const res = await m2Api.checkinQr(qrModalBooking._id, payload);
      message.success(res?.message || 'Check-in thành công!');
      await loadBookings();
    } catch (err) {
      message.error(err.message || 'Check-in thất bại');
    } finally {
      setActionLoadingId('');
      setQrModalBooking(null);
    }
  };

  const reputationScore = userStatus?.reputationScore ?? user?.reputationScore ?? 100;
  const bookingBanUntil = userStatus?.bookingBanUntil ?? user?.bookingBanUntil;
  const isBanned = bookingBanUntil && new Date(bookingBanUntil) > new Date();

  const renderBookingList = (items) => {
    if (items.length === 0) {
      return <Empty description="Không có lịch đặt chỗ nào trong mục này" className="py-10" />;
    }

    return (
      <List
        dataSource={items}
        className="space-y-3"
        renderItem={(b) => {
          const space = b.spaceId || {};
          const shift = b.shiftId || {};
          const host = b.hostUserId || {};
          const isHost = String(host._id) === String(user?._id);
          const myResponse = (b.memberResponses || []).find(
            (r) => String(r.userId) === String(user?._id)
          );
          const isGroup = space.type === 'GROUP_ROOM';
          const requiredCheckin = isGroup ? policySummary.groupRoomMinCheckinCount || 2 : 1;
          const checkedInCount = b.checkedInParticipants?.length || 0;
          const checkedInIdSet = new Set(
            (b.checkedInParticipants || []).map((c) => String(c.userId?._id || c.userId))
          );
          const totalParticipants = b.participantIds?.length || 1;
          const belowMin = isGroup && b.status === 'CONFIRMED' && totalParticipants < (space.minCapacity || 1);
          const statusMeta = BOOKING_STATUS_TAG[b.status] || { label: b.status, color: 'default' };
          const busy = actionLoadingId === b._id;

          return (
            <Card key={b._id} className="shadow-xs border-slate-200 rounded-xl mb-3!">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag color={isGroup ? 'purple' : 'cyan'}>
                      {isGroup ? 'Phòng họp nhóm' : 'Ghế tự học'}
                    </Tag>
                    <Text strong className="text-base">
                      {space.code} — {space.name}
                    </Text>
                    <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                    {isHost ? (
                      <Tag color="indigo">Bạn là Trưởng nhóm</Tag>
                    ) : (
                      <Tag color="geekblue">
                        Lời mời ({myResponse?.status === 'DECLINED' ? 'Đã từ chối' : myResponse?.respondedAt ? 'Đã chấp nhận' : 'Chờ phản hồi'})
                      </Tag>
                    )}
                  </div>

                  <div className="text-sm text-slate-600 flex flex-wrap gap-x-5 gap-y-1">
                    <span>
                      <strong>Ngày:</strong> {dayjs(b.bookingDate).format('DD/MM/YYYY')}
                    </span>
                    <span>
                      <strong>Ca:</strong> {shift.name} ({shift.startTime} - {shift.endTime})
                    </span>
                    <span>
                      <strong>Vị trí:</strong> Tầng {space.floor} • {space.zone}
                    </span>
                  </div>

                  {b.relocatedFromSpaceId && (
                    <Alert
                      type="info"
                      showIcon
                      icon={<SwapOutlined />}
                      message={`Hệ thống đã tự động dời lịch từ ${b.relocatedFromSpaceId.code} (${b.relocatedFromSpaceId.name}) sang ${space.code} do bảo trì đột xuất.`}
                    />
                  )}

                  {belowMin && (
                    <Alert
                      type="warning"
                      showIcon
                      icon={<WarningOutlined />}
                      message={`Thiếu thành viên: Hiện có ${totalParticipants}/${space.minCapacity} người tối thiểu. Vui lòng bổ sung thêm MSSV trước giờ vào ca để tránh bị tự hủy!`}
                    />
                  )}

                  {b.cancelReason && (
                    <Text type="secondary" className="text-xs block">
                      Ghi chú: {b.cancelReason}
                    </Text>
                  )}

                  {/* Participants & check-in status */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Tag color={checkedInIdSet.has(String(host._id)) ? 'green' : 'default'}>
                      Host: {host.studentCode} {checkedInIdSet.has(String(host._id)) ? '✓ QR' : ''}
                    </Tag>
                    {(b.memberUserIds || []).map((m) => {
                      const resp = (b.memberResponses || []).find(
                        (r) => String(r.userId) === String(m._id)
                      );
                      const hasCheckedIn = checkedInIdSet.has(String(m._id));
                      return (
                        <Tag
                          key={m._id}
                          color={hasCheckedIn ? 'green' : resp?.respondedAt ? 'blue' : 'default'}
                        >
                          {m.studentCode} ({m.fullName.split(' ').slice(-1)[0]})
                          {hasCheckedIn ? ' ✓ QR' : ''}
                        </Tag>
                      );
                    })}
                  </div>

                  {isGroup && ['CONFIRMED', 'CHECKED_IN'].includes(b.status) && (
                    <div className="max-w-sm pt-1">
                      <Text className="text-xs text-slate-600 block mb-0.5">
                        Tiến độ Check-in phòng nhóm: <strong>{checkedInCount}/{requiredCheckin}</strong> thành viên
                      </Text>
                      <Progress
                        percent={Math.min(100, Math.round((checkedInCount / requiredCheckin) * 100))}
                        status={b.status === 'CHECKED_IN' ? 'success' : 'active'}
                        size="small"
                      />
                    </div>
                  )}

                  {/* Host add replacement member */}
                  {isHost && isGroup && b.status === 'CONFIRMED' && totalParticipants < (space.maxCapacity || 1) && (
                    <div className="flex gap-2 max-w-xs pt-1">
                      <Input
                        size="small"
                        placeholder="Thêm MSSV thay thế..."
                        value={addMemberMap[b._id] || ''}
                        onChange={(e) =>
                          setAddMemberMap((prev) => ({ ...prev, [b._id]: e.target.value }))
                        }
                        onPressEnter={() => handleAddMember(b._id)}
                      />
                      <Button
                        size="small"
                        icon={<UserAddOutlined />}
                        loading={busy}
                        onClick={() => handleAddMember(b._id)}
                      >
                        Thêm
                      </Button>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <Space direction="vertical" className="min-w-[190px]">
                  {b.status === 'CONFIRMED' && !isHost && myResponse?.status !== 'DECLINED' && (
                    <Space className="w-full">
                      {!myResponse?.respondedAt && (
                        <Button
                          size="small"
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          loading={busy}
                          onClick={() => handleRespondInvite(b._id, 'ACCEPTED')}
                        >
                          Chấp nhận
                        </Button>
                      )}
                      <Popconfirm
                        title="Từ chối tham gia lịch này?"
                        description="Nếu nhóm không đủ người tối thiểu, trưởng nhóm sẽ được cảnh báo."
                        onConfirm={() => handleRespondInvite(b._id, 'DECLINED')}
                      >
                        <Button
                          size="small"
                          danger
                          icon={<CloseCircleOutlined />}
                          loading={busy}
                        >
                          Từ chối
                        </Button>
                      </Popconfirm>
                    </Space>
                  )}

                  {b.status === 'CONFIRMED' && (
                    <Button
                      type="primary"
                      icon={<QrcodeOutlined />}
                      loading={busy}
                      block
                      onClick={() => setQrModalBooking(b)}
                    >
                      Quét QR Check-in
                    </Button>
                  )}

                  {b.status === 'CHECKED_IN' && (
                    <Popconfirm
                      title="Xác nhận trả chỗ sớm?"
                      description={`Chỗ sẽ được mở lại cho người khác và bạn nhận +${policySummary.earlyCheckoutBonusPoints || 2} điểm uy tín.`}
                      onConfirm={() => handleCheckoutEarly(b._id)}
                    >
                      <Button
                        type="primary"
                        className="bg-emerald-600! hover:bg-emerald-500!"
                        icon={<LogoutOutlined />}
                        loading={busy}
                        block
                      >
                        Trả chỗ sớm (+{policySummary.earlyCheckoutBonusPoints || 2} uy tín)
                      </Button>
                    </Popconfirm>
                  )}

                  {b.status === 'CONFIRMED' && isHost && (
                    <Popconfirm
                      title="Hủy lịch đặt chỗ này?"
                      onConfirm={() => handleCancelBooking(b._id)}
                    >
                      <Button danger block loading={busy}>
                        Hủy lịch đặt
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              </div>
            </Card>
          );
        }}
      />
    );
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarOutlined className="text-indigo-600 text-2xl" />
          <Title level={3} className="m-0!">
            Lịch Đặt chỗ & Điểm Uy tín
          </Title>
        </div>

        <Link to="/spaces">
          <Button type="primary" icon={<CompassOutlined />}>
            Đặt chỗ mới
          </Button>
        </Link>
      </div>

      {/* Reputation Score Banner */}
      <Card className="shadow-xs border-slate-200 rounded-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-4 space-y-1.5">
            <Space>
              <SafetyCertificateOutlined className="text-indigo-600 text-lg" />
              <Text strong>Điểm Uy tín Đặt chỗ Hiện tại</Text>
            </Space>
            <div className="flex items-center gap-3">
              <Title level={2} className="m-0! text-indigo-700!">
                {reputationScore} / 100
              </Title>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  reputationScore >= (policySummary.minReputationToBook || 70)
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {reputationScore >= (policySummary.minReputationToBook || 70)
                  ? 'Đủ điều kiện đặt chỗ'
                  : 'Dưới ngưỡng tối thiểu'}
              </span>
            </div>
            <Progress
              percent={reputationScore}
              strokeColor={reputationScore >= 70 ? '#4f46e5' : '#ef4444'}
              showInfo={false}
              size="small"
            />
          </div>

          <div className="lg:col-span-8 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-1.5 font-semibold text-xs text-slate-800">
                  <CheckCircleOutlined className="text-indigo-600" />
                  <span>Check-in đúng giờ</span>
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  Quét QR trong ±{policySummary.checkinGraceMinutes || 15} phút quanh đầu ca học.
                </div>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200/80">
                <div className="flex items-center gap-1.5 font-semibold text-xs text-emerald-900">
                  <LogoutOutlined className="text-emerald-600" />
                  <span>Trả chỗ sớm</span>
                </div>
                <div className="mt-1 text-xs text-emerald-800">
                  Cộng <strong>+{policySummary.earlyCheckoutBonusPoints || 2} điểm</strong> uy tín (tối đa 100).
                </div>
              </div>

              <div className="p-3 rounded-xl bg-rose-50/50 border border-rose-200/80">
                <div className="flex items-center gap-1.5 font-semibold text-xs text-rose-900">
                  <WarningOutlined className="text-rose-600" />
                  <span>Bỏ lịch (No-Show)</span>
                </div>
                <div className="mt-1 text-xs text-rose-800">
                  Trừ <strong>-{policySummary.noShowPenaltyPoints || 15} điểm</strong>; dưới{' '}
                  {policySummary.minReputationToBook || 70} khóa 7 ngày.
                </div>
              </div>
            </div>

            {isBanned && (
              <Alert
                type="error"
                showIcon
                message={`Đang tạm khóa đặt chỗ đến ${dayjs(bookingBanUntil).format('DD/MM/YYYY HH:mm')}`}
              />
            )}
          </div>
        </div>
      </Card>

      {/* Bookings Tabs */}
      <Card className="shadow-sm border-slate-200 rounded-xl">
        <Spin spinning={loading}>
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              {
                key: 'upcoming',
                label: `Sắp tới & Đang hoạt động (${upcomingBookings.length})`,
                children: renderBookingList(upcomingBookings),
              },
              {
                key: 'history',
                label: `Lịch sử & Đã kết thúc (${historyBookings.length})`,
                children: renderBookingList(historyBookings),
              },
            ]}
          />
        </Spin>
      </Card>

      {/* QR Scanner Modal for booking check-in */}
      <QrScannerModal
        open={Boolean(qrModalBooking)}
        onClose={() => setQrModalBooking(null)}
        onScanSuccess={handleQrCheckin}
        extraDemoItems={
          qrModalBooking
            ? [
                {
                  label: `Check-in nhanh (${qrModalBooking.spaceId?.code || 'Lịch này'})`,
                  value: `BOOKING_CODE:${qrModalBooking._id}`,
                },
              ]
            : []
        }
        title={
          qrModalBooking
            ? `Quét QR Check-in — ${qrModalBooking.spaceId?.code || ''}`
            : 'Quét QR Check-in'
        }
      />
    </div>
  );
}
