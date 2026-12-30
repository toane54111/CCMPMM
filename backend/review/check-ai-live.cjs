// Opt-in Gemini test. Only the synthetic text below is sent. No MongoDB or PDF files.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const provider = require('../src/shared/services/aiProvider.service');
const reader = require('../src/modules/m4-rag-ai/rag.service');
const { DigitalDocument, DigitalLoan, DocumentChunk, AiChapterCache, AiReadingSession } = require('../src/models');

test('Gemini integration on synthetic library text', { timeout: 150000 }, async (t) => {
  assert.ok(provider.isGeminiConfigured(), 'Set GEMINI_API_KEY to run this optional test.');
  const chapter = { chapterIndex: 1, title: 'Quản lý tiến trình', pdfPageStart: 7, pdfPageEnd: 7 };
  const doc = { _id: 'sample', title: 'Hệ điều hành', ingestionStatus: 'READY', chapters: [chapter] };
  const content = [
    'Khối điều khiển tiến trình (PCB) lưu trạng thái tiến trình, bộ đếm chương trình và các thanh ghi CPU.',
    'Khi chuyển ngữ cảnh, hệ điều hành lưu trạng thái của tiến trình đang chạy vào PCB của tiến trình đó.',
    'Sau đó, hệ điều hành khôi phục trạng thái của tiến trình kế tiếp từ PCB của nó để tiếp tục thực thi.',
    'Thuật toán Round-Robin cấp cho mỗi tiến trình một khoảng thời gian sử dụng CPU cố định gọi là time quantum.',
  ].join('\n');
  const embedding = await provider.embedTextWithMeta(content);
  console.log('Embedding', embedding.provider, embedding.model, embedding.vector.length);
  assert.equal(embedding.provider, 'gemini', 'Online embeddings unavailable or disabled');
  assert.ok(embedding.vector.length > 0);
  const chunk = { ...chapter, _id: 'sample-page', content, embedding: embedding.vector };
  const opts = { docId: doc._id, user: { _id: 'reader', role: 'READER' } };
  const loan = { borrowedAt: new Date(), expiresAt: new Date(Date.now() + 86400000) };
  t.mock.method(DigitalLoan, 'findOne', filter => ({ lean: async () =>
    filter.userId === opts.user._id && filter.documentId === doc._id && filter.status === 'ACTIVE' ? loan : null }));
  t.mock.method(DigitalDocument,'findById', () => ({ select: () => ({ lean: async () => doc }) }));
  t.mock.method(DocumentChunk,'find', () => ({ sort: () => ({ lean: async () => [chunk] }) }));
  t.mock.method(AiChapterCache,'findOneAndUpdate', (_, update) => ({ lean: async () => update.$set }));
  t.mock.method(AiReadingSession,'findOneAndUpdate', async (_, update) => ({
    quizAttempts: [{ ...update.$push.quizAttempts, _id: 'attempt' }],
  }));
  await t.test('Cites the actual page', async () => {
    const r = await reader.askDocumentQuestion({ ...opts, question: 'PCB lưu những thông tin gì khi chuyển ngữ cảnh?' });
    console.log('Answer', r.aiSource, r.generatedByModel, r.citations.map(c => c.pdfPageNumber));
    assert.equal(r.aiSource, 'gemini');
    assert.ok(r.isAnsweredInBook && r.citations.some(c => c.pdfPageNumber === 7));
    for (const c of r.citations) assert.ok(reader.quoteExistsInSourceText(c.quoteSnippet, content));
  });
  await t.test('Declines price question', async () => {
    const r = await reader.askDocumentQuestion({ ...opts, question: 'CPU giá bao nhiêu tiền?' });
    assert.equal(r.isAnsweredInBook, false);
    assert.deepEqual(r.citations, []);
  });
  await t.test('Chapter summary with references', async () => {
    const r = await reader.summarizeChapter({ ...opts, chapterIndex: 1, force: true });
    console.log('Summary', r.aiSource, r.generatedByModel, r.keyPoints.length, 'fallback', r.usedFallback);
    assert.equal(r.aiSource, 'gemini');
    assert.ok(r.overview && r.keyPoints.some(k => k.pdfPageNumber === 7));
  });
  await t.test('Quiz grounded in the chapter', async () => {
    const r = await reader.generateQuiz({ ...opts, chapterIndex: 1, count: 2 });
    console.log('Quiz', r.aiSource, r.generatedByModel, r.totalQuestions, 'fallback', r.usedFallback);
    assert.equal(r.aiSource, 'gemini');
    assert.ok(r.questions.length && r.questions.every(q => q.sourcePdfPage === 7 && !('correctOptionIndex' in q)));
  });
});
