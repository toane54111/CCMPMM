const User = require('./user.model');
const SystemPolicy = require('./systemPolicy.model');
const BookTitle = require('./bookTitle.model');
const BookCopy = require('./bookCopy.model');
const LoanTicket = require('./loanTicket.model');
const LoanItem = require('./loanItem.model');
const FineLedger = require('./fineLedger.model');
const DigitalDocument = require('./digitalDocument.model');
const DigitalLoan = require('./digitalLoan.model');
const ReadingProgress = require('./readingProgress.model');
const DocumentChunk = require('./documentChunk.model');
const AiChapterCache = require('./aiChapterCache.model');
const AiReadingSession = require('./aiReadingSession.model');
const SyllabusAnalysis = require('./syllabusAnalysis.model');
const Notification = require('./notification.model');
const AuditLog = require('./auditLog.model');
const ShelfItem = require('./shelfItem.model');
const Review = require('./review.model');
const SupportTicket = require('./supportTicket.model');

module.exports = {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  DigitalDocument,
  DigitalLoan,
  ReadingProgress,
  DocumentChunk,
  AiChapterCache,
  AiReadingSession,
  SyllabusAnalysis,
  Notification,
  AuditLog,
  ShelfItem,
  Review,
  SupportTicket,
};
