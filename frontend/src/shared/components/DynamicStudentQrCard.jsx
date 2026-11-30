import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Progress, Space, Switch, Tag, Typography, message } from 'antd';
import { CopyOutlined, DownloadOutlined, QrcodeOutlined, ReloadOutlined } from '@ant-design/icons';
import { QRCodeCanvas } from 'qrcode.react';
import axiosClient from '../api/axiosClient';

const { Text, Title } = Typography;

export default function DynamicStudentQrCard({ compact = false }) {
  const [qrData, setQrData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const canvasWrapperRef = useRef(null);

  const fetchQrToken = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axiosClient.get('/auth/qr-token');
      const data = res?.data;
      setQrData(data);
      const ttl = Number(data?.ttlSeconds) || 60;
      setSecondsLeft(ttl);
    } catch (err) {
      message.error(err.message || 'Không thể lấy mã QR động');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchQrToken();
  }, [fetchQrToken]);

  useEffect(() => {
    if (!qrData) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          if (autoRefresh) {
            fetchQrToken();
            return Number(qrData?.ttlSeconds) || 60;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [qrData, autoRefresh, fetchQrToken]);

  const handleCopyToken = async () => {
    if (!qrData?.token) return;
    try {
      await navigator.clipboard.writeText(qrData.token);
      message.success('Đã sao chép token QR động');
    } catch (err) {
      message.warning('Không thể sao chép tự động, vui lòng thử lại');
    }
  };

  const handleDownloadPng = () => {
    const canvas = canvasWrapperRef.current?.querySelector('canvas');
    if (!canvas) {
      message.error('Không tìm thấy ảnh QR để tải xuống');
      return;
    }
    const pngUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = pngUrl;
    link.download = `smartlib-qr-${qrData?.studentCode || 'student'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    message.success('Đã tải ảnh QR PNG (hết hạn sau 60s để test bảo mật)');
  };

  const ttl = Number(qrData?.ttlSeconds) || 60;
  const percent = Math.max(0, Math.min(100, Math.round((secondsLeft / ttl) * 100)));
  const isExpired = secondsLeft <= 0;

  return (
    <Card
      className="shadow-sm border-slate-200 rounded-xl"
      title={
        <Space>
          <QrcodeOutlined className="text-indigo-600" />
          <span>Thẻ Thư viện QR Động (60s)</span>
        </Space>
      }
      extra={
        <Space size="small">
          <Text type="secondary" className="text-xs">
            Tự làm mới
          </Text>
          <Switch size="small" checked={autoRefresh} onChange={setAutoRefresh} />
        </Space>
      }
    >
      <div className="flex flex-col items-center text-center gap-3">
        <div
          ref={canvasWrapperRef}
          className={`p-3 bg-white rounded-xl border-2 transition-all ${
            isExpired ? 'border-red-300 opacity-60' : 'border-indigo-100'
          }`}
        >
          {qrData?.token ? (
            <QRCodeCanvas
              value={qrData.token}
              size={compact ? 168 : 208}
              level="M"
              includeMargin
            />
          ) : (
            <div className="w-[180px] h-[180px] flex items-center justify-center text-slate-400">
              Đang tạo mã QR...
            </div>
          )}
        </div>

        <div className="w-full max-w-xs">
          <div className="flex items-center justify-between mb-1">
            <Text strong className="text-sm">
              {qrData?.fullName} ({qrData?.studentCode})
            </Text>
            <Tag color={isExpired ? 'red' : secondsLeft <= 15 ? 'orange' : 'green'}>
              {isExpired ? 'Hết hạn' : `Còn ${secondsLeft}s`}
            </Tag>
          </div>
          <Progress
            percent={percent}
            showInfo={false}
            status={isExpired ? 'exception' : secondsLeft <= 15 ? 'active' : 'normal'}
            strokeColor={isExpired ? '#ef4444' : secondsLeft <= 15 ? '#f59e0b' : '#4f46e5'}
          />
          {!compact && (
            <Text type="secondary" className="text-xs block mt-1.5">
              Mã tự đổi sau {ttl} giây để bảo mật.
            </Text>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={fetchQrToken}
          >
            Làm mới
          </Button>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={handleCopyToken}
            disabled={!qrData?.token}
          >
            Copy Token
          </Button>
          <Button
            size="small"
            icon={<DownloadOutlined />}
            onClick={handleDownloadPng}
            disabled={!qrData?.token}
          >
            Tải PNG
          </Button>
        </div>
      </div>
    </Card>
  );
}
