import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Card, Form, Input, Typography, message } from 'antd';
import { IdcardOutlined, LockOutlined, MailOutlined, UserAddOutlined, UserOutlined } from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';

const { Title, Text } = Typography;

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (values) => {
    setSubmitting(true);
    try {
      const user = await register(values);
      message.success(`Đăng ký thành công! Chào mừng ${user?.fullName}`);
      navigate('/catalog', { replace: true });
    } catch (err) {
      message.error(err.message || 'Đăng ký thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50 to-sky-100 flex items-center justify-center p-4">
      <Card className="w-full max-w-md rounded-2xl shadow-md border-slate-200">
        <Title level={3} className="mb-1!">
          Đăng ký Tài khoản Sinh viên
        </Title>
        <Text type="secondary" className="block mb-5">
          Tạo tài khoản để mượn sách, đặt phòng tự học và đọc giáo trình số
        </Text>

        <Form layout="vertical" onFinish={handleSubmit} requiredMark={false}>
          <Form.Item
            name="studentCode"
            label="Mã số sinh viên"
            rules={[
              { required: true, message: 'Vui lòng nhập mã sinh viên' },
              { min: 3, message: 'Mã sinh viên tối thiểu 3 ký tự' },
            ]}
          >
            <Input
              size="large"
              prefix={<IdcardOutlined className="text-slate-400" />}
              placeholder="VD: 23110099"
            />
          </Form.Item>

          <Form.Item
            name="fullName"
            label="Họ và tên"
            rules={[{ required: true, message: 'Vui lòng nhập họ tên' }]}
          >
            <Input
              size="large"
              prefix={<UserOutlined className="text-slate-400" />}
              placeholder="Nguyễn Văn A"
            />
          </Form.Item>

          <Form.Item
            name="email"
            label="Email sinh viên"
            rules={[
              { required: true, message: 'Vui lòng nhập email' },
              { type: 'email', message: 'Email không đúng định dạng' },
            ]}
          >
            <Input
              size="large"
              prefix={<MailOutlined className="text-slate-400" />}
              placeholder="sv99@smartlib.edu.vn"
            />
          </Form.Item>

          <Form.Item name="department" label="Khoa / Viện" initialValue="Khoa Công nghệ Thông tin">
            <Input size="large" placeholder="Khoa Công nghệ Thông tin" />
          </Form.Item>

          <Form.Item
            name="password"
            label="Mật khẩu"
            rules={[
              { required: true, message: 'Vui lòng nhập mật khẩu' },
              { min: 6, message: 'Mật khẩu tối thiểu 6 ký tự' },
            ]}
          >
            <Input.Password
              size="large"
              prefix={<LockOutlined className="text-slate-400" />}
              placeholder="Tối thiểu 6 ký tự"
            />
          </Form.Item>

          <Button
            type="primary"
            htmlType="submit"
            size="large"
            block
            loading={submitting}
            icon={<UserAddOutlined />}
          >
            Tạo tài khoản
          </Button>
        </Form>

        <div className="mt-4 text-center text-sm text-slate-600">
          Đã có tài khoản?{' '}
          <Link to="/login" className="text-indigo-600 font-medium hover:underline">
            Quay lại đăng nhập
          </Link>
        </div>
      </Card>
    </div>
  );
}
