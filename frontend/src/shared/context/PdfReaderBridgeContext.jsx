import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

const PdfReaderBridgeContext = createContext(null);

export function PdfReaderBridgeProvider({ children }) {
  const jumpHandlerRef = useRef(null);
  const [highlightQuote, setHighlightQuote] = useState('');
  const [selectedSnippet, setSelectedSnippet] = useState('');
  const [activePdfPage, setActivePdfPage] = useState(1);

  const registerPdfJumpHandler = useCallback((fn) => {
    jumpHandlerRef.current = typeof fn === 'function' ? fn : null;
    return () => {
      if (jumpHandlerRef.current === fn) {
        jumpHandlerRef.current = null;
      }
    };
  }, []);

  const goToPdfPage = useCallback((pdfPageNumber, quoteSnippet = '') => {
    const pageNum = Math.max(1, Number(pdfPageNumber) || 1);
    setActivePdfPage(pageNum);
    setHighlightQuote(quoteSnippet || '');
    if (typeof jumpHandlerRef.current === 'function') {
      jumpHandlerRef.current(pageNum, quoteSnippet || '');
    }
  }, []);

  const clearSelectedSnippet = useCallback(() => {
    setSelectedSnippet('');
  }, []);

  const clearHighlightQuote = useCallback(() => {
    setHighlightQuote('');
  }, []);

  const value = useMemo(
    () => ({
      activePdfPage,
      highlightQuote,
      setHighlightQuote,
      clearHighlightQuote,
      selectedSnippet,
      setSelectedSnippet,
      clearSelectedSnippet,
      registerPdfJumpHandler,
      goToPdfPage,
    }),
    [
      activePdfPage,
      highlightQuote,
      clearHighlightQuote,
      selectedSnippet,
      clearSelectedSnippet,
      registerPdfJumpHandler,
      goToPdfPage,
    ]
  );

  return (
    <PdfReaderBridgeContext.Provider value={value}>
      {children}
    </PdfReaderBridgeContext.Provider>
  );
}

export function usePdfReaderBridge() {
  const ctx = useContext(PdfReaderBridgeContext);
  if (!ctx) {
    throw new Error('usePdfReaderBridge must be used inside PdfReaderBridgeProvider');
  }
  return ctx;
}

export default PdfReaderBridgeContext;
