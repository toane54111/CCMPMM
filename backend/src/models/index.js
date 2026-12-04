const User = require('./user.model');
const SystemPolicy = require('./systemPolicy.model');
const BookTitle = require('./bookTitle.model');
const BookCopy = require('./bookCopy.model');
const BookReservation = require('./bookReservation.model');
const LoanTicket = require('./loanTicket.model');
const LoanItem = require('./loanItem.model');
const FineLedger = require('./fineLedger.model');
const StudySpace = require('./studySpace.model');
const ShiftTemplate = require('./shiftTemplate.model');
const SpaceBooking = require('./spaceBooking.model');
const DigitalDocument = require('./digitalDocument.model');
const ReadingProgress = require('./readingProgress.model');
const DocumentChunk = require('./documentChunk.model');
const AiChapterCache = require('./aiChapterCache.model');
const AiReadingSession = require('./aiReadingSession.model');
const SyllabusAnalysis = require('./syllabusAnalysis.model');
const Notification = require('./notification.model');
const AuditLog = require('./auditLog.model');

module.exports = {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  BookReservation,
  LoanTicket,
  LoanItem,
  FineLedger,
  StudySpace,
  ShiftTemplate,
  SpaceBooking,
  DigitalDocument,
  ReadingProgress,
  DocumentChunk,
  AiChapterCache,
  AiReadingSession,
  SyllabusAnalysis,
  Notification,
  AuditLog,
};
