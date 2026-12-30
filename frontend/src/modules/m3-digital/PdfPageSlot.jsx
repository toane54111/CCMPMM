import React, { useEffect, useState } from 'react';
import { Spin } from 'antd';
import { loadPageObjectUrl, loadPageTextLayout } from './pageCache';
import { fetchDocPageTextLayout } from './m3Api';

export default function PdfPageSlot({
  docId,
  pageNumber,
  pageWidth,
  estimatedHeight,
  shouldRender,
  previewOnly,
  highlightQuote,
  activePdfPage,
  selectionPopup,
  onExplainSelection,
  onPageDimensions,
  registerSlotRef,
  onAccessDenied,
}) {
  const [pageUrl, setPageUrl] = useState(null);
  const [layout, setLayout] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [loadError, setLoadError] = useState(false);
  // Reserve space even between URL assignment and image decode, and after virtualization.
  const [aspectRatio, setAspectRatio] = useState(null);
  const slotHeight = aspectRatio ? Math.round(pageWidth * aspectRatio) + 2 : estimatedHeight;
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!shouldRender || !docId) {
      setPageUrl(null);
      setLayout(null);
      setLoadError(false);
      return undefined;
    }

    let cancelled = false;
    let timer;
    setLoadError(false);
    setPageUrl(null);
    setLayout(null);

    loadPageObjectUrl(docId, pageNumber, Boolean(previewOnly))
      .then((url) => {
        if (!cancelled) setPageUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setPageUrl(null);
          if ([401, 403].includes(err.statusCode)) onAccessDenied();
          else if (err.statusCode === 429) {
            const seconds = Number(err.response?.headers?.['retry-after']) || 60;
            setLoadError('limit');
            timer = setTimeout(() => setRetry(n => n + 1), (seconds + 1) * 1000);
          } else setLoadError(true);
        }
      });

    loadPageTextLayout(docId, pageNumber, Boolean(previewOnly))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.items)) setLayout(data);
      })
      .catch(() => {
        if (!cancelled) setLayout(null);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [docId, pageNumber, previewOnly, shouldRender, retry, onAccessDenied]);

  const showPopupOnThisPage =
    selectionPopup && Number(selectionPopup.pageNumber) === Number(pageNumber);
  const scaleX = layout?.baseWidth ? pageWidth / layout.baseWidth : 1;
  useEffect(() => {
    setHighlight(null);
    if (!shouldRender || !highlightQuote || Number(activePdfPage) !== pageNumber) return;
    let active = true;
    fetchDocPageTextLayout(docId, pageNumber, { preview: previewOnly, quote: highlightQuote })
      .then(data => { if (active) setHighlight(data?.highlight); })
      .catch(() => {}); // The page and citation banner still work if highlighting fails.
    return () => { active = false; };
  }, [docId, pageNumber, previewOnly, shouldRender, highlightQuote, activePdfPage]);

  return (
    <div
      ref={(el) => registerSlotRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      style={{
        width: `${pageWidth}px`,
        height: `${slotHeight}px`,
        flexShrink: 0,
      }}
      className="smartlib-pdf-page relative mx-auto bg-white shadow-md rounded-sm overflow-hidden select-none border border-slate-200/80"
    >
      {shouldRender ? (
        pageUrl ? (
          <img
            src={pageUrl}
            alt={`Trang ${pageNumber}`}
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setAspectRatio(img.naturalHeight / img.naturalWidth);
                onPageDimensions?.(pageNumber, img.naturalWidth, img.naturalHeight);
              }
            }}
            style={{
              width: `${pageWidth}px`,
              height: 'auto',
              display: 'block',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              WebkitUserDrag: 'none',
            }}
            className="pointer-events-none select-none"
          />
        ) : loadError ? (
          <div
            style={{ width: `${pageWidth}px`, height: `${slotHeight}px` }}
            className="flex flex-col items-center justify-center bg-white gap-2 text-rose-500 text-xs px-4 text-center"
          >
            <span>Không thể tải trang {pageNumber}</span>
            <span className="text-slate-400">{loadError === 'limit' ? 'Đã đạt giới hạn tải trang. Hệ thống sẽ tự thử lại trong một phút.' : 'Vui lòng kiểm tra kết nối và thử lại'}</span>
          </div>
        ) : (
          <div
            style={{ width: `${pageWidth}px`, height: `${slotHeight}px` }}
            className="flex flex-col items-center justify-center bg-white gap-2 text-slate-400"
          >
            <Spin size="small" />
            <span className="text-xs">Đang tải trang {pageNumber}...</span>
          </div>
        )
      ) : (
        <div
          style={{ width: `${pageWidth}px`, height: `${slotHeight}px` }}
          className="flex flex-col items-center justify-center bg-white/90 text-slate-400 text-xs select-none"
        >
          <span>Trang {pageNumber}</span>
        </div>
      )}

      {/* Native browser selection over blank word boxes. Text stays on the server. */}
      {shouldRender && pageUrl && layout && layout.items?.length > 0 && (
        <div className="absolute inset-0 z-10 overflow-hidden">
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: `${layout.baseWidth}px`,
              height: `${layout.baseHeight}px`,
              transform: `scale(${scaleX})`,
              transformOrigin: 'top left',
            }}
          >
            {layout.items.map((item, idx) => {
              const matched = highlight && idx >= highlight.start && idx <= highlight.end;
              const selected = showPopupOnThisPage && idx >= selectionPopup.wordRange.start && idx <= selectionPopup.wordRange.end;
              const height = Math.max(1, item.height);
              return (
                <span
                  key={`${idx}-${item.left}-${item.top}`}
                  data-pdf-text-item="true"
                  data-word-index={idx}
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: `${item.left}px`,
                    top: `${item.top}px`,
                    width: '2ch',
                    height: `${height}px`,
                    fontSize: `${height}px`,
                    lineHeight: 1,
                    fontFamily: 'monospace',
                    whiteSpace: 'pre',
                    color: 'transparent',
                    backgroundColor: selected ? 'rgba(70, 120, 242, 0.26)' : matched ? 'rgba(250, 204, 21, 0.42)' : 'transparent',
                    borderRadius: matched ? '2px' : undefined,
                    cursor: 'text',
                    userSelect: 'text',
                    WebkitUserSelect: 'text',
                    transform: `rotate(${item.angle}rad) scaleX(${item.width / (height * 1.2)})`,
                    transformOrigin: 'top left',
                    overflow: 'visible',
                  }}
                >
                  {'\u00a0\u00a0'}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Page corner badge */}
      <div className="absolute bottom-2 right-2.5 z-10 pointer-events-none px-2 py-0.5 rounded bg-slate-900/55 text-white text-[10px] font-mono">
        {pageNumber}
      </div>

      {/* Floating Selection -> Explain with AI Button */}
      {showPopupOnThisPage && onExplainSelection && (
        <div
          style={{
            top: `${selectionPopup.top}px`,
            left: `${selectionPopup.left}px`,
          }}
          className="absolute z-30 shadow-lg rounded-lg"
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onMouseUp={(e) => e.stopPropagation()}
        >
          {onExplainSelection()}
        </div>
      )}
    </div>
  );
}
