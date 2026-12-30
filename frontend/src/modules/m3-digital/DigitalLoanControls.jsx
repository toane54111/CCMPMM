import React, { useEffect, useState } from 'react';
import { Button, Card, Col, Empty, Form, InputNumber, List, Pagination, Popconfirm, Row, Space, Tag, Tooltip, message } from 'antd';
import { ClockCircleOutlined, ReadOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { useSocket } from '../../shared/context/SocketContext';
import dayjs from 'dayjs';
import { borrowDigitalDoc, getMyDigitalLoans, renewDigitalDoc, returnDigitalDoc } from './m3Api';
import { clearPageCache } from './pageCache';

export const displayDeadline = date => dayjs(date).format('HH:mm DD/MM/YYYY');

export function LoanPolicyFields() {
  return (
    <div className="mb-4 rounded-lg border border-slate-200 px-4 pt-3 dark:border-slate-700">
      <p className="font-semibold mb-2">Mượn trực tuyến</p>
      <Row gutter={12}>
        <Col xs={24} sm={12}>
          <Form.Item label="Thời hạn riêng (ngày)" name="loanDurationDays">
            <InputNumber min={1} max={365} precision={0} className="w-full!" placeholder="Theo chính sách chung" />
          </Form.Item>
        </Col>
        <Col xs={24} sm={12}>
          <Form.Item label="Số người mượn cùng lúc" name="maxConcurrentLoans">
            <InputNumber min={1} max={100000} precision={0} className="w-full!" placeholder="Không giới hạn" />
          </Form.Item>
        </Col>
      </Row>
      <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
        Khách xem trang đầu, bạn đọc xem trước tối đa 2 trang. Sau khi mượn, bạn đọc được đọc toàn văn và dùng AI.
        Thay đổi số ngày chỉ áp dụng cho lượt mới.
      </p>
    </div>
  );
}

export function LoanLabel({ doc }) {
  const loan = doc.loanSummary;
  if (!loan) return null;
  if (loan.borrowAgainAt && !loan.mine) return <Tag color="orange">Mượn lại từ {displayDeadline(loan.borrowAgainAt)}</Tag>;
  if (loan.mine) return <Tag color="green" icon={<ClockCircleOutlined />}>Hạn đọc {displayDeadline(loan.mine.expiresAt)}</Tag>;
  return (
    <div className="text-sm">
      <Tag color={loan.remaining === 0 ? 'orange' : 'blue'} icon={<ClockCircleOutlined />}>
        {loan.durationDays} ngày · {loan.remaining === null ? 'Không giới hạn suất' :
          loan.remaining === 0 ? 'Hết suất đọc' : 'Còn ' + loan.remaining + '/' + doc.maxConcurrentLoans + ' suất'}
      </Tag>
    </div>
  );
}

export function BorrowButton({ doc, onSuccess, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const full = doc.loanSummary.remaining === 0;
  const borrow = async () => {
    setBusy(true);
    try {
      const loan = await borrowDigitalDoc(doc._id);
      message.success('Đã mượn. Bạn có thể đọc và dùng AI đến ' + displayDeadline(loan.expiresAt));
      onSuccess();
    } catch (err) {
      message.error(err.message);
      onRefresh?.();
    } finally {
      setBusy(false);
    }
  };
  if (doc.isArchived || doc.isLatestVersion === false) return null;
  if (doc.loanSummary.borrowAgainAt) return <Button disabled>Đang chờ mượn lại</Button>;
  if (full) return <Button className="flex-1" onClick={onRefresh}>Kiểm tra lại suất</Button>;
  return (
    <Popconfirm title="Mượn tài liệu số?" okText="Mượn và đọc" cancelText="Hủy" onConfirm={borrow}
      description={<div className="max-w-xs">
        <strong>{doc.title}</strong>
        <p>Đọc PDF và dùng AI tối đa {doc.loanSummary.durationDays} ngày. Tự trả khi hết hạn.</p>
        {doc.loanSummary.cooldownHours > 0 && <p>Sau khi trả sớm hoặc hết hạn, bạn chờ {doc.loanSummary.cooldownHours} giờ để mượn lại cuốn này.</p>}
        {doc.availableUntil && <p>Tài liệu đóng lúc {displayDeadline(doc.availableUntil)}.</p>}
      </div>}>
      <Button type="primary" className="flex-1" loading={busy} icon={<ReadOutlined />}>Mượn đọc {doc.loanSummary.durationDays} ngày</Button>
    </Popconfirm>
  );
}

export function RenewButton({ docId, loan, onChange, size }) {
  const [busy, setBusy] = useState(false);
  const info = loan.renewal;
  if (!info) return null;
  if (!info.canRenew) return <Tooltip title={info.reason}><span><Button disabled size={size}>Gia hạn</Button></span></Tooltip>;
  const submit = async () => {
    setBusy(true);
    try {
      const result = await renewDigitalDoc(docId, loan._id);
      message.success('Đã gia hạn đến ' + displayDeadline(result.expiresAt));
    } catch (err) {
      message.error(err.message);
    } finally {
      setBusy(false);
      onChange();
    }
  };
  return <Popconfirm title="Gia hạn tài liệu số?" okText="Xác nhận" cancelText="Hủy" onConfirm={submit}
    description={'Hạn đọc mới dự kiến ' + displayDeadline(info.newExpiry)}>
    <Button size={size} loading={busy}>Gia hạn</Button>
  </Popconfirm>;
}

export function ReturnButton({ docId, loanId, onChange, beforeReturn, size, cooldown }) {
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    try {
      if (beforeReturn) await beforeReturn();
      await returnDigitalDoc(docId, loanId);
      clearPageCache();
      message.success('Đã trả tài liệu và nhường suất đọc.');
      onChange();
    } catch (err) {
      message.error(err.message);
      if (err.errorCode === 'DIGITAL_LOAN_INACTIVE') onChange();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popconfirm title="Trả tài liệu ngay?" okText="Trả ngay" cancelText="Đọc tiếp" onConfirm={finish}
      description={<div className="max-w-xs">Quyền đọc và dùng AI sẽ kết thúc. Trang đọc và dấu trang đã lưu sẽ được giữ lại.
        {cooldown > 0 && <p>Bạn cần chờ {cooldown} giờ để mượn lại cuốn này.</p>}</div>}>
      <Button size={size} loading={busy}>Trả sớm</Button>
    </Popconfirm>
  );
}

export function MyDigitalLoans() {
  const { socket } = useSocket();
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision(n => n+1);
  useEffect(() => {
    let live = true;
    let seq = 0;
    const load = async () => {
      const current = ++seq;
      try {
        const result = await getMyDigitalLoans(page);
        if (live && current === seq) setData(result);
      } catch (err) {
        if (live) message.error(err.message);
      }
    };
    load();
    const timer = setInterval(load, 30000);
    socket?.on('doc:loans_changed', load);
    window.addEventListener('focus', load);
    return () => {
      live = false;
      clearInterval(timer);
      socket?.off('doc:loans_changed', load);
      window.removeEventListener('focus', load);
    };
  }, [page, revision, socket]);
  return (
    <div className="space-y-4">
      <Card title={data ? 'Đang mượn (' + data.items.length + '/' + data.limit + ')' : 'Đang mượn'}
        extra={<Link to="/digital">Kho tài liệu số</Link>}>
        <p>Hết hạn sẽ tự trả, không phát sinh tiền phạt. Tiến độ đọc và dấu trang vẫn được giữ lại.</p>
        <List loading={!data} dataSource={data?.items || []}
          locale={{ emptyText: <Empty description="Bạn chưa mượn tài liệu số nào" /> }}
          renderItem={item => item.documentId && (
            <List.Item>
              <div className="flex flex-wrap w-full items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-semibold">{item.documentId.title}</div>
                  <Tag color="green">Hạn đọc {displayDeadline(item.expiresAt)}</Tag>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Mượn lúc {displayDeadline(item.borrowedAt)} · Đã gia hạn {item.renewalCount || 0} lần
                    {item.renewal?.reason && ' · ' + item.renewal.reason}
                  </div>
                </div>
                <Space wrap>
                  <Link to={'/digital/' + item.documentId._id}><Button type="primary">Đọc tiếp</Button></Link>
                  <RenewButton docId={item.documentId._id} loan={item} onChange={reload} />
                  <ReturnButton docId={item.documentId._id} loanId={item._id} cooldown={data.cooldownHours} onChange={reload} />
                </Space>
              </div>
            </List.Item>
          )} />
      </Card>
      <Card title="Lịch sử mượn số">
        <List loading={!data} dataSource={data?.history || []}
          locale={{ emptyText: <Empty description="Chưa có lượt mượn đã kết thúc" /> }}
          renderItem={item => (
            <List.Item>
              <div className="space-y-1">
                <div className="font-semibold">
                  <Tag color={item.status === 'RETURNED' ? 'blue' : 'default'}>{item.status === 'RETURNED' ? 'Đã trả sớm' : 'Hết hạn'}</Tag>
                  {item.documentId?.title || 'Tài liệu không còn trong kho'}
                </div>
                <div className="text-sm">
                  {displayDeadline(item.borrowedAt)} – {displayDeadline(item.returnedAt || item.expiresAt)} · Gia hạn {item.renewalCount || 0} lần
                </div>
                {item.borrowAgainAt > data.serverNow && <Tag color="orange">Mượn lại từ {displayDeadline(item.borrowAgainAt)}</Tag>}
              </div>
              {item.documentId && <Link to={'/digital/' + item.documentId._id}>Xem tài liệu</Link>}
            </List.Item>
          )} />
        {data && <Pagination hideOnSinglePage current={page} total={data.total} pageSize={data.pageSize}
          showSizeChanger={false} onChange={setPage} />}
      </Card>
    </div>
  );
}
