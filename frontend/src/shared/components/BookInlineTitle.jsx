import React from 'react';
import BookCoverArt from './BookCoverArt';

export default function BookInlineTitle({
  title = '',
  subtitle = '',
  authors = [],
  category = '',
  coverUrl = '',
  docType = '',
  className = '',
}) {
  const subText =
    subtitle || (Array.isArray(authors) ? authors.filter(Boolean).join(', ') : authors || '');
  return (
    <div className={`flex items-center gap-2 min-w-0 ${className}`}>
      <BookCoverArt
        variant="mini"
        title={title}
        authors={authors}
        category={category}
        coverUrl={coverUrl}
        docType={docType}
      />
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
          {title || 'Chưa rõ tên sách'}
        </div>
        {subText && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {subText}
          </div>
        )}
      </div>
    </div>
  );
}
