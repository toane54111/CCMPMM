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
  force: z.boolean().optional().default(false),
});

const explanationLevelEnum = z.enum(['BASIC', 'INTERMEDIATE', 'ADVANCED']);

const askSchema = z.object({
  question: z.string().trim().min(2, 'Câu hỏi tối thiểu 2 ký tự').max(1500),
  chapterIndex: z.coerce.number().int().min(0).nullable().optional(),
  level: explanationLevelEnum.optional().default('INTERMEDIATE'),
});

const explainSelectionSchema = z.object({
  selectedText: z.string().trim().min(2, 'Vui lòng chọn đoạn văn bản cần giải thích').max(500)
    .refine(text => text.split(/\s+/).length <= 80, 'Chọn tối đa 80 từ trên một trang').optional(),
  wordRange: z.object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  }).refine(({ start, end }) => end >= start && end - start < 80, 'Chọn tối đa 80 từ trên một trang').optional(),
  pdfPageNumber: z.coerce.number().int().min(1).default(1),
  level: explanationLevelEnum.optional().default('INTERMEDIATE'),
}).refine(data => Boolean(data.wordRange) !== Boolean(data.selectedText), 'Vui lòng chọn một đoạn cần giải thích');

const feedbackSchema = z
  .object({
    messageId: z.string().trim().optional(),
    messageIndex: z.coerce.number().int().min(0).optional(),
    rating: z.enum(['UP', 'DOWN']),
    issueType: z
      .enum(['WRONG_CITATION', 'INCOMPLETE', 'INACCURATE', 'OTHER'])
      .nullable()
      .optional(),
    comment: z.string().trim().max(500).optional().default(''),
  })
  .refine((v) => Boolean(v.messageId) || v.messageIndex !== undefined, {
    message: 'Thiếu thông tin tin nhắn cần phản hồi',
  });

const flashcardsSchema = z.object({
  chapterIndex: z.coerce.number().int().min(0).nullable().optional(),
  count: z.coerce.number().int().min(2).max(15).default(6),
});

const compareDocsSchema = z.object({
  documentIds: z
    .array(z.string().regex(/^[a-fA-F0-9]{24}$/, 'documentId không hợp lệ'))
    .min(2, 'Chọn ít nhất 2 tài liệu để đối chiếu')
    .max(4, 'Tối đa 4 tài liệu mỗi lần đối chiếu'),
  topic: z.string().trim().min(2, 'Vui lòng nhập chủ đề cần đối chiếu').max(500),
});

const generateQuizSchema = z.object({
  chapterIndex: z.coerce.number().int().min(0).nullable().optional(),
  count: z.coerce.number().int().min(1).max(15).default(5),
  basedOnChat: z.boolean().optional().default(false),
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
  feedbackSchema,
  flashcardsSchema,
  compareDocsSchema,
  generateQuizSchema,
  submitQuizSchema,
};
