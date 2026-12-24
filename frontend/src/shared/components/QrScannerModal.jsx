import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Empty,
  Input,
  List,
  Modal,
  Pagination,
  Space,
  Tabs,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  CameraOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import axiosClient from '../api/axiosClient';
import BookCoverArt from './BookCoverArt';

const { Text } = Typography;

const BOOK_PAGE_SIZE = 6;

export default function QrScannerModal({
  open,
  onClose,
  onScanSuccess,
  title = 'Quét mã QR Thư viện',
  mode = 'student',
  bookScope = 'checkout',
  excludeCodes = [],
}) {
  const isBookMode = mode === 'book';
  const uid = useId().replace(/:/g, '');
  const cameraContainerId = `qr-cam-${uid}`;
  const fileContainerId = `qr-file-${uid}`;

  const [activeTab, setActiveTab] = useState('camera');
  const [cameraError, setCameraError] = useState('');
  const [manualToken, setManualToken] = useState('');

  // Paginated & searchable book picker state (book mode only)
  const [bookSearchInput, setBookSearchInput] = useState('');
  const [bookSearchQuery, setBookSearchQuery] = useState('');
  const [bookPage, setBookPage] = useState(1);
  const [bookItems, setBookItems] = useState([]);
  const [bookTotal, setBookTotal] = useState(0);
  const [bookLoading, setBookLoading] = useState(false);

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

  useEffect(() => {
    if (open) {
      handledScanRef.current = false;
      setCameraError('');
      setManualToken('');
      setActiveTab('camera');
      setBookSearchInput('');
      setBookSearchQuery('');
      setBookPage(1);
    } else {
      stopCamera();
    }
  }, [open, isBookMode, stopCamera]);

  useEffect(() => {
    if (!open || !isBookMode) return undefined;
    const timer = setTimeout(() => {
      setBookSearchQuery((prev) => {
        const next = bookSearchInput.trim();
        if (prev !== next) setBookPage(1);
        return next;
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [bookSearchInput, open, isBookMode]);

  const loadBookPicker = useCallback(async () => {
    if (!open || !isBookMode) return;
    setBookLoading(true);
    try {
      const res = await axiosClient.get('/copies/picker', {
        params: {
          scope: bookScope,
          search: bookSearchQuery || undefined,
          page: bookPage,
          limit: BOOK_PAGE_SIZE,
        },
      });
      setBookItems(Array.isArray(res?.data?.items) ? res.data.items : []);
      setBookTotal(Number(res?.data?.pagination?.total) || 0);
    } catch (err) {
      message.error(err.message || 'Không tải được danh sách bản sao sách');
    } finally {
      setBookLoading(false);
    }
  }, [open, isBookMode, bookScope, bookSearchQuery, bookPage]);

  useEffect(() => {
    if (open && isBookMode) {
      loadBookPicker();
    }
  }, [open, isBookMode, loadBookPicker]);

  useEffect(() => {
    if (!open || activeTab !== 'camera') {
      stopCamera();
      return undefined;
    }

    let cancelled = false;
    setCameraError('');
    const timer = setTimeout(async () => {
      const el = document.getElementById(cameraContainerId);
      if (!el || cancelled) return;

      const scanner = new Html5Qrcode(cameraContainerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });
      html5QrRef.current = scanner;

      const dynamicQrBox = (viewfinderWidth, viewfinderHeight) => {
        const side = Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.82);
        const clamped = Math.max(200, Math.min(side, 380));
        return { width: clamped, height: clamped };
      };
      const onDecoded = (decodedText) => {
        if (!cancelled) {
          emitScanResult(decodedText);
        }
      };

      try {
        let cameraSource = { facingMode: 'environment' };
        try {
          const cameras = await Html5Qrcode.getCameras();
          if (Array.isArray(cameras) && cameras.length > 0) {
            const backCam = cameras.find((c) => /back|rear|environment/i.test(c.label || ''));
            cameraSource = (backCam || cameras[0]).id;
          }
        } catch {
          // Fallback to facingMode constraints below
        }

        const hdVideoConstraints =
          typeof cameraSource === 'string'
            ? { deviceId: { exact: cameraSource }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { ...cameraSource, width: { ideal: 1280 }, height: { ideal: 720 } };

        try {
          await scanner.start(
            cameraSource,
            { fps: 15, qrbox: dynamicQrBox, videoConstraints: hdVideoConstraints },
            onDecoded,
            () => { }
          );
        } catch {
          await scanner.start(
            { facingMode: 'user' },
            { fps: 15, qrbox: dynamicQrBox },
            onDecoded,
            () => { }
          );
        }

        if (cancelled) {
          await stopCamera();
        }
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            isBookMode
              ? 'Không thể mở camera trên thiết bị này (hãy cấp quyền Camera). Bạn có thể chuyển sang tab “Tải ảnh QR” hoặc “Chọn nhanh sách”.'
              : 'Không thể mở camera trên thiết bị này (hãy cấp quyền Camera). Bạn có thể chuyển sang tab “Tải ảnh QR / Dán mã”.'
          );
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      stopCamera();
    };
  }, [open, activeTab, cameraContainerId, emitScanResult, isBookMode, stopCamera]);

  const handleImageUpload = async (file) => {
    try {
      const fileScanner = new Html5Qrcode(fileContainerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
        verbose: false,
      });
      const decodedText = await fileScanner.scanFile(file, false);
      fileScanner.clear();
      message.success('Đã đọc mã QR từ ảnh tải lên');
      emitScanResult(decodedText);
    } catch (err) {
      message.error('Không tìm thấy mã QR hợp lệ trong ảnh vừa tải lên');
    }
    return false;
  };

  const excludedSet = new Set(excludeCodes.map((c) => String(c || '').toUpperCase()));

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
            {isBookMode
              ? 'Đưa tem QR bản sao sách vào khung hình để tự động nhận diện.'
              : 'Đưa thẻ QR động của bạn đọc vào khung hình để tự động nhận diện.'}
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
              {isBookMode
                ? 'Tải ảnh tem QR trên cuốn sách hoặc nhập mã bản sao bên dưới.'
                : 'Tải ảnh thẻ QR bạn đọc hoặc dán mã xác thực QR bên dưới.'}
            </p>
          </Upload.Dragger>

          <div className="flex gap-2">
            <Input
              placeholder={
                isBookMode
                  ? 'Hoặc nhập mã bản sao sách (VD: BC-2026-0001)'
                  : 'Hoặc dán trực tiếp mã xác thực QR bạn đọc'
              }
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
    ...(isBookMode
      ? [
        {
          key: 'picker',
          label: (
            <Space size={4}>
              <ThunderboltOutlined />
              <span>Chọn nhanh sách</span>
            </Space>
          ),
          children: (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Input
                  allowClear
                  prefix={<SearchOutlined className="text-slate-400" />}
                  placeholder={
                    bookScope === 'return'
                      ? 'Tìm tên sách, mã BC-..., hoặc tên/mã người mượn...'
                      : 'Tìm theo tên sách, mã bản sao (BC-...), tác giả, ISBN...'
                  }
                  className="flex-1 min-w-[240px]"
                  value={bookSearchInput}
                  onChange={(e) => setBookSearchInput(e.target.value)}
                />
                <Text type="secondary" className="text-xs shrink-0">
                  {bookScope === 'return' ? 'Đang được mượn:' : 'Sẵn sàng trong kho:'}{' '}
                  <strong>{bookTotal}</strong> cuốn
                </Text>
              </div>

              <List
                size="small"
                loading={bookLoading}
                dataSource={bookItems}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={
                        bookScope === 'return'
                          ? 'Không tìm thấy cuốn sách đang mượn nào phù hợp'
                          : 'Không tìm thấy bản sao sách sẵn sàng nào phù hợp'
                      }
                    />
                  ),
                }}
                renderItem={(item) => {
                  const alreadyInBasket =
                    bookScope === 'checkout' &&
                    excludedSet.has(String(item.copyCode || '').toUpperCase());

                  return (
                    <List.Item
                      actions={[
                        <Button
                          key="pick-book"
                          type="primary"
                          size="small"
                          disabled={alreadyInBasket}
                          onClick={() => emitScanResult(item.copyCode, item)}
                        >
                          {alreadyInBasket ? 'Đã trong giỏ' : 'Chọn cuốn này'}
                        </Button>,
                      ]}
                    >
                      <List.Item.Meta
                        avatar={
                          <BookCoverArt
                            variant="mini"
                            title={item.title}
                            authors={item.authors}
                            category={item.category}
                            coverUrl={item.coverUrl}
                          />
                        }
                        title={
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Tag color="geekblue" className="font-mono m-0! text-[11px]">
                              {item.copyCode}
                            </Tag>
                            <Text strong className="text-xs">
                              {item.title}
                            </Text>
                          </div>
                        }
                        description={
                          bookScope === 'return' ? (
                            <Space size={6} wrap className="text-xs">
                              <span>
                                Người mượn: <strong>{item.borrowerName}</strong>
                                {item.borrowerCode ? ` (${item.borrowerCode})` : ''}
                              </span>
                              {item.dueDate && (
                                <span className="text-slate-500">
                                  • Hạn: {dayjs(item.dueDate).format('DD/MM/YYYY')}
                                </span>
                              )}
                              {item.isOverdue && (
                                <Tag color="orange" className="m-0! text-[10px]">
                                  Quá hạn
                                </Tag>
                              )}
                            </Space>
                          ) : (
                            <Text type="secondary" className="text-xs">
                              {item.shelfLocationLabel || item.category || 'Kho lưu thông'}
                            </Text>
                          )
                        }
                      />
                    </List.Item>
                  );
                }}
              />

              <div className="flex justify-end pt-1">
                <Pagination
                  size="small"
                  current={bookPage}
                  pageSize={BOOK_PAGE_SIZE}
                  total={bookTotal}
                  onChange={(nextPage) => setBookPage(nextPage)}
                  showSizeChanger={false}
                  hideOnSinglePage
                />
              </div>
            </div>
          ),
        },
      ]
      : []),
  ];

  return (
    <Modal
      open={open}
      onCancel={() => {
        stopCamera().finally(() => onClose?.());
      }}
      title={title}
      footer={null}
      width={660}
      destroyOnClose
    >
      <Tabs activeKey={activeTab} onChange={setActiveTab} items={tabItems} />
    </Modal>
  );
}
