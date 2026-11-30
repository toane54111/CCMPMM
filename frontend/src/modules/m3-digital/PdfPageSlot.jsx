import React from 'react';
import { Page } from 'react-pdf';
import { Spin } from 'antd';

/**
 * Renders a single PDF page slot inside the continuous or single-page viewer.
 * Pages outside the active render window display an accurately sized placeholder
 * so scrolling stays smooth even for 500+ page Open Access textbooks.
 */
export default function PdfPageSlot({
  pageNumber,
  pageWidth,
  estimatedHeight,
  shouldRender,
  isStreamOnly,
  watermarkText,
  selectionPopup,
  onExplainSelection,
  onPageLoadSuccess,
  customTextRenderer,
  onRenderTextLayerSuccess,
  registerSlotRef,
}) {
  const showPopupOnThisPage =
    selectionPopup && Number(selectionPopup.pageNumber) === Number(pageNumber);

  return (
    <div
      ref={(el) => registerSlotRef(pageNumber, el)}
      data-pdf-page={pageNumber}
      style={{
        width: `${pageWidth}px`,
        minHeight: `${estimatedHeight}px`,
      }}
      className="smartlib-pdf-page relative mx-auto bg-white shadow-md rounded-sm overflow-hidden select-text border border-slate-200/80"
    >
      {shouldRender ? (
        <Page
          pageNumber={pageNumber}
          width={pageWidth}
          renderTextLayer
          renderAnnotationLayer
          customTextRenderer={customTextRenderer}
          onLoadSuccess={onPageLoadSuccess}
          onRenderTextLayerSuccess={onRenderTextLayerSuccess}
          loading={
            <div
              style={{ width: `${pageWidth}px`, height: `${estimatedHeight}px` }}
              className="flex flex-col items-center justify-center bg-white gap-2 text-slate-400"
            >
              <Spin size="small" />
              <span className="text-xs">Đang tải trang {pageNumber}...</span>
            </div>
          }
        />
      ) : (
        <div
          style={{ width: `${pageWidth}px`, height: `${estimatedHeight}px` }}
          className="flex flex-col items-center justify-center bg-white/90 text-slate-400 text-xs select-none"
        >
          <span>Trang {pageNumber}</span>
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
      {showPopupOnThisPage && (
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

