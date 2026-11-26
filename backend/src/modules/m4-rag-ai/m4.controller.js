const { DigitalDocument, DocumentChunk } = require('../../models');
const { AppError, sendSuccess } = require('../../shared/utils/apiResponse');
const { triggerDocumentIngestion } = require('./ingestion.service');
const ragService = require('./rag.service');

async function reindexDocument(req, res) {
  const { docId } = req.params;
  const sync = req.body?.sync !== undefined ? Boolean(req.body.sync) : true;
  const result = await triggerDocumentIngestion(docId, { sync });
  return sendSuccess(
    res,
    result,
    sync ? 'Đã lập chỉ mục AI hoàn tất' : 'Đã đưa tài liệu vào hàng đợi lập chỉ mục AI'
  );
}

async function getIngestionStatus(req, res) {
  const { docId } = req.params;
  const doc = await DigitalDocument.findById(docId)
    .select('title pageCount chapters ingestionStatus ingestionError updatedAt')
    .lean();
  if (!doc) {
    throw new AppError('Không tìm thấy tài liệu số', 404, 'DOCUMENT_NOT_FOUND');
  }
  const chunksCount = await DocumentChunk.countDocuments({ documentId: doc._id });

  return sendSuccess(res, {
    documentId: String(doc._id),
    title: doc.title,
    ingestionStatus: doc.ingestionStatus,
    ingestionError: doc.ingestionError || '',
    pageCount: doc.pageCount || 0,
    chaptersCount: Array.isArray(doc.chapters) ? doc.chapters.length : 0,
    chapters: doc.chapters || [],
    chunksCount,
    updatedAt: doc.updatedAt,
  });
}

async function summarizeChapter(req, res) {
  const { docId } = req.params;
  const { chapterIndex } = req.body;
  const summary = await ragService.summarizeChapter({ docId, chapterIndex });
  return sendSuccess(
    res,
    summary,
    summary.fromCache ? 'Tải tóm tắt chương từ bộ nhớ đệm' : 'Đã tạo tóm tắt chương'
  );
}

async function askQuestion(req, res) {
  const { docId } = req.params;
  const { question, chapterIndex } = req.body;
  const result = await ragService.askDocumentQuestion({
    userId: req.user._id,
    docId,
    question,
    chapterIndex,
  });
  return sendSuccess(res, result, 'Đã trả lời câu hỏi dựa trên tài liệu');
}

async function explainSelection(req, res) {
  const { docId } = req.params;
  const { selectedText, pdfPageNumber } = req.body;
  const result = await ragService.explainSelection({
    userId: req.user._id,
    docId,
    selectedText,
    pdfPageNumber,
  });
  return sendSuccess(res, result, 'Đã giải thích đoạn văn bản được chọn');
}

async function generateQuiz(req, res) {
  const { docId } = req.params;
  const { chapterIndex, count } = req.body;
  const result = await ragService.generateQuiz({
    userId: req.user._id,
    docId,
    chapterIndex,
    count,
  });
  return sendSuccess(res, result, 'Đã tạo bộ câu hỏi ôn tập', 201);
}

async function submitQuiz(req, res) {
  const { docId } = req.params;
  const { attemptId, answers } = req.body;
  const result = await ragService.submitQuiz({
    userId: req.user._id,
    docId,
    attemptId,
    answers,
  });
  return sendSuccess(res, result, 'Đã chấm điểm bài quiz ôn tập');
}

async function getHistory(req, res) {
  const { docId } = req.params;
  const result = await ragService.getSessionHistory({
    userId: req.user._id,
    docId,
  });
  return sendSuccess(res, result, 'Lịch sử học tập AI');
}

module.exports = {
  reindexDocument,
  getIngestionStatus,
  summarizeChapter,
  askQuestion,
  explainSelection,
  generateQuiz,
  submitQuiz,
  getHistory,
};
