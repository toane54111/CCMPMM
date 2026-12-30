import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  BookOutlined,
  DeleteOutlined,
  FilePdfOutlined,
  HeartFilled,
  PlusOutlined,
  ReadOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import {
  addShelfNote,
  deleteShelfItem,
  deleteShelfNote,
  getShelf,
} from '../../shared/api/engagementApi';
import BookCoverArt from '../../shared/components/BookCoverArt';

const { Title, Text } = Typography;

function ShelfCard({ item }) {
  const queryClient = useQueryClient();
  const [noteText, setNoteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [addingNote, setAddingNote] = useState(false);
  const target = item.target || {};

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['shelf'] });

  const handleRemove = async () => {
    setBusy(true);
    try {
      await deleteShelfItem(item._id);
      message.success('Đã xóa khỏi tủ sách cá nhân');
      await refresh();
    } catch (err) {
      message.error(err.message || 'Không thể xóa khỏi tủ sách');
    } finally {
      setBusy(false);
    }
  };

  const handleAddNote = async () => {
    const text = noteText.trim();
    if (!text) {
      message.warning('Vui lòng nhập nội dung ghi chú');
      return;
    }
    setAddingNote(true);
    try {
      await addShelfNote(item._id, { text });
      setNoteText('');
      message.success('Đã thêm ghi chú cá nhân');
      await refresh();
    } catch (err) {
      message.error(err.message || 'Không thể thêm ghi chú');
    } finally {
      setAddingNote(false);
    }
  };

  const handleDeleteNote = async (noteId) => {
    try {
      await deleteShelfNote(item._id, noteId);
      message.success('Đã xóa ghi chú');
      await refresh();
    } catch (err) {
      message.error(err.message || 'Không thể xóa ghi chú');
    }
  };

  return (
    <Card
      className="shadow-xs border-slate-200 dark:border-slate-700 rounded-xl h-full"
      styles={{ body: { padding: 16 } }}
    >
      <div className="flex gap-3.5">
        <BookCoverArt
          variant="thumbnail"
          title={target.title}
          authors={target.authors}
          category={target.category}
          coverUrl={target.coverUrl}
          publishYear={target.publishYear}
          docType={item.itemType === 'DOCUMENT' ? 'TEXTBOOK' : undefined}
          className="shrink-0"
        />

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <Tag
                  color={item.itemType === 'DOCUMENT' ? 'cyan' : 'geekblue'}
                  icon={item.itemType === 'DOCUMENT' ? <FilePdfOutlined /> : <BookOutlined />}
                  className="m-0! text-[11px]"
                >
                  {item.itemType === 'DOCUMENT' ? 'Tài liệu số' : 'Sách in'}
                </Tag>
                {!target.available && (
                  <Tag color="red" className="m-0! text-[11px]">
                    Không còn khả dụng
                  </Tag>
                )}
              </div>
              {target.available && target.href ? (
                <Link
                  to={target.href}
                  className="font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-indigo-600 line-clamp-2"
                >
                  {target.title}
                </Link>
              ) : (
                <Text strong className="block text-sm text-slate-500">
                  {target.title}
                </Text>
              )}
              <Text type="secondary" className="block text-xs mt-0.5 truncate">
                {(target.authors || []).join(', ') || 'Chưa rõ tác giả'}
                {target.category ? ` · ${target.category}` : ''}
              </Text>
            </div>
            <HeartFilled className="text-rose-500 text-base shrink-0 mt-0.5" />
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            {target.available && target.href && (
              <Link to={target.href}>
                <Button size="small" type="primary">
                  {item.itemType === 'DOCUMENT' ? 'Đọc tài liệu' : 'Xem đầu sách'}
                </Button>
              </Link>
            )}
            <Popconfirm
              title="Xóa khỏi tủ sách cá nhân?"
              description="Các ghi chú trong mục này cũng sẽ bị xóa."
              okText="Xóa"
              cancelText="Hủy"
              okButtonProps={{ danger: true }}
              onConfirm={handleRemove}
            >
              <Button size="small" danger icon={<DeleteOutlined />} loading={busy}>
                Xóa
              </Button>
            </Popconfirm>
          </div>
        </div>
      </div>

      <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-700">
        <Text strong className="block text-xs uppercase text-slate-500 mb-2">
          Ghi chú cá nhân ({item.notes?.length || 0})
        </Text>

        {item.notes?.length > 0 && (
          <div className="space-y-2 mb-2.5">
            {item.notes.map((note) => (
              <div
                key={note._id}
                className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Text type="secondary" className="text-[10px]">
                    {note.createdAt ? dayjs(note.createdAt).format('DD/MM/YYYY HH:mm') : ''}
                  </Text>
                  <Button
                    type="text"
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => handleDeleteNote(note._id)}
                  />
                </div>
                <Text className="block text-xs whitespace-pre-wrap">{note.text}</Text>
              </div>
            ))}
          </div>
        )}

        <div className="flex gap-2 items-start">
          <Input.TextArea
            rows={2}
            maxLength={5000}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Thêm ghi chú cá nhân cho tài liệu này..."
          />
          <Button
            type="primary"
            icon={<PlusOutlined />}
            loading={addingNote}
            onClick={handleAddNote}
          >
            Lưu
          </Button>
        </div>
      </div>
    </Card>
  );
}

export default function PersonalShelfPage() {
  const [keyword, setKeyword] = useState('');

  const shelfQuery = useQuery({
    queryKey: ['shelf'],
    queryFn: getShelf,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: query => {
      const delay = query.state.data?.refreshAfterMs;
      return delay ? Math.min(delay + 100, 2147483647) : false;
    },
  });

  const allItems = shelfQuery.data?.items || [];
  const q = keyword.trim().toLowerCase();
  const items = allItems.filter((item) => {
    if (!q) return true;
    const t = item.target || {};
    return [t.title, (t.authors || []).join(' '), t.category]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q);
  });

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Title level={3} className="m-0!">
            <ReadOutlined className="mr-2 text-indigo-600 dark:text-indigo-400" />
            Tủ sách cá nhân
          </Title>
          <Text type="secondary" className="text-xs">
            Danh sách tài liệu yêu thích và ghi chú cá nhân của bạn.
          </Text>
        </div>
        <Input.Search
          allowClear
          placeholder="Tìm trong tủ sách..."
          className="w-64"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>

      {shelfQuery.isLoading ? (
        <div className="py-16 flex justify-center">
          <Spin size="large" tip="Đang tải tủ sách cá nhân..." />
        </div>
      ) : items.length === 0 ? (
        <Card className="rounded-xl">
          <Empty
            description={q ? 'Không có tài liệu phù hợp trong tủ sách' : 'Tủ sách cá nhân còn trống'}
          >
            <Link to="/catalog">
              <Button type="primary">Khám phá kho sách</Button>
            </Link>
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {items.map((item) => (
            <ShelfCard key={item._id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
