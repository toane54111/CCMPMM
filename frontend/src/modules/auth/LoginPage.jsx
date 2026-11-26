import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, Divider, Form, Input, Space, Tag, Typography, message } from 'antd';
import { LockOutlined, LoginOutlined, MailOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';

const { Title, Text, Paragraph } = Typography;

const DEMO_ACCOUNTS = [
  {
    label: 'Admin',
    code: 'ADMIN01',
    email: 'admin@smartlib.edu.vn',
    password: 'Admin@123',
    color: 'purple',
  },
  {
    label: 'Thủ thư',
    code: 'LIB01',
    email: 'librarian@smartlib.edu.vn',
    password: 'Lib@12345',
    color: 'cyan',
  },
  {
    label: 'Giảng viên',
    code: 'GV001',
    email: 'lecturer@smartlib.edu.vn',
    password: 'User@123',
    color: 'blue',
  },
  {
    label: 'Sinh viên 1',
    code: '23110001',
    email: 'sv1@smartlib.edu.vn',
    password: 'User@123',
    color: 'green',
  },
  {
    label: 'Sinh viên 2',
    code: '23110002',
    email: 'sv2@smartlib.edu.vn',
    password: 'User@123',
    color: 'green',
  },
  {
    label: 'Sinh viên 3',
    code: '23110003',
    email: 'sv3@smartlib.edu.vn',
    password: 'User@123',
    color: 'green',
  },
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);

  const redirectTo = location.state?.from?.pathname || '/catalog';

  const handleSubmit = async (values) => {
    setSubmitting(true);
    try {
      const user = await login({
        emailOrCode: values.emailOrCode,
        password: values.password,
      });
      message.success(`Xin chào, ${user?.fullName || 'bạn'}!`);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      message.error(err.message || 'Đăng nhập thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (account) => {
    setSubmitting(true);
    try {
      const user = await login({
        emailOrCode: account.email,
        password: account.password,
      });
      message.success(`Đăng nhập nhanh vai trò ${account.label}: ${user?.fullName}`);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      message.error(err.message || 'Tài khoản demo chưa được seed hoặc sai mật khẩu');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50 to-sky-100 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
        <Card className="rounded-2xl shadow-md border-slate-200 flex flex-col justify-center bg-slate-900! text-white!">
          <div className="space-y-4 p-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium">
              SmartLib AI • Thư viện Thông minh
            </div>
            <Title level={2} className="text-white! m-0!">
              Hệ thống Thư viện số & Không gian Tự học
            </Title>
            <Paragraph className="text-slate-300! text-sm mb-0!">
              Mượn/trả sách bằng thẻ QR động 60s, đặt ghế & phòng họp nhóm realtime, đọc PDF
              trực tuyến tích hợp Trợ lý AI trích dẫn đúng số trang và gợi ý sách theo đề cương môn học.
            </Paragraph>

            <Divider className="border-slate-700!" />

            <div>
              <Space className="mb-2">
                <ThunderboltOutlined className="text-amber-400" />
                <Text strong className="text-slate-100! text-sm">
                  Đăng nhập nhanh Tài khoản Demo (1 Click)
                </Text>
              </Space>
              <div className="grid grid-cols-2 gap-2">
                {DEMO_ACCOUNTS.map((acc) => (
                  <Button
                    key={acc.email}
                    size="small"
                    disabled={submitting}
                    onClick={() => handleDemoLogin(acc)}
                    className="flex items-center justify-between text-left h-auto! py-1.5! px-2.5! bg-slate-800! border-slate-700! text-slate-100! hover:border-indigo-400!"
                  >
                    <span className="truncate font-medium text-xs">{acc.label}</span>
                    <Tag color={acc.color} className="m-0! text-[10px]!">
                      {acc.code}
                    </Tag>
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Card>

        <Card className="rounded-2xl shadow-md border-slate-200 flex flex-col justify-center">
          <div className="p-2">
            <Title level={3} className="mb-1!">
              Đăng nhập
            </Title>
            <Text type="secondary" className="block mb-6">
              Sử dụng Email trường hoặc Mã sinh viên / Giảng viên
            </Text>

            <Form layout="vertical" onFinish={handleSubmit} requiredMark={false}>
              <Form.Item
                name="emailOrCode"
                label="Email hoặc Mã số"
                rules={[{ required: true, message: 'Vui lòng nhập email hoặc mã số' }]}
              >
                <Input
                  size="large"
                  prefix={<MailOutlined className="text-slate-400" />}
                  placeholder="sv1@smartlib.edu.vn hoặc 23110001"
                />
              </Form.Item>

              <Form.Item
                name="password"
                label="Mật khẩu"
                rules={[{ required: true, message: 'Vui lòng nhập mật khẩu' }]}
              >
                <Input.Password
                  size="large"
                  prefix={<LockOutlined className="text-slate-400" />}
                  placeholder="Nhập mật khẩu"
                />
              </Form.Item>

              <Button
                type="primary"
                htmlType="submit"
                size="large"
                block
                loading={submitting}
                icon={<LoginOutlined />}
              >
                Đăng nhập hệ thống
              </Button>
            </Form>

            <div className="mt-5 text-center text-sm text-slate-600">
              Chưa có tài khoản sinh viên?{' '}
              <Link to="/register" className="text-indigo-600 font-medium hover:underline">
                Đăng ký ngay
              </Link>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
