const { z } = require('zod');

const docIdParamsSchema = z.object({
  docId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'docId không hợp lệ'),
});

const reindexBodySchema = z
  .object({
    sync: z.boolean().optional(),
  })
  .optional()
  .default({});

const summarizeChapterSchema = z.object({
  chapterIndex: z.coerce.number().int().min(0),
});

const askSchema = z.object({
  question: z.string().trim().min(2, 'Câu hỏi tối thiểu 2 ký tự').max(1500),
  chapterIndex: z.coerce.number().int().min(0).nullable().optional(),
});

const explainSelectionSchema = z.object({
  selectedText: z.string().trim().min(2, 'Vui lòng chọn đoạn văn bản cần giải thích').max(4000),
  pdfPageNumber: z.coerce.number().int().min(1).default(1),
});

const generateQuizSchema = z.object({
  chapterIndex: z.coerce.number().int().min(0).nullable().optional(),
  count: z.coerce.number().int().min(1).max(15).default(5),
});

const submitQuizSchema = z.object({
  attemptId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'attemptId không hợp lệ'),
  answers: z.array(
    z.union([
      z.number().int().min(0).max(3),
      z.object({
        questionId: z.string().optional(),
        questionIndex: z.number().int().min(0).optional(),
        selectedOptionIndex: z.number().int().min(0).max(3),
      }),
    ])
  ),
});

module.exports = {
  docIdParamsSchema,
  reindexBodySchema,
  summarizeChapterSchema,
  askSchema,
  explainSelectionSchema,
  generateQuizSchema,
  submitQuizSchema,
};
