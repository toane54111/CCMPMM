import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { BookOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { useAuth } from '../../shared/context/AuthContext';
import { getHomeRouteByRole, isPathAllowedForRole } from '../../shared/utils/roleHome';
import axiosClient from '../../shared/api/axiosClient';

let identity;
function loadGoogle() {
  if (!identity) identity = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve(window.google.accounts.id);
    script.onerror = () => { identity = null; reject(new Error('Không tải được Google. Kiểm tra kết nối rồi tải lại trang.')); };
    document.head.appendChild(script);
  });
  return identity;
}

const demoRoles = { reader: 'Bạn đọc', second: 'Bạn đọc phụ', staff: 'Thủ thư', admin: 'Quản trị viên' };

export default function LoginPage() {
  const { login, enter } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [options, setOptions] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [staff, setStaff] = useState(false);
  const demo = options?.demo && location.search === '?demo=1';
  const mount = useRef(null);
  const submit = useRef();
  submit.current = async (method, values) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const user = await (method === 'login' ? login(values) : enter(method, values));
      const from = location.state?.from?.pathname || '';
      navigate(isPathAllowedForRole(from, user.role) ? from : getHomeRouteByRole(user.role), { replace: true });
    } catch (e) {
      setError(e.message || 'Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    axiosClient.get('/auth/options').then(r => setOptions(r.data)).catch(() => setError('Chưa kết nối được máy chủ thư viện.'));
  }, []);

  useEffect(() => {
    if (!options?.clientId || demo || staff) return;
    let active = true;
    loadGoogle().then(id => {
      if (!active) return;
      id.initialize({ client_id: options.clientId, auto_select: false,
        callback: ({ credential }) => active && submit.current('google', { credential }) });
      id.renderButton(mount.current, { size: 'large', theme: 'outline', width: 270, locale: 'vi' });
    }).catch(e => active && setError(e.message));
    return () => { active = false; };
  }, [options, demo, staff]);

  return (
    <main className="min-h-screen flex items-center justify-center p-5 bg-gradient-to-br from-indigo-50 via-slate-50 to-sky-100">
      <Card className="w-full max-w-md shadow-lg rounded-2xl!" styles={{ body: { padding: 32 } }}>
        <Link to="/catalog" className="inline-flex items-center gap-2 text-indigo-600! font-bold text-lg mb-6">
          <BookOutlined /> SmartLib AI
        </Link>
        <Typography.Title level={3}>{demo ? 'Dùng thử trên máy này' : staff ? 'Đăng nhập nhân viên' : 'Đăng nhập sinh viên'}</Typography.Title>
        {demo ? (
          <div className="grid grid-cols-2 gap-3 my-5">
            {Object.entries(demoRoles).map(([account, label]) =>
              <Button key={account} size="large" disabled={busy} onClick={() => submit.current('demo', { account })}>{label}</Button>)}
          </div>
        ) : staff ? (
          <Form layout="vertical" onFinish={v => submit.current('login', v)}>
            <Form.Item name="emailOrCode" label="Email hoặc mã nhân viên" rules={[{ required: true }]}><Input size="large" /></Form.Item>
            <Form.Item name="password" label="Mật khẩu" rules={[{ required: true }]}><Input.Password size="large" /></Form.Item>
            <Button type="primary" block size="large" htmlType="submit" loading={busy}>Đăng nhập</Button>
          </Form>
        ) : (
          <>
            <Typography.Paragraph>Sử dụng tài khoản Google do trường cấp<br /><strong>MSSV@student.hcmute.edu.vn</strong></Typography.Paragraph>
            <div ref={mount} className="flex justify-center my-6" />
            {options && !options.clientId && <Alert type="warning" message="Thư viện chưa cấu hình đăng nhập Google." />}
            <Typography.Paragraph type="secondary">SmartLib tự tạo thẻ bạn đọc khi bạn đăng nhập lần đầu. Bạn có thể đọc sách, hỏi AI và dùng thẻ QR ngay.</Typography.Paragraph>
          </>
        )}
        {busy && !staff && <p>Đang xác minh…</p>}
        {error && <Alert className="mt-4" showIcon type="info" message={error} />}
        <div className="border-t border-slate-200 pt-4 mt-6 flex flex-col gap-2">
          <Button block onClick={() => { setError('');setStaff(!staff && !demo); if (demo) navigate('/login'); }}>
            {staff || demo ? 'Đăng nhập sinh viên' : 'Thủ thư và quản trị viên'}
          </Button>
          <div className="flex justify-between pt-2">
            <Link to="/catalog"><ArrowLeftOutlined /> Xem kho sách</Link>
            {options?.demo && !demo && <Link to="/login?demo=1" onClick={() => { setError(''); setStaff(false); }}>Bản demo</Link>}
          </div>
        </div>
      </Card>
    </main>
  );
}
