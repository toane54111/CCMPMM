import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  Alert,
  Badge,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Divider,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Select,
  Space,
  Spin,
  Switch,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CompassOutlined,
  ExpandOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  ScanOutlined,
  TeamOutlined,
  ToolOutlined,
  UserAddOutlined,
  UserOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';
import { useSocket } from '../../shared/context/SocketContext';
import m2Api from './m2Api';

const { Title, Text } = Typography;

const STATUS_META = {
  AVAILABLE: {
    label: 'Còn trống',
    color: 'green',
    fill: '#ecfdf5',
    stroke: '#10b981',
    text: '#065f46',
    badge: '#10b981',
  },
  BOOKED: {
    label: 'Đã đặt (Chờ check-in)',
    color: 'gold',
    fill: '#fffbeb',
    stroke: '#f59e0b',
    text: '#92400e',
    badge: '#f59e0b',
  },
  OCCUPIED: {
    label: 'Đang sử dụng',
    color: 'red',
    fill: '#fef2f2',
    stroke: '#ef4444',
    text: '#991b1b',
    badge: '#ef4444',
  },
  MAINTENANCE: {
    label: 'Đang bảo trì',
    color: 'default',
    fill: '#f1f5f9',
    stroke: '#64748b',
    text: '#475569',
    badge: '#64748b',
  },
};

