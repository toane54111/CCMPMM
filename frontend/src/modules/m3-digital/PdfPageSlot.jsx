import React, { useEffect, useState } from 'react';
import { Spin } from 'antd';
import { fetchDocPageImage, fetchDocPageTextLayout } from './m3Api';

const pageUrlCache = new Map();
const pageLayoutCache = new Map();

function loadPageObjectUrl(docId, pageNumber, preview) {
  const key = `${docId}:${pageNumber}:${preview ? 'preview' : 'full'}`;
  if (!pageUrlCache.has(key)) {
    const promise = fetchDocPageImage(docId, pageNumber, { preview })
      .then((blob) => URL.createObjectURL(blob))
      .catch((err) => {
        pageUrlCache.delete(key);
        throw err;
      });
    pageUrlCache.set(key, promise);
  }
  return pageUrlCache.get(key);
}

function loadPageTextLayout(docId, pageNumber, preview) {
  const key = `${docId}:${pageNumber}:${preview ? 'preview' : 'full'}`;
  if (!pageLayoutCache.has(key)) {
    const promise = fetchDocPageTextLayout(docId, pageNumber, { preview }).catch((err) => {
      pageLayoutCache.delete(key);
      throw err;
    });
    pageLayoutCache.set(key, promise);
  }
  return pageLayoutCache.get(key);
}

function normalizeForMatch(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shouldHighlightTextItem(itemStr, quoteSnippet) {
  if (!itemStr || !quoteSnippet) return false;
  const normItem = normalizeForMatch(itemStr);
  const normQuote = normalizeForMatch(quoteSnippet);
  if (!normItem || !normQuote || normItem.length < 3) return false;

  if (normItem.length >= 6 && normQuote.includes(normItem)) return true;
  if (normQuote.length >= 6 && normItem.includes(normQuote)) return true;

  const quoteTokens = normQuote.split(' ').filter((w) => w.length >= 4);
  if (quoteTokens.length === 0) return false;
  const itemTokens = new Set(normItem.split(' ').filter((w) => w.length >= 4));
  let hits = 0;
  for (const qt of quoteTokens) {
    if (itemTokens.has(qt)) hits += 1;
  }
  return hits >= 2 || (quoteTokens.length === 1 && hits === 1 && normItem.length >= 4);
}

export default function PdfPageSlot({
  docId,
  pageNumber,
  pageWidth,
  estimatedHeight,
  shouldRender,
  previewOnly,
  isStreamOnly,
  watermarkText,
  highlightQuote,
  activePdfPage,
  selectionPopup,
  onExplainSelection,
  onPageDimensions,
  registerSlotRef,
}) {
  const [pageUrl, setPageUrl] = useState(null);
  const [layout, setLayout] = useState(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!shouldRender || !docId) {
      setPageUrl(null);
      setLayout(null);
      setLoadError(false);
      return undefined;
    }

    let cancelled = false;
    setLoadError(false);
    setPageUrl(null);
    setLayout(null);

    loadPageObjectUrl(docId, pageNumber, Boolean(previewOnly))
      .then((url) => {
        if (!cancelled) setPageUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setPageUrl(null);
          setLoadError(true);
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
    };
  }, [docId, pageNumber, previewOnly, shouldRender]);

  const showPopupOnThisPage =
    selectionPopup && Number(selectionPopup.pageNumber) === Number(pageNumber);
  const scaleX = layout?.baseWidth ? pageWidth / layout.baseWidth : 1;
  const highlightActive =
    highlightQuote && Number(pageNumber) === Number(activePdfPage || 0);

  return (
    <div
      ref={(el) => registerSlotRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      style={{
        width: `${pageWidth}px`,
        minHeight: shouldRender && pageUrl ? undefined : `${estimatedHeight}px`,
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
            style={{ width: `${pageWidth}px`, height: `${estimatedHeight}px` }}
            className="flex flex-col items-center justify-center bg-white gap-2 text-rose-500 text-xs px-4 text-center"
          >
            <span>Không thể tải trang {pageNumber}</span>
            <span className="text-slate-400">Vui lòng kiểm tra kết nối và thử lại</span>
          </div>
        ) : (
          <div
            style={{ width: `${pageWidth}px`, height: `${estimatedHeight}px` }}
            className="flex flex-col items-center justify-center bg-white gap-2 text-slate-400"
          >
            <Spin size="small" />
            <span className="text-xs">Đang tải trang {pageNumber}...</span>
          </div>
        )
      ) : (
        <div
          style={{ width: `${pageWidth}px`, height: `${estimatedHeight}px` }}
          className="flex flex-col items-center justify-center bg-white/90 text-slate-400 text-xs select-none"
        >
          <span>Trang {pageNumber}</span>
        </div>
      )}

      {/* Transparent selectable text layer aligned over the rendered page image */}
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
              const matched = highlightActive && shouldHighlightTextItem(item.str, highlightQuote);
              return (
                <span
                  key={`${idx}-${item.left}-${item.top}`}
                  data-pdf-text-item="true"
                  style={{
                    position: 'absolute',
                    left: `${item.left}px`,
                    top: `${item.top}px`,
                    width: `${Math.max(1, item.width)}px`,
                    height: `${Math.max(1, item.height)}px`,
                    fontSize: `${Math.max(6, item.fontSize)}px`,
                    lineHeight: 1,
                    fontFamily: 'Arial, "Segoe UI", sans-serif',
                    whiteSpace: 'pre',
                    color: 'transparent',
                    backgroundColor: matched ? 'rgba(250, 204, 21, 0.42)' : 'transparent',
                    borderRadius: matched ? '2px' : undefined,
                    cursor: 'text',
                    userSelect: 'text',
                    WebkitUserSelect: 'text',
                    transform: item.angle ? `rotate(${item.angle}rad)` : undefined,
                    transformOrigin: 'top left',
                    overflow: 'visible',
                  }}
                >
                  {item.str}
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

      {/* STREAM_ONLY Diagonal Live Watermark Overlay */}
      {isStreamOnly && shouldRender && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none select-none overflow-hidden z-20 flex flex-col justify-around"
        >
          {Array.from({ length: 6 }).map((_, rowIdx) => (
            <div
              key={rowIdx}
              className="flex justify-around items-center whitespace-nowrap"
            >
              {Array.from({ length: 3 }).map((__, colIdx) => (
                <span
                  key={colIdx}
                  style={{ transform: 'rotate(-28deg)' }}
                  className="text-slate-800/20 font-semibold text-sm tracking-wide px-6 py-4"
                >
                  {watermarkText}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Floating Selection -> Explain with AI Button */}
      {showPopupOnThisPage && onExplainSelection && (
        <div
          style={{
            top: `${selectionPopup.top}px`,
            left: `${selectionPopup.left}px`,
          }}
          className="absolute z-30 shadow-lg rounded-lg"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {onExplainSelection()}
        </div>
      )}
    </div>
  );
}
