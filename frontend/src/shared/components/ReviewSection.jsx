import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Divider,
  Empty,
  Input,
  Pagination,
  Rate,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { MessageOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useAuth } from '../context/AuthContext';
import { listReviews, submitReview } from '../api/engagementApi';

const { Text } = Typography;

export default function ReviewSection({ itemType, targetId }) {
  const { user, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canReview = isAuthenticated && user?.role === 'READER';

  const reviewsQuery = useQuery({
    queryKey: ['reviews', itemType, targetId, page],
    queryFn: () => listReviews({ itemType, targetId, page, limit: 5 }),
    enabled: Boolean(itemType && targetId),
  });

  const data = reviewsQuery.data;
  const myReview = data?.myReview;
  const summary = data?.summary || { averageRating: 0, total: 0 };

  useEffect(() => {
    if (!canReview) return;
    setRating(myReview?.rating || 0);
    setComment(myReview?.comment || '');
  }, [canReview, myReview?._id, myReview?.rating, myReview?.comment]);

  const handleSubmit = async () => {
    if (!rating) {
      message.warning('Vui lòng chọn số sao từ 1 đến 5');
      return;
    }
    setSubmitting(true);
    try {
      const result = await submitReview({
        itemType,
        targetId,
        rating,
        comment: comment.trim(),
      });
      message.success(result?.updated ? 'Đã cập nhật đánh giá của bạn' : 'Đã gửi đánh giá');
      await queryClient.invalidateQueries({ queryKey: ['reviews', itemType, targetId] });
    } catch (err) {
      message.error(err.message || 'Không thể gửi đánh giá');
    } finally {
      setSubmitting(false);
    }
  };

  const items = data?.items || [];

  return (
    <Card
      className="shadow-sm border-slate-200 rounded-xl"
      title={
        <Space>
          <MessageOutlined className="text-indigo-600" />
          <span>Đánh giá tài liệu</span>
        </Space>
      }
      extra={
        <Space size={8}>
          <Rate disabled allowHalf value={summary.averageRating || 0} className="text-sm!" />
          <Text strong>{summary.averageRating ? summary.averageRating.toFixed(1) : '0'}/5</Text>
          <Text type="secondary" className="text-xs">
            ({summary.total} đánh giá)
          </Text>
        </Space>
      }
    >
      {reviewsQuery.isLoading ? (
        <div className="py-8 flex justify-center">
          <Spin />
        </div>
      ) : (
        <div className="space-y-4">
          {canReview && (
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <Text strong className="text-sm">
                  {myReview ? 'Đánh giá của bạn' : 'Viết đánh giá của bạn'}
                </Text>
                {myReview ? (
                  <Tag color={myReview.isHidden ? 'orange' : 'green'} className="m-0!">
                    {myReview.isHidden
                      ? `Đang bị ẩn${myReview.hiddenReason ? `: ${myReview.hiddenReason}` : ''}`
                      : 'Đang hiển thị'}
                  </Tag>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-3 mb-2">
                <Rate value={rating} onChange={setRating} />
                <Text type="secondary" className="text-xs">
                  {rating ? `${rating} sao` : 'Chọn số sao'}
                </Text>
              </div>
              <Input.TextArea
                rows={3}
                maxLength={1000}
                showCount
                placeholder="Chia sẻ cảm nhận của bạn về tài liệu này (không bắt buộc)..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
              <div className="mt-2 flex justify-end">
                <Button type="primary" loading={submitting} onClick={handleSubmit}>
                  {myReview ? 'Cập nhật đánh giá' : 'Gửi đánh giá'}
                </Button>
              </div>
            </div>
          )}

          {!canReview && !isAuthenticated && (
            <Alert
              type="info"
              showIcon
              message={
                <span className="text-xs">
                  <Link to="/login" className="font-medium underline">
                    Đăng nhập
                  </Link>{' '}
                  để gửi đánh giá tài liệu.
                </span>
              }
            />
          )}

          <Divider className="my-2!" />

          {items.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Chưa có đánh giá nào cho tài liệu này"
            />
          ) : (
            <div className="space-y-3">
              {items.map((review) => {
                const authorName = review.author?.fullName || 'Bạn đọc SmartLib';
                const initial = authorName.trim().split(/\s+/).slice(-1)[0]?.[0]?.toUpperCase() || 'B';
                return (
                  <div
                    key={review._id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    <div className="flex items-start gap-2.5">
                      <Avatar size={30} className="bg-indigo-600! shrink-0 text-xs font-semibold">
                        {initial}
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Text strong className="text-sm">
                            {authorName}
                          </Text>
                          <Rate disabled value={review.rating} className="text-xs!" />
                          <Text type="secondary" className="text-[11px]">
                            {review.createdAt
                              ? dayjs(review.createdAt).format('DD/MM/YYYY HH:mm')
                              : ''}
                          </Text>
                        </div>
                        {review.comment ? (
                          <Text className="block text-sm mt-1 whitespace-pre-wrap">
                            {review.comment}
                          </Text>
                        ) : (
                          <Text type="secondary" className="block text-xs mt-1 italic">
                            Bạn đọc chỉ chấm sao, không để lại nhận xét.
                          </Text>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {(data?.pagination?.totalPages || 1) > 1 && (
            <div className="flex justify-center pt-1">
              <Pagination
                size="small"
                current={data?.pagination?.page || page}
                pageSize={data?.pagination?.limit || 5}
                total={data?.pagination?.total || 0}
                onChange={setPage}
                showSizeChanger={false}
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
