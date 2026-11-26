import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, List, Modal, Space, Tabs, Tag, Typography, Upload, message } from 'antd';
import {
  CameraOutlined,
  ThunderboltOutlined,
  UploadOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Html5Qrcode } from 'html5-qrcode';
import axiosClient from '../api/axiosClient';

const { Text } = Typography;

const ROLE_COLORS = {
  ADMIN: 'purple',
  LIBRARIAN: 'cyan',
  LECTURER: 'blue',
  STUDENT: 'green',
};

export default function QrScannerModal({
  open,
  onClose,
  onScanSuccess,
  title = 'Quét mã QR Thư viện',
  extraDemoItems = [],
}) {
  const uid = useId().replace(/:/g, '');
  const cameraContainerId = `qr-cam-${uid}`;
  const fileContainerId = `qr-file-${uid}`;

  const [activeTab, setActiveTab] = useState('demo');
  const [cameraError, setCameraError] = useState('');
  const [manualToken, setManualToken] = useState('');
  const [demoUsers, setDemoUsers] = useState([]);
  const [demoLoading, setDemoLoading] = useState(false);

  const html5QrRef = useRef(null);
  const handledScanRef = useRef(false);

  const stopCamera = useCallback(async () => {
    const instance = html5QrRef.current;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        instance.clear();
      } catch (err) {
        // Ignore stop error if camera wasn't active
      }
      html5QrRef.current = null;
    }
  }, []);

  const emitScanResult = useCallback(
    (decodedText, meta = null) => {
      if (!decodedText || handledScanRef.current) return;
      handledScanRef.current = true;
      stopCamera().finally(() => {
        onScanSuccess?.(decodedText.trim(), meta);
        onClose?.();
      });
    },
    [onClose, onScanSuccess, stopCamera]
  );

  const loadDemoPicker = useCallback(async () => {
    setDemoLoading(true);
    try {
      const res = await axiosClient.get('/auth/demo-picker');
      setDemoUsers(Array.isArray(res?.data) ? res.data : []);
    } catch (err) {
      message.error(err.message || 'Không tải được danh sách tài khoản demo');
    } finally {
      setDemoLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      handledScanRef.current = false;
      setCameraError('');
      setManualToken('');
      loadDemoPicker();
    } else {
      stopCamera();
    }
  }, [open, loadDemoPicker, stopCamera]);

  useEffect(() => {
    if (!open || activeTab !== 'camera') {
      stopCamera();
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const el = document.getElementById(cameraContainerId);
      if (!el || cancelled) return;

      try {
        const scanner = new Html5Qrcode(cameraContainerId);
        html5QrRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            if (!cancelled) {
              emitScanResult(decodedText);
            }
          },
          () => {}
        );
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            'Không thể mở camera trên thiết bị này. Vui lòng chuyển sang tab "Tải ảnh QR" hoặc "Nạp nhanh Demo".'
          );
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      stopCamera();
    };
  }, [open, activeTab, cameraContainerId, emitScanResult, stopCamera]);

  const handleImageUpload = async (file) => {
    try {
      const fileScanner = new Html5Qrcode(fileContainerId);
      const decodedText = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      message.success('Đã đọc mã QR từ ảnh tải lên');
      emitScanResult(decodedText);
    } catch (err) {
      message.error('Không tìm thấy mã QR hợp lệ trong ảnh vừa tải lên');
    }
    return false;
  };

  const tabItems = [
    {
      key: 'camera',
      label: (
        <Space size={4}>
          <CameraOutlined />
          <span>Camera trực tiếp</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {cameraError && <Alert type="warning" showIcon message={cameraError} />}
          <div
            id={cameraContainerId}
            className="w-full min-h-[260px] rounded-lg bg-slate-950/5 border border-slate-200 overflow-hidden flex items-center justify-center"
          />
          <Text type="secondary" className="text-xs block text-center">
            Đưa mã QR sinh viên hoặc tem QR sách vào khung hình để tự động nhận diện.
          </Text>
        </div>
      ),
    },
    {
      key: 'upload',
      label: (
        <Space size={4}>
          <UploadOutlined />
          <span>Tải ảnh QR / Dán mã</span>
        </Space>
      ),
      children: (
        <div className="space-y-4">
          <div id={fileContainerId} className="hidden" />
          <Upload.Dragger
            accept="image/*"
            maxCount={1}
            showUploadList={false}
            beforeUpload={handleImageUpload}
          >
            <p className="ant-upload-drag-icon">
              <UploadOutlined className="text-indigo-600" />
            </p>
            <p className="ant-upload-text">Nhấn hoặc kéo thả ảnh QR (.png, .jpg) vào đây</p>
            <p className="ant-upload-hint">
              Hỗ trợ kiểm thử ảnh chụp màn hình QR động quá 60 giây để kiểm chứng từ chối QR_EXPIRED.
            </p>
          </Upload.Dragger>

          <div className="flex gap-2">
            <Input
              placeholder="Hoặc dán trực tiếp chuỗi QR token / mã bản sao (VD: BC-2026-0001)"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              onPressEnter={() => manualToken.trim() && emitScanResult(manualToken)}
            />
            <Button
              type="primary"
              disabled={!manualToken.trim()}
              onClick={() => emitScanResult(manualToken)}
            >
              Xác nhận
            </Button>
          </div>
        </div>
      ),
    },
    {
      key: 'demo',
      label: (
        <Space size={4}>
          <ThunderboltOutlined />
          <span>Nạp nhanh Demo</span>
        </Space>
      ),
      children: (
        <div className="space-y-3">
          {extraDemoItems.length > 0 && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
              <Text strong className="text-xs text-amber-800 block mb-2">
                Mã mẫu nhanh:
              </Text>
              <Space wrap>
                {extraDemoItems.map((item) => (
                  <Button
                    key={item.value}
                    size="small"
                    onClick={() => emitScanResult(item.value, item)}
                  >
                    {item.label}
                  </Button>
                ))}
              </Space>
            </div>
          )}

          <List
            size="small"
            loading={demoLoading}
            dataSource={demoUsers}
            className="max-h-[320px] overflow-y-auto"
            renderItem={(item) => (
              <List.Item
                actions={[
                  <Button
                    key="pick"
                    type="primary"
                    size="small"
                    onClick={() => emitScanResult(item.qrToken, item)}
                  >
                    Quét QR này
                  </Button>,
                ]}
              >
                <List.Item.Meta
                  avatar={<UserOutlined className="text-indigo-600 mt-1" />}
                  title={
                    <Space size={6}>
                      <Text strong>{item.fullName}</Text>
                      <Tag color={ROLE_COLORS[item.role] || 'default'}>{item.role}</Tag>
                      <Tag>{item.studentCode}</Tag>
                    </Space>
                  }
                  description={
                    <Text type="secondary" className="text-xs">
                      Uy tín: {item.reputationScore ?? 100}/100 • Nợ phạt:{' '}
                      {(item.unpaidFineTotal || 0).toLocaleString('vi-VN')}đ
                    </Text>
                  }
                />
              </List.Item>
            )}
          />
        </div>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={() => {
        stopCamera().finally(() => onClose?.());
      }}
      title={title}
      footer={null}
      width={620}
      destroyOnClose
    >
      <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />
    </Modal>
  );
}