export default function SpaceBookingMapPage() {
  const { user, refreshUser } = useAuth();
  const { socket, connected, joinSpaceMap, leaveSpaceMap } = useSocket();

  const isStaff = user?.role === 'LIBRARIAN' || user?.role === 'ADMIN';

  const [selectedDate, setSelectedDate] = useState(() => dayjs().format('YYYY-MM-DD'));
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [selectedFloor, setSelectedFloor] = useState(null);

  const [mapData, setMapData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [demoUsers, setDemoUsers] = useState([]);

  // Drawer state
  const [activeSpace, setActiveSpace] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Booking form state
  const [purpose, setPurpose] = useState('');
  const [memberInput, setMemberInput] = useState('');
  const [memberCodes, setMemberCodes] = useState([]);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState('');

  // Maintenance state
  const [maintReason, setMaintReason] = useState('');
  const [maintSubmitting, setMaintSubmitting] = useState(false);
  const [relocateResult, setRelocateResult] = useState(null);

  // Create space modal (for staff)
  const [createSpaceOpen, setCreateSpaceOpen] = useState(false);
  const [createSpaceForm] = Form.useForm();
  const [createSpaceLoading, setCreateSpaceLoading] = useState(false);

  // Interactive SVG map zoom & drag-to-pan
  const [mapZoom, setMapZoom] = useState(1);
  const mapViewportRef = useRef(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });

  const handleMapMouseDown = (e) => {
    const el = mapViewportRef.current;
    if (!el) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
  };

  const handleMapMouseMove = (e) => {
    const st = dragRef.current;
    const el = mapViewportRef.current;
    if (!st.active || !el) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      st.moved = true;
    }
    el.scrollLeft = st.scrollLeft - dx;
    el.scrollTop = st.scrollTop - dy;
  };

  const handleMapMouseUp = () => {
    dragRef.current.active = false;
  };

  const fetchMap = useCallback(
    async (dateVal = selectedDate, shiftVal = selectedShiftId) => {
      setLoading(true);
      try {
        const params = { date: dateVal };
        if (shiftVal) params.shiftId = shiftVal;
        const res = await m2Api.getSpaceMap(params);
        const data = res?.data;
        setMapData(data);

        if (!shiftVal && data?.selectedShift?._id) {
          setSelectedShiftId(data.selectedShift._id);
        }
        if (data?.floors?.length > 0) {
          setSelectedFloor((prev) =>
            prev !== null && data.floors.includes(prev) ? prev : data.floors[0]
          );
        }

        // Sync activeSpace if drawer is open
        setActiveSpace((prev) => {
          if (!prev || !data?.spaces) return prev;
          return data.spaces.find((s) => s._id === prev._id) || prev;
        });
      } catch (err) {
        message.error(err.message || 'Không tải được sơ đồ không gian học');
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, selectedShiftId]
  );

  useEffect(() => {
    fetchMap(selectedDate, selectedShiftId);
  }, [selectedDate, selectedShiftId, fetchMap]);

  useEffect(() => {
    m2Api
      .getDemoUsers()
      .then((res) => {
        const list = Array.isArray(res?.data) ? res.data : [];
        setDemoUsers(list.filter((u) => u.studentCode !== user?.studentCode));
      })
      .catch(() => {});
  }, [user?.studentCode]);

  // Socket.IO realtime subscription for current date + shift
  useEffect(() => {
    if (!selectedDate || !selectedShiftId) return undefined;
    joinSpaceMap(selectedDate, selectedShiftId);

    const handleStatusChanged = (payload) => {
      if (
        !payload?.bookingDate ||
        (payload.bookingDate === selectedDate && String(payload.shiftId) === String(selectedShiftId))
      ) {
        fetchMap(selectedDate, selectedShiftId);
      }
    };

    if (socket) {
      socket.on('space:status_changed', handleStatusChanged);
    }

    return () => {
      leaveSpaceMap(selectedDate, selectedShiftId);
      if (socket) {
        socket.off('space:status_changed', handleStatusChanged);
      }
    };
  }, [socket, selectedDate, selectedShiftId, joinSpaceMap, leaveSpaceMap, fetchMap]);

  const floorSpaces = useMemo(() => {
    const spaces = mapData?.spaces || [];
    if (selectedFloor === null) return spaces;
    return spaces.filter((s) => s.floor === selectedFloor);
  }, [mapData?.spaces, selectedFloor]);

  const svgBounds = useMemo(() => {
    if (floorSpaces.length === 0) {
      return { width: 880, height: 460 };
    }
    let maxX = 860;
    let maxY = 440;
    for (const sp of floorSpaces) {
      const c = sp.mapCoordinates || { x: 40, y: 40, width: 60, height: 60 };
      maxX = Math.max(maxX, (c.x || 0) + (c.width || 60) + 50);
      maxY = Math.max(maxY, (c.y || 0) + (c.height || 60) + 50);
    }
    return { width: maxX, height: maxY };
  }, [floorSpaces]);

  const floorStats = useMemo(() => {
    const counts = { AVAILABLE: 0, BOOKED: 0, OCCUPIED: 0, MAINTENANCE: 0 };
    for (const sp of floorSpaces) {
      if (counts[sp.liveStatus] !== undefined) {
        counts[sp.liveStatus] += 1;
      }
    }
    return counts;
  }, [floorSpaces]);

  const zonesOnFloor = useMemo(() => {
    const zoneMap = new Map();
    for (const sp of floorSpaces) {
      const c = sp.mapCoordinates || { x: 40, y: 40, width: 60, height: 60 };
      if (!zoneMap.has(sp.zone)) {
        zoneMap.set(sp.zone, {
          name: sp.zone,
          minX: c.x,
          minY: c.y,
          maxX: c.x + c.width,
          maxY: c.y + c.height,
        });
      } else {
        const z = zoneMap.get(sp.zone);
        z.minX = Math.min(z.minX, c.x);
        z.minY = Math.min(z.minY, c.y);
        z.maxX = Math.max(z.maxX, c.x + c.width);
        z.maxY = Math.max(z.maxY, c.y + c.height);
      }
    }
    return Array.from(zoneMap.values());
  }, [floorSpaces]);

  const openSpaceDrawer = (space) => {
    setActiveSpace(space);
    setPurpose(space.type === 'GROUP_ROOM' ? 'Thảo luận nhóm học tập' : 'Tự học cá nhân');
    setMemberInput('');
    setMemberCodes([]);
    setBookingError('');
    setMaintReason(space.maintenanceReason || '');
    setRelocateResult(null);
    setDrawerOpen(true);
  };

  const handleAddMemberChip = (rawCode) => {
    const code = String(rawCode || memberInput)
      .trim()
      .toUpperCase();
    if (!code) return;
    if (code === user?.studentCode?.toUpperCase()) {
      message.warning('Bạn đã là Trưởng nhóm của lịch đặt này rồi');
      return;
    }
    if (memberCodes.includes(code)) {
      message.info(`Mã ${code} đã được thêm`);
      return;
    }
    setMemberCodes((prev) => [...prev, code]);
    setMemberInput('');
  };

  const handleRemoveMemberChip = (code) => {
    setMemberCodes((prev) => prev.filter((c) => c !== code));
  };

  const handleCreateBooking = async () => {
    if (!activeSpace || !selectedShiftId) return;
    setBookingError('');
    setBookingSubmitting(true);
    try {
      await m2Api.createBooking({
        spaceId: activeSpace._id,
        bookingDate: selectedDate,
        shiftId: selectedShiftId,
        memberStudentCodes: activeSpace.type === 'GROUP_ROOM' ? memberCodes : [],
        purpose: purpose.trim() || undefined,
      });
      message.success(`Đặt ${activeSpace.code} thành công!`);
      await Promise.all([fetchMap(selectedDate, selectedShiftId), refreshUser()]);
      setDrawerOpen(false);
    } catch (err) {
      setBookingError(err.message || 'Không thể đặt chỗ');
      message.error(err.message || 'Không thể đặt chỗ');
    } finally {
      setBookingSubmitting(false);
    }
  };

  const handleToggleMaintenance = async () => {
    if (!activeSpace) return;
    const nextStatus = activeSpace.status === 'MAINTENANCE' ? 'ACTIVE' : 'MAINTENANCE';
    setMaintSubmitting(true);
    setRelocateResult(null);
    try {
      const res = await m2Api.toggleMaintenance(activeSpace._id, {
        status: nextStatus,
        maintenanceReason: nextStatus === 'MAINTENANCE' ? maintReason || 'Bảo trì định kỳ' : '',
      });
      const data = res?.data;
      setRelocateResult(data);
      message.success(res?.message || 'Cập nhật trạng thái bảo trì thành công');
      await fetchMap(selectedDate, selectedShiftId);
    } catch (err) {
      message.error(err.message || 'Không thể cập nhật trạng thái bảo trì');
    } finally {
      setMaintSubmitting(false);
    }
  };

  const handleCreateSpace = async (values) => {
    setCreateSpaceLoading(true);
    try {
      await m2Api.createSpace({
        code: values.code,
        name: values.name,
        type: values.type,
        floor: values.floor,
        zone: values.zone,
        minCapacity: values.minCapacity,
        maxCapacity: values.maxCapacity,
        amenities: values.amenities
          ? values.amenities
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        mapCoordinates: {
          x: values.x,
          y: values.y,
          width: values.width,
          height: values.height,
        },
      });
      message.success('Tạo không gian học mới thành công');
      setCreateSpaceOpen(false);
      createSpaceForm.resetFields();
      await fetchMap(selectedDate, selectedShiftId);
    } catch (err) {
      message.error(err.message || 'Không thể tạo không gian mới');
    } finally {
      setCreateSpaceLoading(false);
    }
  };

  const policySummary = mapData?.policySummary || {};
  const maxAdvanceDays = policySummary.maxAdvanceBookingDays || 7;
  const graceMinutes = policySummary.checkinGraceMinutes || 15;
  const shifts = mapData?.shifts || [];
  const floors = mapData?.floors || [];

  const getShiftTiming = (shift) => {
    if (!shift?.startTime || !shift?.endTime) return null;
    const todayStr = dayjs().format('YYYY-MM-DD');
    if (selectedDate !== todayStr) {
      return {
        pill: null,
        caption: `Đặt chỗ trước cho ngày ${dayjs(selectedDate).format('DD/MM/YYYY')} (${shift.startTime} – ${shift.endTime})`,
      };
    }
    const now = dayjs();
    const [sh, sm] = String(shift.startTime).split(':').map(Number);
    const [eh, em] = String(shift.endTime).split(':').map(Number);
    const start = now.hour(sh || 0).minute(sm || 0).second(0);
    const end = now.hour(eh || 0).minute(em || 0).second(0);
    const checkinOpen = start.subtract(graceMinutes, 'minute');
    const checkinClose = start.add(graceMinutes, 'minute');

    if (now.isAfter(end)) {
      return {
        pill: 'Đã qua',
        pillTone: 'past',
        caption: `${shift.name} hôm nay đã kết thúc lúc ${shift.endTime}.`,
      };
    }
    if (now.isAfter(checkinOpen) && now.isBefore(checkinClose)) {
      const remain = Math.max(1, checkinClose.diff(now, 'minute'));
      return {
        pill: 'Đang mở check-in',
        pillTone: 'live',
        caption: `${shift.name} đang trong khung mở check-in (còn ${remain} phút trước hạn thu hồi No-Show).`,
      };
    }
    if (now.isAfter(start) && now.isBefore(end)) {
      return {
        pill: 'Đang diễn ra',
        pillTone: 'live',
        caption: `${shift.name} đang diễn ra (${shift.startTime} – ${shift.endTime}). Ghế trống có thể đặt và sử dụng ngay.`,
      };
    }
    const minsUntil = Math.max(1, start.diff(now, 'minute'));
    return {
      pill: minsUntil <= 90 ? `Sau ${minsUntil}p` : null,
      pillTone: 'upcoming',
      caption: `${shift.name} bắt đầu lúc ${shift.startTime} (cho phép quét QR check-in sớm ${graceMinutes} phút).`,
    };
  };

  const selectedShiftObj = shifts.find((s) => String(s._id) === String(selectedShiftId)) || mapData?.selectedShift;
  const activeShiftTiming = getShiftTiming(selectedShiftObj);

  const totalParticipants = 1 + (activeSpace?.type === 'GROUP_ROOM' ? memberCodes.length : 0);
  const isCapacityValid =
    activeSpace &&
    totalParticipants >= activeSpace.minCapacity &&
    totalParticipants <= activeSpace.maxCapacity;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CompassOutlined className="text-indigo-600 text-2xl" />
          <Title level={3} className="m-0!">
            Sơ đồ Đặt chỗ Tự học
          </Title>
        </div>

        <Space wrap>
          <Link to="/my-bookings">
            <Button icon={<CalendarOutlined />}>Lịch của tôi</Button>
          </Link>
          {isStaff && (
            <>
              <Link to="/spaces/kiosk">
                <Button type="primary" ghost icon={<ScanOutlined />}>
                  Mở Kiosk Check-in
                </Button>
              </Link>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => setCreateSpaceOpen(true)}
              >
                Thêm không gian
              </Button>
            </>
          )}
        </Space>
      </div>

      {/* Ban / low reputation notice */}
      {user?.bookingBanUntil && new Date(user.bookingBanUntil) > new Date() && (
        <Alert
          type="error"
          showIcon
          message="Tài khoản đang bị tạm khóa quyền đặt chỗ"
          description={`Điểm uy tín của bạn dưới ngưỡng ${policySummary.minReputationToBook || 70}. Khóa đặt chỗ đến ${dayjs(
            user.bookingBanUntil
          ).format('DD/MM/YYYY HH:mm')}.`}
        />
      )}

      {/* Controls: Date on top, Equal-width Shifts row below */}
      <Card className="shadow-sm border-slate-200 rounded-xl">
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="w-full sm:w-64 space-y-1.5">
              <Text strong className="text-xs text-slate-600 block">
                Ngày sử dụng
              </Text>
              <DatePicker
                size="large"
                className="w-full"
                allowClear={false}
                value={dayjs(selectedDate)}
                format="DD/MM/YYYY"
                disabledDate={(current) => {
                  const today = dayjs().startOf('day');
                  const maxDay = today.add(maxAdvanceDays, 'day');
                  return current < today || current > maxDay;
                }}
                onChange={(d) => {
                  if (d) setSelectedDate(d.format('YYYY-MM-DD'));
                }}
              />
            </div>

            {activeShiftTiming?.caption && (
              <div className="flex items-center gap-1.5 text-xs text-slate-600 pb-1">
                <ClockCircleOutlined className="text-indigo-600 shrink-0" />
                <span>{activeShiftTiming.caption}</span>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Text strong className="text-xs text-slate-600 block">
              Ca học
            </Text>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
              {shifts.map((shift) => {
                const active = String(shift._id) === String(selectedShiftId);
                const timing = getShiftTiming(shift);
                return (
                  <Button
                    key={shift._id}
                    type={active ? 'primary' : 'default'}
                    onClick={() => setSelectedShiftId(shift._id)}
                    className={`w-full! h-auto! py-2! px-3! flex! items-center! justify-between! ${
                      !active && timing?.pillTone === 'past' ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="w-full text-left leading-tight">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-xs truncate">{shift.name}</span>
                        {timing?.pill && (
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-full font-medium shrink-0 ${
                              active
                                ? 'bg-white/20 text-white'
                                : timing.pillTone === 'live'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : timing.pillTone === 'upcoming'
                                    ? 'bg-indigo-50 text-indigo-700'
                                    : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {timing.pill}
                          </span>
                        )}
                      </div>
                      <div className={`text-[11px] mt-1 ${active ? 'text-indigo-100' : 'text-slate-500'}`}>
                        {shift.startTime} - {shift.endTime}
                      </div>
                    </div>
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      {/* Floor Tabs + SVG Map */}
      <Card className="shadow-xs border-slate-200 rounded-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-3">
          <Tabs
            activeKey={selectedFloor !== null ? String(selectedFloor) : 'all'}
            onChange={(key) => {
              setSelectedFloor(key === 'all' ? null : Number(key));
              setMapZoom(1);
            }}
            items={[
              ...floors.map((f) => ({
                key: String(f),
                label: `Tầng ${f}`,
              })),
            ]}
            className="mb-0!"
          />

          <div className="flex flex-wrap items-center justify-between gap-4">
            <Space wrap size={12}>
              {Object.entries(STATUS_META).map(([key, meta]) => {
                const count = floorStats[key] || 0;
                return (
                  <Space
                    key={key}
                    size={5}
                    className={count === 0 ? 'opacity-45' : ''}
                  >
                    <span
                      className="inline-block w-3.5 h-3.5 rounded-sm border"
                      style={{ backgroundColor: meta.fill, borderColor: meta.stroke }}
                    />
                    <Text className="text-xs">
                      {meta.label}: <strong>{count}</strong>
                    </Text>
                  </Space>
                );
              })}
            </Space>

            {/* Zoom controls */}
            <Space.Compact size="small">
              <Tooltip title="Thu nhỏ sơ đồ">
                <Button
                  icon={<ZoomOutOutlined />}
                  disabled={mapZoom <= 0.8}
                  onClick={() => setMapZoom((z) => Math.max(0.8, Number((z - 0.2).toFixed(2))))}
                />
              </Tooltip>
              <Tooltip title="Đặt lại tỷ lệ 100%">
                <Button icon={<ExpandOutlined />} onClick={() => setMapZoom(1)}>
                  {Math.round(mapZoom * 100)}%
                </Button>
              </Tooltip>
              <Tooltip title="Phóng to sơ đồ (kéo chuột để di chuyển)">
                <Button
                  icon={<ZoomInOutlined />}
                  disabled={mapZoom >= 1.8}
                  onClick={() => setMapZoom((z) => Math.min(1.8, Number((z + 0.2).toFixed(2))))}
                />
              </Tooltip>
            </Space.Compact>
          </div>
        </div>

        <Spin spinning={loading} tip="Đang tải sơ đồ thời gian thực...">
          {floorSpaces.length === 0 ? (
            <Empty description="Chưa có không gian học nào ở tầng này" className="py-12" />
          ) : (
            <div
              ref={mapViewportRef}
              onMouseDown={handleMapMouseDown}
              onMouseMove={handleMapMouseMove}
              onMouseUp={handleMapMouseUp}
              onMouseLeave={handleMapMouseUp}
              className={`overflow-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3 max-h-[580px] ${
                mapZoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
            >
              <svg
                viewBox={`0 0 ${svgBounds.width} ${svgBounds.height}`}
                style={{
                  width: `${Math.round(mapZoom * 100)}%`,
                  minWidth: `${Math.round(760 * mapZoom)}px`,
                }}
                className="h-auto select-none mx-auto"
              >
                <defs>
                  <pattern id="gridPattern" width="30" height="30" patternUnits="userSpaceOnUse">
                    <path
                      d="M 30 0 L 0 0 0 30"
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="0.7"
                    />
                  </pattern>
                </defs>

                {/* Architectural grid background */}
                <rect width={svgBounds.width} height={svgBounds.height} fill="url(#gridPattern)" rx="12" />

                {/* Zone bounding boxes */}
                {zonesOnFloor.map((z) => (
                  <g key={z.name}>
                    <rect
                      x={Math.max(8, z.minX - 18)}
                      y={Math.max(8, z.minY - 28)}
                      width={z.maxX - z.minX + 36}
                      height={z.maxY - z.minY + 44}
                      rx="12"
                      fill="rgba(255,255,255,0.65)"
                      stroke="#cbd5e1"
                      strokeDasharray="6 4"
                      strokeWidth="1.5"
                    />
                    <text
                      x={Math.max(18, z.minX - 6)}
                      y={Math.max(22, z.minY - 10)}
                      fontSize="12"
                      fontWeight="600"
                      fill="#475569"
                    >
                      {z.name}
                    </text>
                  </g>
                ))}

                {/* Interactive Study Spaces */}
                {floorSpaces.map((sp) => {
                  const c = sp.mapCoordinates || { x: 40, y: 40, width: 70, height: 60 };
                  const meta = STATUS_META[sp.liveStatus] || STATUS_META.AVAILABLE;
                  const isMyBooking = (sp.activeBooking?.participantIds || []).some(
                    (id) => String(id) === String(user?._id)
                  );
                  const isGroup = sp.type === 'GROUP_ROOM';
                  const checkedIn = sp.activeBooking?.checkedInCount || 0;
                  const required = sp.activeBooking?.requiredCheckinCount || 2;

                  const amenitiesList =
                    Array.isArray(sp.amenities) && sp.amenities.length > 0
                      ? sp.amenities.join(' • ')
                      : isGroup
                        ? 'Màn hình trình chiếu • Bảng trắng • Ổ cắm điện • Điều hòa'
                        : 'Ổ cắm điện cá nhân • Đèn bàn • Khu yên tĩnh';

                  const tooltipContent = (
                    <div className="space-y-1 text-xs py-0.5">
                      <div className="font-semibold text-white">
                        {sp.code} — {sp.name}
                      </div>
                      <div className="text-slate-200">
                        Khu vực: {sp.zone} •{' '}
                        {isGroup
                          ? `Nhóm ${sp.minCapacity}–${sp.maxCapacity} người`
                          : 'Cá nhân (1 người)'}
                      </div>
                      <div className="text-slate-300">Tiện ích: {amenitiesList}</div>
                      <div className="pt-0.5 font-medium text-indigo-200">
                        Trạng thái: {meta.label} — Bấm để xem / đặt chỗ
                      </div>
                    </div>
                  );

                  return (
                    <Tooltip key={sp._id} title={tooltipContent} mouseEnterDelay={0.15}>
                      <g
                        onClick={() => {
                          if (!dragRef.current.moved) {
                            openSpaceDrawer(sp);
                          }
                        }}
                        className="cursor-pointer transition-opacity hover:opacity-85"
                      >
                        {isMyBooking && (
                          <rect
                            x={c.x - 4}
                            y={c.y - 4}
                            width={c.width + 8}
                            height={c.height + 8}
                            rx={isGroup ? 14 : 10}
                            fill="none"
                            stroke="#4f46e5"
                            strokeWidth="2.5"
                            strokeDasharray="4 2"
                          />
                        )}

                        <rect
                          x={c.x}
                          y={c.y}
                          width={c.width}
                          height={c.height}
                          rx={isGroup ? 10 : 8}
                          fill={meta.fill}
                          stroke={meta.stroke}
                          strokeWidth="2"
                        />

                        <text
                          x={c.x + c.width / 2}
                          y={c.y + (isGroup ? c.height / 2 - 8 : c.height / 2 + 2)}
                          textAnchor="middle"
                          fontSize={isGroup ? '13' : '11'}
                          fontWeight="700"
                          fill={meta.text}
                        >
                          {sp.code}
                        </text>

                        {isGroup ? (
                          <text
                            x={c.x + c.width / 2}
                            y={c.y + c.height / 2 + 10}
                            textAnchor="middle"
                            fontSize="10.5"
                            fill={meta.text}
                          >
                            {sp.minCapacity}-{sp.maxCapacity} người
                            {sp.liveStatus === 'BOOKED' && checkedIn > 0
                              ? ` (${checkedIn}/${required} QR)`
                              : ''}
                          </text>
                        ) : (
                          <text
                            x={c.x + c.width / 2}
                            y={c.y + c.height / 2 + 15}
                            textAnchor="middle"
                            fontSize="9"
                            fill={meta.text}
                          >
                            {sp.liveStatus === 'AVAILABLE'
                              ? 'Trống'
                              : sp.liveStatus === 'BOOKED'
                                ? 'Đã đặt'
                                : sp.liveStatus === 'OCCUPIED'
                                  ? 'Đang ngồi'
                                  : 'Bảo trì'}
                          </text>
                        )}

                        {isMyBooking && (
                          <circle cx={c.x + c.width - 8} cy={c.y + 8} r="5" fill="#4f46e5" />
                        )}
                      </g>
                    </Tooltip>
                  );
                })}
              </svg>
            </div>
          )}
        </Spin>

        {/* Compact quick-select list below map */}
        {floorSpaces.length > 0 && (
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
            {floorSpaces.map((sp) => {
              const meta = STATUS_META[sp.liveStatus] || STATUS_META.AVAILABLE;
              return (
                <button
                  key={sp._id}
                  type="button"
                  onClick={() => openSpaceDrawer(sp)}
                  className="text-left p-2.5 rounded-lg border border-slate-200 hover:border-indigo-400 bg-white transition cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1">
                    <Text strong className="text-xs">
                      {sp.code}
                    </Text>
                    <Badge color={meta.badge} />
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{sp.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {sp.type === 'GROUP_ROOM' ? `Nhóm ${sp.minCapacity}-${sp.maxCapacity} chỗ` : 'Ghế đơn'}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* Space Detail & Booking Drawer */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={480}
        title={
          activeSpace ? (
            <Space>
              <Tag color={activeSpace.type === 'GROUP_ROOM' ? 'purple' : 'cyan'}>
                {activeSpace.type === 'GROUP_ROOM' ? 'Phòng họp nhóm' : 'Ghế tự học'}
              </Tag>
              <span>
                {activeSpace.code} — {activeSpace.name}
              </span>
            </Space>
          ) : (
            'Chi tiết không gian'
          )
        }
      >
        {activeSpace && (
          <div className="space-y-5">
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="Vị trí">
                Tầng {activeSpace.floor} • {activeSpace.zone}
              </Descriptions.Item>
              <Descriptions.Item label="Sức chứa">
                {activeSpace.minCapacity === activeSpace.maxCapacity
                  ? `${activeSpace.maxCapacity} người`
                  : `${activeSpace.minCapacity} – ${activeSpace.maxCapacity} người`}
              </Descriptions.Item>
              <Descriptions.Item label="Trạng thái ca đang chọn">
                <Tag color={STATUS_META[activeSpace.liveStatus]?.color}>
                  {STATUS_META[activeSpace.liveStatus]?.label}
                </Tag>
              </Descriptions.Item>
              {activeSpace.amenities?.length > 0 && (
                <Descriptions.Item label="Tiện ích">
                  <Space wrap size={[4, 4]}>
                    {activeSpace.amenities.map((am) => (
                      <Tag key={am}>{am}</Tag>
                    ))}
                  </Space>
                </Descriptions.Item>
              )}
              {activeSpace.status === 'MAINTENANCE' && activeSpace.maintenanceReason && (
                <Descriptions.Item label="Lý do bảo trì">
                  <Text type="danger">{activeSpace.maintenanceReason}</Text>
                </Descriptions.Item>
              )}
            </Descriptions>

            {/* Booking Form if AVAILABLE */}
            {activeSpace.liveStatus === 'AVAILABLE' && (
              <Card
                size="small"
                title={
                  <Space>
                    <CheckCircleOutlined className="text-emerald-600" />
                    <span>Đặt chỗ ca đang chọn</span>
                  </Space>
                }
                className="border-emerald-200 bg-emerald-50/20"
              >
                <div className="space-y-3">
                  {bookingError && <Alert type="error" showIcon message={bookingError} />}

                  <div className="text-xs text-slate-600 bg-white p-2.5 rounded border border-slate-200">
                    <div>
                      <strong>Ngày:</strong> {dayjs(selectedDate).format('DD/MM/YYYY')}
                    </div>
                    <div>
                      <strong>Ca học:</strong>{' '}
                      {mapData?.selectedShift
                        ? `${mapData.selectedShift.name} (${mapData.selectedShift.startTime} - ${mapData.selectedShift.endTime})`
                        : '—'}
                    </div>
                    <div>
                      <strong>Trưởng nhóm (Host):</strong> {user?.fullName} ({user?.studentCode})
                    </div>
                  </div>

                  <div>
                    <Text strong className="text-xs block mb-1">
                      Mục đích sử dụng
                    </Text>
                    <Input
                      value={purpose}
                      onChange={(e) => setPurpose(e.target.value)}
                      placeholder="VD: Ôn thi Giải tích, Thảo luận đồ án..."
                    />
                  </div>

                  {activeSpace.type === 'GROUP_ROOM' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Text strong className="text-xs">
                          <TeamOutlined className="mr-1" />
                          Thành viên đi kèm (MSSV)
                        </Text>
                        <Tag color={isCapacityValid ? 'green' : 'orange'}>
                          Tổng: {totalParticipants} / {activeSpace.minCapacity}–{activeSpace.maxCapacity} người
                        </Tag>
                      </div>

                      <div className="flex gap-2">
                        <Input
                          value={memberInput}
                          onChange={(e) => setMemberInput(e.target.value)}
                          onPressEnter={() => handleAddMemberChip()}
                          placeholder="Nhập MSSV thành viên (VD: SV2024002)"
                        />
                        <Button icon={<UserAddOutlined />} onClick={() => handleAddMemberChip()}>
                          Thêm
                        </Button>
                      </div>

                      {memberCodes.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <Tag color="indigo">Host: {user?.studentCode}</Tag>
                          {memberCodes.map((code) => (
                            <Tag
                              key={code}
                              closable
                              color="blue"
                              onClose={() => handleRemoveMemberChip(code)}
                            >
                              {code}
                            </Tag>
                          ))}
                        </div>
                      )}

                      {demoUsers.length > 0 && (
                        <div className="p-2 bg-slate-50 rounded border border-slate-200">
                          <Text type="secondary" className="text-[11px] block mb-1.5">
                            Chọn nhanh thành viên Demo:
                          </Text>
                          <div className="flex flex-wrap gap-1">
                            {demoUsers.slice(0, 6).map((du) => (
                              <Button
                                key={du._id}
                                size="small"
                                disabled={memberCodes.includes(du.studentCode)}
                                onClick={() => handleAddMemberChip(du.studentCode)}
                                className="text-[11px]"
                              >
                                + {du.studentCode} ({du.fullName.split(' ').slice(-1)[0]})
                              </Button>
                            ))}
                          </div>
                        </div>
                      )}

                      <Alert
                        type="info"
                        showIcon
                        message={`Quy định phòng nhóm: Cần tối thiểu ${policySummary.groupRoomMinCheckinCount || 2} thành viên quét QR check-in trong vòng ±${policySummary.checkinGraceMinutes || 15} phút đầu ca.`}
                      />
                    </div>
                  )}

                  <Button
                    type="primary"
                    block
                    size="large"
                    loading={bookingSubmitting}
                    disabled={!isCapacityValid}
                    onClick={handleCreateBooking}
                  >
                    Xác nhận Đặt {activeSpace.code}
                  </Button>
                </div>
              </Card>
            )}

            {/* Active Booking Details if BOOKED or OCCUPIED */}
            {activeSpace.activeBooking && (
              <Card
                size="small"
                title={
                  <Space>
                    <ClockCircleOutlined className="text-amber-600" />
                    <span>Thông tin Lịch đang giữ chỗ</span>
                  </Space>
                }
              >
                <div className="space-y-2.5 text-sm">
                  {activeSpace.activeBooking.relocatedFromSpaceId && (
                    <Alert
                      type="info"
                      showIcon
                      message={`Được tự động dời từ ${activeSpace.activeBooking.relocatedFromSpaceId.code} do bảo trì`}
                    />
                  )}
                  <div>
                    <Text type="secondary">Trưởng nhóm: </Text>
                    <Text strong>
                      {activeSpace.activeBooking.hostUserId?.fullName} (
                      {activeSpace.activeBooking.hostUserId?.studentCode})
                    </Text>
                  </div>
                  {activeSpace.activeBooking.memberUserIds?.length > 0 && (
                    <div>
                      <Text type="secondary" className="block mb-1">
                        Thành viên ({activeSpace.activeBooking.participantIds?.length || 1} người):
                      </Text>
                      <Space wrap size={[4, 4]}>
                        {activeSpace.activeBooking.memberUserIds.map((m) => (
                          <Tag key={m._id} icon={<UserOutlined />}>
                            {m.studentCode} - {m.fullName}
                          </Tag>
                        ))}
                      </Space>
                    </div>
                  )}
                  <div>
                    <Text type="secondary">Mục đích: </Text>
                    <Text>{activeSpace.activeBooking.purpose}</Text>
                  </div>
                  <div>
                    <Text type="secondary" className="block mb-1">
                      Tiến độ Check-in QR:{' '}
                      <strong>
                        {activeSpace.activeBooking.checkedInCount}/
                        {activeSpace.activeBooking.requiredCheckinCount}
                      </strong>
                    </Text>
                    <Progress
                      percent={Math.min(
                        100,
                        Math.round(
                          (activeSpace.activeBooking.checkedInCount /
                            Math.max(1, activeSpace.activeBooking.requiredCheckinCount)) *
                            100
                        )
                      )}
                      status={
                        activeSpace.activeBooking.status === 'CHECKED_IN' ? 'success' : 'active'
                      }
                      size="small"
                    />
                  </div>
                  <div className="pt-1">
                    <Link to="/my-bookings">
                      <Button block>Quản lý trong Lịch của tôi</Button>
                    </Link>
                  </div>
                </div>
              </Card>
            )}

            {/* Librarian / Admin Maintenance Toggle + Auto-Relocate */}
            {isStaff && (
              <>
                <Divider />
                <Card
                  size="small"
                  title={
                    <Space>
                      <ToolOutlined className="text-slate-700" />
                      <span>Quản trị Bảo trì & Auto-Relocate (Thủ thư)</span>
                    </Space>
                  }
                  className="border-slate-300 bg-slate-50"
                >
                  <div className="space-y-3">
                    {activeSpace.status === 'ACTIVE' && (
                      <Input
                        value={maintReason}
                        onChange={(e) => setMaintReason(e.target.value)}
                        placeholder="Lý do bảo trì (VD: Hỏng máy chiếu, sửa ổ cắm...)"
                      />
                    )}
                    <Button
                      danger={activeSpace.status === 'ACTIVE'}
                      type={activeSpace.status === 'MAINTENANCE' ? 'primary' : 'default'}
                      block
                      loading={maintSubmitting}
                      onClick={handleToggleMaintenance}
                    >
                      {activeSpace.status === 'ACTIVE'
                        ? 'Bật Bảo trì & Tự động Dời phòng (Auto-Relocate)'
                        : 'Mở lại hoạt động (ACTIVE)'}
                    </Button>

                    {relocateResult && (
                      <Alert
                        type={relocateResult.cancelledCount > 0 ? 'warning' : 'success'}
                        showIcon
                        message={`Kết quả xử lý: ${relocateResult.relocatedCount} lịch đã dời phòng, ${relocateResult.cancelledCount} lịch hủy miễn phạt`}
                        description={
                          relocateResult.details?.length > 0 ? (
                            <ul className="list-disc pl-4 mt-1 mb-0 text-xs space-y-1">
                              {relocateResult.details.map((d) => (
                                <li key={d.bookingId}>
                                  Ngày {d.bookingDate}:{' '}
                                  {d.outcome === 'RELOCATED'
                                    ? `Đã dời sang ${d.newSpace?.code} (Tầng ${d.newSpace?.floor})`
                                    : 'Hết chỗ thay thế → Hủy miễn phạt (0 điểm trừ)'}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            'Không có lịch đặt trước nào bị ảnh hưởng.'
                          )
                        }
                      />
                    )}
                  </div>
                </Card>
              </>
            )}
          </div>
        )}
      </Drawer>

      {/* Create Space Modal (Librarian/Admin) */}
      <Modal
        open={createSpaceOpen}
        onCancel={() => setCreateSpaceOpen(false)}
        title="Thêm Không gian Học tập mới"
        footer={null}
        destroyOnClose
      >
        <Form
          form={createSpaceForm}
          layout="vertical"
          onFinish={handleCreateSpace}
          initialValues={{
            type: 'INDIVIDUAL_SEAT',
            floor: 1,
            minCapacity: 1,
            maxCapacity: 1,
            x: 60,
            y: 60,
            width: 70,
            height: 55,
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="code" label="Mã chỗ" rules={[{ required: true }]}>
              <Input placeholder="VD: F1-S09" />
            </Form.Item>
            <Form.Item name="type" label="Loại" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: 'INDIVIDUAL_SEAT', label: 'Ghế đơn' },
                  { value: 'GROUP_ROOM', label: 'Phòng họp nhóm' },
                ]}
              />
            </Form.Item>
          </div>
          <Form.Item name="name" label="Tên hiển thị" rules={[{ required: true }]}>
            <Input placeholder="VD: Ghế tự học F1-S09" />
          </Form.Item>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="floor" label="Tầng" rules={[{ required: true }]}>
              <InputNumber min={1} max={20} className="w-full" />
            </Form.Item>
            <Form.Item name="zone" label="Khu vực" rules={[{ required: true }]}>
              <Input placeholder="VD: Khu Yên tĩnh A" />
            </Form.Item>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="minCapacity" label="Sức chứa tối thiểu" rules={[{ required: true }]}>
              <InputNumber min={1} max={50} className="w-full" />
            </Form.Item>
            <Form.Item name="maxCapacity" label="Sức chứa tối đa" rules={[{ required: true }]}>
              <InputNumber min={1} max={50} className="w-full" />
            </Form.Item>
          </div>
          <Form.Item name="amenities" label="Tiện ích (cách nhau dấu phẩy)">
            <Input placeholder="Ổ cắm, Đèn bàn, Bảng trắng" />
          </Form.Item>
          <div className="grid grid-cols-4 gap-2">
            <Form.Item name="x" label="SVG X">
              <InputNumber min={0} className="w-full" />
            </Form.Item>
            <Form.Item name="y" label="SVG Y">
              <InputNumber min={0} className="w-full" />
            </Form.Item>
            <Form.Item name="width" label="Rộng">
              <InputNumber min={20} className="w-full" />
            </Form.Item>
            <Form.Item name="height" label="Cao">
              <InputNumber min={20} className="w-full" />
            </Form.Item>
          </div>
          <Button type="primary" htmlType="submit" block loading={createSpaceLoading}>
            Tạo không gian
          </Button>
        </Form>
      </Modal>
    </div>
  );
}
