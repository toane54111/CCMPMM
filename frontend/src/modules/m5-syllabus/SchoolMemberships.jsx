import React, { useState } from 'react';
import { Button, Form, Input, Modal, Select, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axiosClient from '../../shared/api/axiosClient';

// With no record, this is just a K23 lookup for the librarian.
export default function SchoolMemberships({ record }) {
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const queries = useQueryClient();
  const { data, isError } = useQuery({
    queryKey: ['school-programs'],
    queryFn: async () => (await axiosClient.get('/auth/memberships')).data,
    enabled: open, staleTime: Infinity,
  });
  const code = Form.useWatch('studentCode', form) || '';
  const candidates = /^23\d{6}$/.test(code) && data?.programsByMajorAndFaculty[code.slice(2, 5)];
  const defaultFaculty = candidates && data?.defaultFacultyByMajor?.[code.slice(2, 5)];
  const program = Form.useWatch('programCode', form);
  const selectedFaculty = candidates && Object.keys(candidates).find(n => candidates[n].includes(program));
  const faculties = Object.entries(data?.facultyLabels || {})
    .filter(([value]) => !candidates || candidates[value])
    .map(([value, label]) => ({ value, label: value + ' · ' + label }));

  async function save(values) {
    if (!record || busy) return;
    setBusy(true);
    try {
      await axiosClient.patch('/auth/memberships', { ...values, studentCode: record.studentCode });
      message.success('Đã cập nhật khoa của ' + record.fullName);
      setOpen(false);
      queries.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (e) { message.error(e.message); } finally { setBusy(false); }
  }

  return <>
    <Button size={record ? 'small' : 'middle'} onClick={() => setOpen(true)}>
      {record ? 'Cập nhật khoa' : 'Tra mã ngành K23'}
    </Button>
    <Modal title={record ? 'Cập nhật khoa · ' + record.fullName : 'Tra mã ngành và khoa K23'}
      open={open} onCancel={() => setOpen(false)} destroyOnHidden
      footer={record ? undefined : null} confirmLoading={busy}
      okButtonProps={{ disabled: !data }} onOk={form.submit} okText="Lưu khoa" cancelText="Hủy">
      <Form form={form} layout="vertical" onFinish={save} preserve={false}
        initialValues={{ studentCode: record?.studentCode, programCode: record?.programCode, facultyCode: record?.facultyCode }}>
        <Form.Item label="Mã số sinh viên" name="studentCode">
          <Input disabled={!!record} maxLength={8} placeholder="Ví dụ 23110999"
            onChange={() => form.setFieldsValue({ programCode: undefined, facultyCode: undefined })} />
        </Form.Item>
        {isError && <p>Không tải được bảng mã chương trình.</p>}
        {data && code.length === 8 && <p className="mb-3">{candidates
          ? 'Khóa 2023 · Mã ngành ' + code.slice(2, 5) + (defaultFaculty ? ' · Khoa mặc định ' + defaultFaculty + ' – ' + data.facultyLabels[defaultFaculty] : '')
          : 'Mã này chưa có trong bảng tra K23.'}</p>}
        {candidates && <Form.Item name="programCode" label="Chương trình đào tạo">
          <Select allowClear placeholder="Chọn chương trình nếu đã biết"
            onChange={v => {
              if (record && v) form.setFieldValue('facultyCode', Object.keys(candidates).find(n => candidates[n].includes(v)));
            }}
            options={Object.entries(candidates).flatMap(([n, list]) => list.map(value => ({
              value, label: value + ' · ' + data.facultyLabels[n],
            })))} />
        </Form.Item>}
        {!record && candidates && <Form.Item label="Khoa / Viện">
          <Select disabled value={selectedFaculty || defaultFaculty} options={faculties} />
        </Form.Item>}
        {record && <Form.Item label="Khoa / Viện" name="facultyCode" rules={[{ required: true }]}>
          <Select options={faculties}
            onChange={() => form.setFieldValue('programCode', undefined)} />
        </Form.Item>}
        {!record && <p className="text-slate-500">Tra cứu chỉ để tham khảo. Sinh viên đăng nhập trực tiếp bằng Google trường.</p>}
      </Form>
    </Modal>
  </>;
}
