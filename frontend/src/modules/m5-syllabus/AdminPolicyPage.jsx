import React, { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Checkbox,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  message,
  Row,
  Space,
  Spin,
  Typography,
} from 'antd';
import {
  CalendarOutlined,
  CompassOutlined,
  DeleteOutlined,
  PlusOutlined,
  ReadOutlined,
  SaveOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import axiosClient from '../../shared/api/axiosClient';

const { Title, Text } = Typography;

const WEEKDAY_OPTIONS = [
  { label: 'Chủ nhật (0)', value: 0 },
  { label: 'Thứ 2 (1)', value: 1 },
  { label: 'Thứ 3 (2)', value: 2 },
  { label: 'Thứ 4 (3)', value: 3 },
  { label: 'Thứ 5 (4)', value: 4 },
  { label: 'Thứ 6 (5)', value: 5 },
  { label: 'Thứ 7 (6)', value: 6 },
];

export default function AdminPolicyPage() {
  const [form] = Form.useForm();
  const queryClient = useQueryClient();

  const policyQuery = useQuery({
    queryKey: ['admin-policies'],
    queryFn: async () => {
      const res = await axiosClient.get('/admin/policies');
      return res?.data;
    },
  });

  useEffect(() => {
    if (policyQuery.data) {
      form.setFieldsValue(policyQuery.data);
    }
  }, [policyQuery.data, form]);

  const updateMutation = useMutation({
    mutationFn: async (values) => {
      const res = await axiosClient.put('/admin/policies', values);
      return res?.data;
    },
    onSuccess: (updated) => {
      form.setFieldsValue(updated);
      queryClient.setQueryData(['admin-policies'], updated);
      message.success('Đã cập nhật Chính sách Hệ thống áp dụng toàn bộ ngay lập tức!');
    },
    onError: (err) => {
      message.error(err.message || 'Cập nhật chính sách thất bại');
    },
  });

  if (policyQuery.isLoading) {
    return (
      <div className="py-16 text-center">
        <Spin size="large" tip="Đang tải chính sách hệ thống..." />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Title level={3} className="m-0!">
            <SettingOutlined className="mr-2 text-indigo-600" />
            Cấu hình Chính sách Hệ thống (SystemPolicy)
          </Title>
          <Text type="secondary">
            Thay đổi động hạn mức mượn, tiền phạt trễ hạn, giờ mở cửa, ngày nghỉ lễ và quy tắc đặt chỗ tự học
          </Text>
        </div>
        <Button
          type="primary"
          size="large"
          icon={<SaveOutlined />}
          loading={updateMutation.isPending}
          onClick={() => form.submit()}
        >
          Lưu Thay đổi Chính sách
        </Button>
      </div>

      <Form
        form={form}
        layout="vertical"
        onFinish={(values) => updateMutation.mutate(values)}
      >
        <div className="space-y-6">
          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <ReadOutlined className="text-indigo-600" />
                <span>1. Quy tắc Mượn, Trả, Gia hạn & Phí phạt (M1)</span>
              </Space>
            }
          >
            <Row gutter={16}>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số sách tối đa (Sinh viên)" name="maxBorrowBooksStudent" rules={[{ required: true }]}>
                  <InputNumber min={1} max={50} className="w-full!" addonAfter="cuốn" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số sách tối đa (Giảng viên)" name="maxBorrowBooksLecturer" rules={[{ required: true }]}>
                  <InputNumber min={1} max={100} className="w-full!" addonAfter="cuốn" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số ngày mượn (Sinh viên)" name="loanDurationDaysStudent" rules={[{ required: true }]}>
                  <InputNumber min={1} max={180} className="w-full!" addonAfter="ngày" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số ngày mượn (Giảng viên)" name="loanDurationDaysLecturer" rules={[{ required: true }]}>
                  <InputNumber min={1} max={365} className="w-full!" addonAfter="ngày" />
                </Form.Item>
              </Col>

              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số lần gia hạn tối đa" name="maxRenewals" rules={[{ required: true }]}>
                  <InputNumber min={0} max={10} className="w-full!" addonAfter="lần" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Thời hạn giữ đặt online" name="reservationHoldHours" rules={[{ required: true }]}>
                  <InputNumber min={1} max={72} className="w-full!" addonAfter="giờ" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Phí phạt trễ hạn / ngày" name="finePerDay" rules={[{ required: true }]}>
                  <InputNumber min={0} step={1000} className="w-full!" addonAfter="VNĐ" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Trần nợ tối đa cho phép mượn" name="maxUnpaidFineAllowed" rules={[{ required: true }]}>
                  <InputNumber min={0} step={5000} className="w-full!" addonAfter="VNĐ" />
                </Form.Item>
              </Col>

              <Col xs={24} sm={12} md={8}>
                <Form.Item label="Trần phạt trễ (% giá bìa)" name="fineCapPercent" rules={[{ required: true }]}>
                  <InputNumber min={10} max={300} className="w-full!" addonAfter="%" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={8}>
                <Form.Item label="Phạt làm hư hỏng (% giá bìa)" name="damagedFinePercent" rules={[{ required: true }]}>
                  <InputNumber min={10} max={100} className="w-full!" addonAfter="%" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={8}>
                <Form.Item label="Phạt làm mất sách (% giá bìa)" name="lostFinePercent" rules={[{ required: true }]}>
                  <InputNumber min={50} max={200} className="w-full!" addonAfter="%" />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <CalendarOutlined className="text-indigo-600" />
                <span>2. Giờ Mở cửa & Danh sách Ngày Nghỉ lễ (Holidays)</span>
              </Space>
            }
          >
            <Row gutter={16}>
              <Col xs={24} sm={8}>
                <Form.Item
                  label="Giờ mở cửa (HH:mm)"
                  name="openingTime"
                  rules={[{ required: true, pattern: /^\d{2}:\d{2}$/, message: 'Định dạng HH:mm' }]}
                >
                  <Input placeholder="07:30" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={8}>
                <Form.Item
                  label="Giờ đóng cửa (HH:mm)"
                  name="closingTime"
                  rules={[{ required: true, pattern: /^\d{2}:\d{2}$/, message: 'Định dạng HH:mm' }]}
                >
                  <Input placeholder="20:30" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={24}>
                <Form.Item label="Các ngày nghỉ cố định trong tuần" name="closedWeekdays">
                  <Checkbox.Group options={WEEKDAY_OPTIONS} />
                </Form.Item>
              </Col>
            </Row>

            <Divider orientation="left" className="text-sm!">
              Danh sách Ngày nghỉ lễ (tự động đẩy ngày hẹn trả & không tính phí trễ hạn)
            </Divider>

            <Form.List name="holidays">
              {(fields, { add, remove }) => (
                <div className="space-y-2.5">
                  {fields.map(({ key, name, ...restField }) => (
                    <Row key={key} gutter={12} align="middle">
                      <Col xs={24} sm={8}>
                        <Form.Item
                          {...restField}
                          name={[name, 'date']}
                          className="mb-1!"
                          rules={[
                            { required: true, message: 'Nhập ngày YYYY-MM-DD' },
                            { pattern: /^\d{4}-\d{2}-\d{2}$/, message: 'Định dạng YYYY-MM-DD' },
                          ]}
                        >
                          <Input placeholder="YYYY-MM-DD (VD: 2026-04-30)" />
                        </Form.Item>
                      </Col>
                      <Col xs={20} sm={13}>
                        <Form.Item
                          {...restField}
                          name={[name, 'name']}
                          className="mb-1!"
                          rules={[{ required: true, message: 'Nhập tên ngày lễ' }]}
                        >
                          <Input placeholder="Tên ngày lễ (VD: Ngày Giải phóng miền Nam)" />
                        </Form.Item>
                      </Col>
                      <Col xs={4} sm={3}>
                        <Button
                          danger
                          icon={<DeleteOutlined />}
                          onClick={() => remove(name)}
                        >
                          Xóa
                        </Button>
                      </Col>
                    </Row>
                  ))}
                  <Button
                    type="dashed"
                    icon={<PlusOutlined />}
                    onClick={() => add({ date: '', name: '' })}
                  >
                    Thêm ngày nghỉ lễ
                  </Button>
                </div>
              )}
            </Form.List>
          </Card>

          <Card
            className="shadow-sm border-slate-200 rounded-xl"
            title={
              <Space>
                <CompassOutlined className="text-indigo-600" />
                <span>3. Quy tắc Đặt chỗ Tự học & Điểm Uy tín (M2)</span>
              </Space>
            }
          >
            <Row gutter={16}>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Đặt trước tối đa" name="maxAdvanceBookingDays" rules={[{ required: true }]}>
                  <InputNumber min={1} max={60} className="w-full!" addonAfter="ngày" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Ghế đơn tối đa / ngày" name="maxSeatBookingsPerDay" rules={[{ required: true }]}>
                  <InputNumber min={1} max={10} className="w-full!" addonAfter="ca" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Phòng nhóm tối đa / ngày" name="maxGroupBookingsPerDay" rules={[{ required: true }]}>
                  <InputNumber min={1} max={10} className="w-full!" addonAfter="ca" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Phòng nhóm tối đa / tuần" name="maxGroupBookingsPerWeek" rules={[{ required: true }]}>
                  <InputNumber min={1} max={30} className="w-full!" addonAfter="ca" />
                </Form.Item>
              </Col>

              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Ân hạn check-in" name="checkinGraceMinutes" rules={[{ required: true }]}>
                  <InputNumber min={1} max={60} className="w-full!" addonAfter="phút" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Check-in nhóm tối thiểu" name="groupRoomMinCheckinCount" rules={[{ required: true }]}>
                  <InputNumber min={1} max={10} className="w-full!" addonAfter="người" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Trừ điểm No-Show" name="noShowPenaltyPoints" rules={[{ required: true }]}>
                  <InputNumber min={0} max={100} className="w-full!" addonAfter="điểm" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Thưởng trả chỗ sớm" name="earlyCheckoutBonusPoints" rules={[{ required: true }]}>
                  <InputNumber min={0} max={50} className="w-full!" addonAfter="điểm" />
                </Form.Item>
              </Col>

              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Uy tín tối thiểu để đặt chỗ" name="minReputationToBook" rules={[{ required: true }]}>
                  <InputNumber min={0} max={100} className="w-full!" addonAfter="điểm" />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12} md={6}>
                <Form.Item label="Số ngày khóa đặt chỗ khi tụt uy tín" name="bookingBanDays" rules={[{ required: true }]}>
                  <InputNumber min={1} max={90} className="w-full!" addonAfter="ngày" />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <div className="flex justify-end">
            <Button
              type="primary"
              size="large"
              icon={<SaveOutlined />}
              loading={updateMutation.isPending}
              htmlType="submit"
            >
              Lưu Toàn bộ Chính sách
            </Button>
          </div>
        </div>
      </Form>
    </div>
  );
}
