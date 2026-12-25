import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Form,
  Image,
  Input,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message,
} from 'antd';
import {
  BugOutlined,
  CustomerServiceOutlined,
  PlusOutlined,
  SendOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import axiosClient from '../../shared/api/axiosClient';
import { createSupportTicket, getMySupportTickets } from '../../shared/api/engagementApi';

const { Title, Text } = Typography;
const { TextArea } = Input;

const TYPE_META = {
  ERROR: { label: 'Báo lỗi tài liệu', color: 'volcano', icon: <BugOutlined /> },
  SUPPORT: { label: 'Yêu cầu hỗ trợ', color: 'blue', icon: <CustomerServiceOutlined /> },
};

const STATUS_META = {
  NEW: { label: 'Mới', color: 'gold' },
  IN_PROGRESS: { label: 'Đang xử lý', color: 'blue' },
  RESOLVED: { label: 'Đã xử lý', color: 'green' },
};

export default function ReaderSupportPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [related, setRelated] = useState(null);
  const [fileList, setFileList] = useState([]);

  useEffect(() => {
    const type = searchParams.get('type') === 'ERROR' ? 'ERROR' : 'SUPPORT';
    const itemType = searchParams.get('itemType');
    const targetId = searchParams.get('targetId');
    const title = searchParams.get('title') || '';

    if (itemType && targetId) {
      setRelated({ itemType, targetId, label: title });
    } else {
      setRelated(null);
    }

    form.setFieldsValue({
      type,
      title: type === 'ERROR' && title ? `Báo lỗi tài liệu: ${title}`.slice(0, 200) : '',
      description: '',
    });
  }, [searchParams, form]);

  const ticketsQuery = useQuery({
    queryKey: ['my-support-tickets'],
    queryFn: getMySupportTickets,
  });

  const bookOptionsQuery = useQuery({
    queryKey: ['support-book-options'],
    queryFn: async () => {
      const res = await axiosClient.get('/books', { params: { limit: 100, sort: 'title' } });
      return (res?.data?.items || []).map((b) => ({
        value: `BOOK:${b._id}`,
        label: `[Sách in] ${b.title}`,
        itemType: 'BOOK',
        targetId: b._id,
        title: b.title,
      }));
    },
  });

  const docOptionsQuery = useQuery({
    queryKey: ['support-doc-options'],
    queryFn: async () => {
      const res = await axiosClient.get('/digital-docs', { params: { limit: 100 } });
      return (res?.data?.items || []).map((d) => ({
        value: `DOCUMENT:${d._id}`,
        label: `[Tài liệu số] ${d.title}`,
        itemType: 'DOCUMENT',
        targetId: d._id,
        title: d.title,
      }));
    },
  });

  const selectOptions = useMemo(() => {
    const base = [...(bookOptionsQuery.data || []), ...(docOptionsQuery.data || [])];
    if (related?.itemType && related?.targetId) {
      const value = `${related.itemType}:${related.targetId}`;
      if (!base.some((opt) => opt.value === value)) {
        base.unshift({
          value,
          label: `[${related.itemType === 'BOOK' ? 'Sách in' : 'Tài liệu số'}] ${
            related.label || 'Tài liệu đã chọn'
          }`,
          itemType: related.itemType,
          targetId: related.targetId,
          title: related.label || 'Tài liệu đã chọn',
        });
      }
    }
    return base;
  }, [bookOptionsQuery.data, docOptionsQuery.data, related]);

  const handleBeforeUpload = (file) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      message.error('Ảnh minh họa chỉ hỗ trợ JPG, PNG hoặc WebP');
      return Upload.LIST_IGNORE;
    }
    if (file.size > 2 * 1024 * 1024) {
      message.error('Ảnh minh họa tối đa 2MB');
      return Upload.LIST_IGNORE;
    }
    if (fileList[0]?.url) URL.revokeObjectURL(fileList[0].url);
    setFileList([
      {
        uid: file.uid || `${Date.now()}`,
        name: file.name,
        status: 'done',
        url: URL.createObjectURL(file),
        originFileObj: file,
      },
    ]);
    return false;
  };

  const clearAttachment = () => {
    if (fileList[0]?.url) URL.revokeObjectURL(fileList[0].url);
    setFileList([]);
  };

  const handleSubmit = async (values) => {
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('type', values.type);
      formData.append('title', values.title.trim());
      formData.append('description', values.description.trim());
      if (related?.itemType && related?.targetId) {
        formData.append('itemType', related.itemType);
        formData.append('targetId', related.targetId);
        formData.append('relatedLabel', related.label || '');
      }
      const rawFile = fileList[0]?.originFileObj || fileList[0];
      if (rawFile) {
        formData.append('attachment', rawFile, rawFile.name || 'anh-minh-hoa');
      }

      await createSupportTicket(formData);
      message.success('Đã gửi yêu cầu. Thủ thư sẽ xem xét và cập nhật trạng thái xử lý.');
      form.setFieldsValue({ title: '', description: '' });
      setRelated(null);
      clearAttachment();
      await queryClient.invalidateQueries({ queryKey: ['my-support-tickets'] });
    } catch (err) {
      message.error(err.message || 'Không thể gửi yêu cầu hỗ trợ');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: 'Mã',
      dataIndex: 'ticketCode',
      key: 'ticketCode',
      width: 150,
      render: (val) => <span className="text-xs font-mono">{val}</span>,
    },
    {
      title: 'Loại',
      dataIndex: 'type',
      key: 'type',
      width: 160,
      render: (val) => {
        const meta = TYPE_META[val] || TYPE_META.SUPPORT;
        return (
          <Tag color={meta.color} icon={meta.icon} className="m-0!">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Nội dung',
      key: 'content',
      render: (_, record) => (
        <div>
          <Text strong className="block text-sm">
            {record.title}
          </Text>
          <Text className="block text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
            {record.description}
          </Text>
          {record.relatedLabel && (
            <Text type="secondary" className="block text-[11px] mt-1">
              Tài liệu liên quan: {record.relatedLabel}
            </Text>
          )}
          {record.attachment?.dataUrl && (
            <div className="mt-1.5">
              <Image
                src={record.attachment.dataUrl}
                alt={record.attachment.fileName || 'Ảnh minh họa'}
                width={72}
                height={72}
                className="rounded-md object-cover border border-slate-200"
              />
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Trạng thái',
      dataIndex: 'status',
      key: 'status',
      width: 130,
      render: (val) => {
        const meta = STATUS_META[val] || STATUS_META.NEW;
        return (
          <Tag color={meta.color} className="m-0!">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: 'Phản hồi từ thư viện',
      dataIndex: 'resolutionNote',
      key: 'resolutionNote',
      width: 230,
      render: (val, record) => (
        <div className="text-xs">
          {val ? (
            <span className="whitespace-pre-wrap">{val}</span>
          ) : (
            <Text type="secondary">Chưa có phản hồi</Text>
          )}
          {record.handler?.fullName && (
            <div className="text-[11px] text-slate-500 mt-1">
              Xử lý bởi: {record.handler.fullName}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Ngày gửi',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 140,
      render: (val) => (
        <span className="text-xs font-mono">
          {val ? dayjs(val).format('DD/MM/YYYY HH:mm') : ''}
        </span>
      ),
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div>
        <Title level={3} className="m-0!">
          <CustomerServiceOutlined className="mr-2 text-indigo-600 dark:text-indigo-400" />
          Phản hồi & Hỗ trợ bạn đọc
        </Title>
        <Text type="secondary" className="text-xs">
          Gửi báo lỗi tài liệu hoặc yêu cầu hỗ trợ và theo dõi trạng thái xử lý từ Thủ thư.
        </Text>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <Card
          className="lg:col-span-2 shadow-xs border-slate-200 dark:border-slate-700 rounded-xl h-fit"
          title="Gửi yêu cầu mới"
        >
          <Form
            form={form}
            layout="vertical"
            initialValues={{ type: 'SUPPORT' }}
            onFinish={handleSubmit}
            requiredMark={false}
          >
            <Form.Item
              name="type"
              label="Loại yêu cầu"
              rules={[{ required: true, message: 'Vui lòng chọn loại yêu cầu' }]}
            >
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                options={[
                  { value: 'SUPPORT', label: 'Yêu cầu hỗ trợ' },
                  { value: 'ERROR', label: 'Báo lỗi tài liệu' },
                ]}
              />
            </Form.Item>

            <Form.Item label="Tài liệu liên quan (không bắt buộc)">
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                placeholder="Tìm và chọn sách hoặc tài liệu số (nếu có)"
                value={related ? `${related.itemType}:${related.targetId}` : undefined}
                loading={bookOptionsQuery.isLoading || docOptionsQuery.isLoading}
                options={selectOptions}
                onChange={(val) => {
                  if (!val) {
                    setRelated(null);
                    return;
                  }
                  const opt = selectOptions.find((o) => o.value === val);
                  if (opt) {
                    setRelated({
                      itemType: opt.itemType,
                      targetId: opt.targetId,
                      label: opt.title,
                    });
                  }
                }}
              />
            </Form.Item>

            <Form.Item
              name="title"
              label="Tiêu đề"
              rules={[
                { required: true, message: 'Vui lòng nhập tiêu đề' },
                { min: 3, message: 'Tiêu đề phải có ít nhất 3 ký tự' },
                { max: 200, message: 'Tiêu đề tối đa 200 ký tự' },
              ]}
            >
              <Input placeholder="Ví dụ: Trang 12 bị thiếu nội dung" maxLength={200} />
            </Form.Item>

            <Form.Item
              name="description"
              label="Mô tả chi tiết"
              rules={[
                { required: true, message: 'Vui lòng mô tả chi tiết' },
                { min: 5, message: 'Mô tả phải có ít nhất 5 ký tự' },
                { max: 3000, message: 'Mô tả tối đa 3000 ký tự' },
              ]}
            >
              <TextArea
                rows={5}
                maxLength={3000}
                showCount
                placeholder="Mô tả rõ vấn đề bạn gặp phải, vị trí trang/tài liệu (nếu có)..."
              />
            </Form.Item>

            <Form.Item label="Ảnh minh họa (không bắt buộc)">
              <Upload
                listType="picture-card"
                maxCount={1}
                accept="image/png,image/jpeg,image/webp"
                fileList={fileList}
                beforeUpload={handleBeforeUpload}
                onRemove={() => {
                  clearAttachment();
                  return false;
                }}
              >
                {fileList.length >= 1 ? null : (
                  <div className="text-xs">
                    <PlusOutlined />
                    <div className="mt-1">Thêm ảnh</div>
                  </div>
                )}
              </Upload>
              <Text type="secondary" className="block text-[11px]">
                Tối đa 1 ảnh JPG/PNG/WebP, dung lượng ≤ 2MB.
              </Text>
            </Form.Item>

            <Button
              type="primary"
              htmlType="submit"
              icon={<SendOutlined />}
              loading={submitting}
              block
            >
              Gửi yêu cầu
            </Button>
          </Form>
        </Card>

        <Card
          className="lg:col-span-3 shadow-xs border-slate-200 dark:border-slate-700 rounded-xl"
          title={`Yêu cầu của tôi (${ticketsQuery.data?.length || 0})`}
        >
          <Table
            rowKey="_id"
            size="small"
            loading={ticketsQuery.isLoading}
            columns={columns}
            dataSource={ticketsQuery.data || []}
            locale={{ emptyText: 'Bạn chưa gửi yêu cầu hỗ trợ nào' }}
            pagination={{ pageSize: 6, hideOnSinglePage: true }}
            scroll={{ x: 900 }}
          />
        </Card>
      </div>
    </div>
  );
}
