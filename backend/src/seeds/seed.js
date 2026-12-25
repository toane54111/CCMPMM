const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const env = require('../config/env');
const { connectDB, disconnectDB, ensureDefaultPolicy } = require('../config/db');
const {
  User,
  SystemPolicy,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  DigitalDocument,
  ReadingProgress,
  DocumentChunk,
  AiReadingSession,
  SyllabusAnalysis,
  Notification,
  AuditLog,
  ShelfItem,
  Review,
  SupportTicket,
} = require('../models');
const { embedText } = require('../shared/services/aiProvider.service');
const { formatLocalDate } = require('../shared/utils/datePolicy');
const { seedUteExpansion } = require('./uteExpansion.seed');

let triggerDocumentIngestion = null;
try {
  ({ triggerDocumentIngestion } = require('../modules/m4-rag-ai'));
} catch (_err) {
  triggerDocumentIngestion = null;
}

/**
 * Convert text to WinAnsi-safe ASCII so pdf-lib StandardFonts never fail on Unicode glyphs.
 */
function toWinAnsiSafe(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\n]/g, ' ');
}

function wrapTextToLines(text, maxChars = 78) {
  const safe = toWinAnsiSafe(text);
  const words = safe.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > maxChars) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function generateStructuredPdf(filePath, spec) {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pdfDoc.setTitle(toWinAnsiSafe(spec.title));
  pdfDoc.setAuthor(toWinAnsiSafe((spec.authors || []).join(', ')));

  for (const pageSpec of spec.pages) {
    const page = pdfDoc.addPage([595, 842]);
    const { height } = page.getSize();

    // Header
    page.drawText(toWinAnsiSafe(spec.headerLabel || spec.title).slice(0, 72), {
      x: 52,
      y: height - 38,
      size: 9,
      font: fontRegular,
      color: rgb(0.45, 0.48, 0.55),
    });

    let cursorY = height - 74;

    if (pageSpec.heading) {
      const headingLines = wrapTextToLines(pageSpec.heading, 56);
      for (const hLine of headingLines) {
        page.drawText(hLine, {
          x: 52,
          y: cursorY,
          size: 16,
          font: fontBold,
          color: rgb(0.12, 0.16, 0.28),
        });
        cursorY -= 22;
      }
      cursorY -= 8;
    }

    if (pageSpec.subheading) {
      const subLines = wrapTextToLines(pageSpec.subheading, 68);
      for (const sLine of subLines) {
        page.drawText(sLine, {
          x: 52,
          y: cursorY,
          size: 12,
          font: fontBold,
          color: rgb(0.24, 0.28, 0.45),
        });
        cursorY -= 18;
      }
      cursorY -= 6;
    }

    for (const para of pageSpec.paragraphs || []) {
      const lines = wrapTextToLines(para, 82);
      for (const line of lines) {
        if (cursorY < 75) break;
        page.drawText(line, {
          x: 52,
          y: cursorY,
          size: 10.5,
          font: fontRegular,
          color: rgb(0.15, 0.17, 0.22),
        });
        cursorY -= 15;
      }
      cursorY -= 8;
    }

    // Footer with explicit Page label in bottom 14% for M4 printedPageLabel detector
    if (pageSpec.footerLabel) {
      page.drawText(toWinAnsiSafe(pageSpec.footerLabel), {
        x: 265,
        y: 36,
        size: 10,
        font: fontRegular,
        color: rgb(0.35, 0.38, 0.45),
      });
    }
  }

  const pdfBytes = await pdfDoc.save();
  await fs.promises.writeFile(filePath, pdfBytes);
  const sha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');

  return {
    fileSizeBytes: pdfBytes.length,
    fileHashSha256: sha256,
    pageCount: spec.pages.length,
  };
}

function buildPdfSpecs() {
  // Document 1: 6 front-matter pages (i..vi) + 6 printed pages (1..6) => Printed Page 1 = pdfPageNumber 7
  const doc1 = {
    key: 'os-architecture-standard.pdf',
    title: 'Giáo trình Hệ Điều Hành & Kiến trúc Máy tính — Luận văn/Tài liệu Chuẩn',
    authors: ['PGS.TS. Nguyễn Văn An', 'TS. Trần Minh Khoa'],
    docType: 'TEXTBOOK',
    category: 'Công nghệ Thông tin',
    publishYear: 2025,
    accessLevel: 'STREAM_ONLY',
    previewPageLimit: 10,
    keywords: ['Hệ điều hành', 'Operating Systems', 'CPU Scheduling', 'Deadlock', 'Two-Phase Locking', 'Virtual Memory'],
    description:
      'Giáo trình chuẩn về Kiến trúc Hệ điều hành hiện đại: Quản lý tiến trình, Lập lịch CPU, Đồng bộ hóa, Deadlock, Two-Phase Locking (2PL) và Bộ nhớ ảo.',
    linkedBookIsbn: '9786040001016',
    headerLabel: 'SmartLib Academic Textbook - Operating Systems & Architecture',
    pages: [
      {
        footerLabel: 'Page i',
        heading: 'GIAO TRINH HE DIEU HANH & KIEN TRUC MAY TINH',
        subheading: 'Tai lieu Chuan - Khoa Cong nghe Thong tin (2025)',
        paragraphs: [
          'Tac gia: PGS.TS. Nguyen Van An, TS. Tran Minh Khoa.',
          'Nha xuat ban Dai hoc Quoc gia. Ma ISBN: 9786040001016.',
          'Tai lieu nay duoc bien soan cho sinh vien dai hoc va hoc vien cao hoc nganh Cong nghe Thong tin va Ky thuat Phan mem.',
        ],
      },
      {
        footerLabel: 'Page ii',
        heading: 'Loi Cam On (Acknowledgments)',
        paragraphs: [
          'Nhom tac gia xin tran trong cam on Hoi dong Khoa hoc Khoa Cong nghe Thong tin da dong gop nhieu y kien quy bau de hoan thien giao trinh nay.',
          'Chung toi cung cam on cac thay co giang day mon He dieu hanh va Kien truc may tinh da thu nghiem bo bai tap va tinh huong thuc te.',
        ],
      },
      {
        footerLabel: 'Page iii',
        heading: 'Tom Tat Noi Dung (Abstract)',
        paragraphs: [
          'Giao trinh trinh bay co he thong cac nguyen ly cot loi cua he dieu hanh hien dai: mo hinh tien trinh va luong, thuat toan lap lich CPU, bai toan dong bo hoa va phong tranh Deadlock, giao thuc khoa hai pha Two-Phase Locking (2PL) va quan ly bo nho ao.',
          'Chu y danh so trang: Cac trang dau su dung chu so La Ma (i - vi). Noi dung chinh bat dau tu Trang in so 1 (tuong ung trang PDF thu 7).',
        ],
      },
      {
        footerLabel: 'Page iv',
        heading: 'Muc Luc (Table of Contents)',
        paragraphs: [
          'Loi cam on & Tom tat .................................................. ii',
          'Chuong 1: Quan ly Tien trinh va Lap lich CPU ........................... 1',
          'Chuong 2: Dong bo hoa, Deadlock va Two-Phase Locking ................... 3',
          'Chuong 3: Quan ly Bo nho Ao va Thay the Trang .......................... 5',
        ],
      },
      {
        footerLabel: 'Page v',
        heading: 'Danh Muc Hinh Ve & Bang Bieu',
        paragraphs: [
          'Hinh 1.1: Vong doi chuyen trang thai cua tien trinh (New, Ready, Running, Waiting, Terminated).',
          'Hinh 2.1: Do thi cap phat tai nguyen (Resource Allocation Graph) phat hien chu trinh Deadlock.',
          'Hinh 2.2: Hai pha mo rong (Growing) va thu hep (Shrinking) cua giao thuc Two-Phase Locking (2PL).',
          'Hinh 3.1: Co che anh xa dia chi ao qua Bang trang (Page Table) va bo nho dem TLB.',
        ],
      },
      {
        footerLabel: 'Page vi',
        heading: 'Ky Hieu va Thuat Ngu Chuyen Nganh',
        paragraphs: [
          'PCB: Process Control Block - Khoi kiem soat tien trinh.',
          'CPU Burst & I/O Burst: Chu ky thuc thi tinh toan va vao/ra.',
          '2PL: Two-Phase Locking - Giao thuc khoa hai pha dam bao tinh tuan tu hoa (Serializability).',
          'TLB: Translation Lookaside Buffer - Bo nho cache tang toc dich dia chi.',
        ],
      },
      // Printed Page 1 = PDF Page 7
      {
        footerLabel: 'Page 1',
        heading: 'Chapter 1: Quan ly Tien trinh va Lap lich CPU (CPU Scheduling)',
        subheading: '1.1 Tien trinh, Luong va Process Control Block (PCB)',
        paragraphs: [
          'Mot tien trinh (Process) la mot chuong trinh dang duoc thuc thi trong he dieu hanh. Moi tien trinh duoc dai dien boi mot khoi PCB luu trang thai, bo dem chuong trinh (Program Counter), thanh ghi CPU va thong tin quan ly bo nho.',
          'Luong (Thread) la don vi thuc thi co ban nhe nhat ben trong tien trinh, chia se khong gian dia chi ma lenh va du lieu nhung co ngan xep (Stack) va thanh ghi rieng.',
          'Viec chuyen ngu canh (Context Switch) giua cac tien trinh doi hoi luu trang thai PCB hien tai va nap trang thai PCB cua tien trinh ke tiep, tao ra chi phi thoi gian he thong (overhead).',
        ],
      },
      // Printed Page 2 = PDF Page 8
      {
        footerLabel: 'Page 2',
        heading: '1.2 Cac Thuat Toan Lap Lich CPU (CPU Scheduling Algorithms)',
        paragraphs: [
          'First-Come First-Served (FCFS): Tien trinh nao vao hang doi Ready truoc duoc cap CPU truoc. Thuat toan don gian nhung de gap hieu ung doan tau (Convoy Effect) khi tien trinh dai chay truoc tien trinh ngan.',
          'Shortest Job First (SJF): Uu tien tien trinh co thoi gian CPU burst tiep theo nho nhat, giup toi thieu hoa thoi gian cho trung binh (Average Waiting Time).',
          'Round-Robin (RR): Moi tien trinh nhan mot luong thoi gian co dinh goi la time quantum q (thuong 10-100ms). Het quantum, tien trinh bi ngat va dua ve cuoi hang doi Ready, dam bao tinh cong bang cho he thong tuong tac.',
          'Multilevel Feedback Queue (MLFQ): Cho phep tien trinh di chuyen giua cac hang doi uu tien khac nhau dua tren hanh vi su dung CPU va I/O.',
        ],
      },
      // Printed Page 3 = PDF Page 9
      {
        footerLabel: 'Page 3',
        heading: 'Chapter 2: Dong bo hoa, Deadlock va Two-Phase Locking',
        subheading: '2.1 Giao thuc Two-Phase Locking (2PL) trong Dong bo Giao dich',
        paragraphs: [
          'Two-Phase Locking (2PL) la giao thuc kiem soat dong thoi kinh dien nham dam bao tinh tuan tu hoa xung dot (Conflict Serializability) khi nhieu tien trinh hoac giao dich cung truy cap tai nguyen dung chung.',
          'Giao thuc Two-Phase Locking chia vong doi giu khoa cua mot giao dich thanh dung 2 pha tach biet:',
          '1) Pha Mo rong (Growing Phase): Giao dich duoc phep xin cap them khoa (Shared Lock hoac Exclusive Lock) nhung tuyet doi khong duoc phep giai phong bat ky khoa nao.',
          '2) Pha Thu hep (Shrinking Phase): Giao dich chi duoc phep giai phong khoa va khong duoc phep xin cap bat ky khoa moi nao nua. Diem ket thuc pha mo rong duoc goi la Lock Point.',
          'Bien the Strict 2PL giu tat ca cac khoa doc quyen (Exclusive Locks) cho den khi giao dich Commit hoac Abort nham ngan chan hien tuong doc du lieu ban (Dirty Read) va Cascading Rollback.',
        ],
      },
      // Printed Page 4 = PDF Page 10
      {
        footerLabel: 'Page 4',
        heading: '2.2 Deadlock: 4 Dieu kien Coffman va Phong tranh',
        paragraphs: [
          'Deadlock (be tac) xay ra khi mot tap hop cac tien trinh bi treo vinh vien vi moi tien trinh deu dang giu mot tai nguyen va cho doi tai nguyen khac dang bi tien trinh trong tap hop do giu.',
          '4 dieu kien Coffman can va du de xay ra Deadlock gom: (1) Mutual Exclusion (Loai tru lan nhau), (2) Hold and Wait (Giu va cho doi), (3) No Preemption (Khong thu hoi cuong che), (4) Circular Wait (Cho doi vong tron).',
          'Thuat toan Banker (Banker Algorithm) cua Dijkstra su dung kiem tra trang thai an toan (Safe State) truoc khi cap phat tai nguyen de tranh Deadlock. Ngoai ra, he thong co the phat hien chu trinh tren Wait-For Graph va thu hoi khoa.',
        ],
      },
      // Printed Page 5 = PDF Page 11
      {
        footerLabel: 'Page 5',
        heading: 'Chapter 3: Quan ly Bo nho Ao (Virtual Memory)',
        subheading: '3.1 Co che Phan trang (Paging) va Demand Paging',
        paragraphs: [
          'Bo nho ao (Virtual Memory) tach biet khong gian dia chi logic ma lap trinh vien nhin thay khoi bo nho vat ly RAM thuc te, cho phep chay cac chuong trinh lon hon dung luong RAM.',
          'Demand Paging chi nap mot trang (Page) vao khung trang (Frame) trong RAM khi chuong trinh thuc su truy cap toi trang do. Neu trang chua co trong RAM, MMU phat sinh ngat Page Fault de he dieu hanh doc trang tu dia vao RAM.',
          'Bo nho dem TLB (Translation Lookaside Buffer) la cache phan cung toc do cao giup giam thoi gian dich dia chi ao sang dia chi vat ly.',
        ],
      },
      // Printed Page 6 = PDF Page 12
      {
        footerLabel: 'Page 6',
        heading: '3.2 Thuat toan Thay the Trang va Hien tuong Thrashing',
        paragraphs: [
          'Khi xay ra Page Fault ma RAM khong con khung trang trong, he dieu hanh phai chon mot Victim Frame de thay the:',
          '- FIFO (First-In First-Out): Thay trang duoc nap vao lau nhat. Nhuoc diem la co the gap nghich ly Belady Anomaly (tang so khung trang nhung lai tang so Page Fault).',
          '- LRU (Least Recently Used): Thay trang it duoc su dung gan day nhat, xap xi tot thuat toan toi uu Optimal (OPT) nho nguyen ly cuc bo thoi gian (Temporal Locality).',
          'Thrashing xay ra khi he thong danh qua nhieu thoi gian de hoan doi trang (paging) giua RAM va dia hon la thuc thi lenh CPU, khien hieu nang giam manh. Mo hinh Working-Set giup xac dinh so khung trang toi thieu can cap cho moi tien trinh.',
        ],
      },
    ],
  };

  const doc2 = {
    key: 'modern-software-engineering.pdf',
    title: 'Giáo trình Công nghệ Phần mềm Mới & Kiến trúc Microservices',
    authors: ['PGS.TS. Lê Hoàng Nam', 'ThS. Phạm Quốc Bảo'],
    docType: 'TEXTBOOK',
    category: 'Kỹ thuật Phần mềm',
    publishYear: 2025,
    accessLevel: 'STREAM_ONLY',
    previewPageLimit: 10,
    keywords: ['Công nghệ phần mềm', 'Agile', 'Scrum', 'Microservices', 'Clean Architecture', 'CI/CD', 'Design Patterns'],
    description:
      'Giáo trình Công nghệ Phần mềm hiện đại: Quy trình Agile/Scrum, Clean Architecture, Domain-Driven Design, Microservices và Kiểm thử tự động.',
    linkedBookIsbn: '9786040002020',
    headerLabel: 'SmartLib Software Engineering - Modern Architecture & Agile',
    pages: [
      {
        footerLabel: 'Page 1',
        heading: 'Chapter 1: Quy trinh Phat trien Phan mem Agile & Scrum',
        paragraphs: [
          'Agile dat trong tam vao su thich ung nhanh voi thay doi yeu cau, giao san pham theo tung phan gia tri nho qua cac Sprint ngan tu 1 den 4 tuan.',
          'Trong Scrum, ba vai tro cot loi gom Product Owner (quan ly Product Backlog), Scrum Master (go bo tro ngai va dam bao quy trinh), va Development Team (tu to chuc thuc hien Sprint Backlog).',
        ],
      },
      {
        footerLabel: 'Page 2',
        heading: '1.2 User Story, Definition of Done va Velocity',
        paragraphs: [
          'User Story thuong viet theo mau: "La [vai tro], toi muon [tinh nang], de dat duoc [gia tri]" kem theo Acceptance Criteria ro rang.',
          'Definition of Done (DoD) bao gom ma nguon da duoc review, pass unit test, integration test va khong con loi nghiem trong truoc khi tich hop.',
        ],
      },
      {
        footerLabel: 'Page 3',
        heading: 'Chapter 2: Clean Architecture & Nguyen ly SOLID',
        paragraphs: [
          '5 nguyen ly SOLID gom: Single Responsibility (SRP), Open/Closed (OCP), Liskov Substitution (LSP), Interface Segregation (ISP), va Dependency Inversion (DIP).',
          'Clean Architecture to chuc he thong thanh cac vong dong tam: Entities o trung tam, Use Cases (Application Business Rules), Interface Adapters va Frameworks/Drivers o ngoai cung.',
        ],
      },
      {
        footerLabel: 'Page 4',
        heading: '2.2 Domain-Driven Design (DDD) va Bounded Context',
        paragraphs: [
          'Bounded Context giup tach biet mo hinh mien cua tung phan he doc lap (vi du: Quan ly Muon tra, Dat cho Khong gian, Kho Tai lieu so) tranh xung dot ngu nghia.',
          'Moi phan he giao tiep voi nhau qua hop dong Service ro rang hoac Domain Events, giam su phu thuoc chat (Tight Coupling).',
        ],
      },
      {
        footerLabel: 'Page 5',
        heading: 'Chapter 3: Kien truc Microservices, API Gateway & CI/CD',
        paragraphs: [
          'Kien truc Microservices chia ung dung thanh cac dich vu nho doc lap trien khai, moi dich vu so huu co so du lieu rieng (Database per Service).',
          'API Gateway dong vai tro diem vao duy nhat xu ly xac thuc JWT, Rate Limiting va dinh tuyen yeu cau.',
        ],
      },
      {
        footerLabel: 'Page 6',
        heading: '3.2 Kiem thu Tu dong & Quan sat He thong (Observability)',
        paragraphs: [
          'Kim tu thap kiem thu (Testing Pyramid) uu tien Unit Test nhanh o day, Integration Test o giua va End-to-End Test o dinh.',
          'Observability gom 3 tru cot: Structured Logging, Metrics (Prometheus/Grafana) va Distributed Tracing (OpenTelemetry).',
        ],
      },
    ],
  };

  const doc3 = {
    key: 'distributed-databases.pdf',
    title: 'Cơ sở Dữ liệu Phân tán & Giao dịch ACID',
    authors: ['TS. Đặng Minh Tuấn'],
    docType: 'TEXTBOOK',
    category: 'Cơ sở Dữ liệu',
    publishYear: 2024,
    accessLevel: 'PUBLIC_PREVIEW',
    previewPageLimit: 4,
    keywords: ['Cơ sở dữ liệu', 'Distributed Database', 'ACID', 'CAP Theorem', 'Replication', 'Sharding', 'MongoDB'],
    description:
      'Tài liệu chuyên sâu về Cơ sở dữ liệu phân tán: Định lý CAP, Phân mảnh Sharding, Nhân bản Replica Set, Giao dịch ACID và Tối ưu truy vấn.',
    linkedBookIsbn: '9786040003034',
    headerLabel: 'SmartLib Distributed Systems - Databases & ACID',
    pages: [
      {
        footerLabel: 'Page 1',
        heading: 'Chapter 1: Tong quan Co so Du lieu Phan tan & Dinh ly CAP',
        paragraphs: [
          'Co so du lieu phan tan luu tru du lieu tren nhieu nut mang (nodes) nham tang kha nang chiu loi (Fault Tolerance) va mo rong ngang (Horizontal Scaling).',
          'Dinh ly CAP (Brewer) khang dinh khi xay ra phan vung mang (Partition Tolerance - P), he thong chi co the dam bao hoac Nhat quan manh (Consistency - C) hoac San sang cao (Availability - A).',
        ],
      },
      {
        footerLabel: 'Page 2',
        heading: '1.2 Mo hinh Nhat quan Cuoi cung (Eventual Consistency)',
        paragraphs: [
          'PACELC mo rong dinh ly CAP: Ngay ca khi mang khong bi chia cat (Else), he thong van phai danh doi giua Do tre (Latency) va Tinh nhat quan (Consistency).',
        ],
      },
      {
        footerLabel: 'Page 3',
        heading: 'Chapter 2: Giao dich ACID & Kiem soat Dong thoi',
        paragraphs: [
          'ACID dai dien cho 4 thuoc tinh: Atomicity (Nguyen tu), Consistency (Nhat quan), Isolation (Co lap), va Durability (Ben vung).',
          'Khi khong su dung Multi-Document Transaction, ky thuat Atomic Compare-And-Set (findOneAndUpdate kem dieu kien) va Unique Partial Index giup ngan chan Race Condition ngay tai tang Storage Engine.',
        ],
      },
      {
        footerLabel: 'Page 4',
        heading: '2.2 Two-Phase Commit (2PC) va Saga Pattern',
        paragraphs: [
          'Two-Phase Commit gom pha Prepare va pha Commit nham dong bo giao dich tren nhieu nut, nhung co the bi block neu Coordinator gap su co.',
          'Saga Pattern thay the 2PC bang chuoi giao dich cuc bo kem hanh dong bu tru (Compensating Actions) khi co buoc that bai.',
        ],
      },
      {
        footerLabel: 'Page 5',
        heading: 'Chapter 3: Sharding, Indexing & Toi uu Truy van',
        paragraphs: [
          'Sharding phan chia bang/collection theo Shard Key (Hash-based hoac Range-based). Chon Shard Key khong tot se gay hien tuong Hotspot.',
          'Partial Index chi danh chi muc tren tap con ban ghi thoa man dieu kien filter, giup giam dung luong chi muc va khoa trang thai hieu qua.',
        ],
      },
      {
        footerLabel: 'Page 6',
        heading: '3.2 Replica Set va Co che Bau chon Primary (Raft/Election)',
        paragraphs: [
          'Trong Replica Set, nut Primary nhan thao tac ghi va dong bo Oplog sang cac nut Secondary. Neu Primary sap, cac nut Secondary bau chon Primary moi trong vai giay.',
        ],
      },
    ],
  };

  const doc4 = {
    key: 'ai-rag-systems.pdf',
    title: 'Trí tuệ Nhân tạo & Kiến trúc RAG Trích dẫn Trang',
    authors: ['TS. Nguyễn Thị Mai Lan', 'ThS. Hoàng Anh Vũ'],
    docType: 'LECTURE_NOTES',
    category: 'Trí tuệ Nhân tạo',
    publishYear: 2026,
    accessLevel: 'STREAM_ONLY',
    previewPageLimit: 10,
    keywords: ['Trí tuệ nhân tạo', 'AI', 'RAG', 'Embedding', 'Vector Search', 'BM25', 'RRF', 'LLM'],
    description:
      'Bài giảng thực chiến về Large Language Models, Embedding Vector, Hybrid Search (Cosine + BM25 RRF) và chống ảo giác (Anti-Hallucination) trong RAG.',
    linkedBookIsbn: '9786040004048',
    headerLabel: 'SmartLib AI Series - Retrieval-Augmented Generation (RAG)',
    pages: [
      {
        footerLabel: 'Page 1',
        heading: 'Chapter 1: Nen tang LLM & Vector Embedding',
        paragraphs: [
          'Mo hinh ngon ngu lon (LLM) su dung kien truc Transformer voi co che Self-Attention de hieu ngu canh dai va sinh van ban co cau truc.',
          'Vector Embedding anh xa doan van ban thanh vector so thuc nhieu chieu sao cho cac van ban co ngu nghia gan nhau se co Cosine Similarity cao.',
        ],
      },
      {
        footerLabel: 'Page 2',
        heading: '1.2 Thach thuc Ao giac (Hallucination) trong LLM',
        paragraphs: [
          'LLM thuan tuy co xu huong bia dat thong tin hoac trich dan sai so trang khi khong duoc neo vao nguon tai lieu goc. Retrieval-Augmented Generation (RAG) giai quyet van de nay.',
        ],
      },
      {
        footerLabel: 'Page 3',
        heading: 'Chapter 2: Hybrid Search (Cosine + BM25) & Reciprocal Rank Fusion',
        paragraphs: [
          'Tim kiem ngu nghia (Dense Vector Cosine) manh ve dong nghia nhung co the bo sot thuat ngu chinh xac hoac ma so. Nguoc lai, BM25 / Keyword manh ve khop tu khoa chinh xac.',
          'Reciprocal Rank Fusion (RRF) ket hop thu hang tu hai bo truy xuat theo cong thuc score = sum(1 / (k + rank_i)) voi k = 60, cho ket qua truy xuat on dinh vuot tro.',
        ],
      },
      {
        footerLabel: 'Page 4',
        heading: '2.2 Page-Aware Chunking va Xu ly Lechsotrang PDF',
        paragraphs: [
          'Tai lieu hoc thuat thuong co cac trang bia va muc luc danh so La Ma (i, ii, iii...) truoc trang in so 1. Pipeline bocsach can gan cung pdfPageNumber vat ly 1-based cho moi Chunk de nguoi doc nhay dung trang PDF.',
        ],
      },
      {
        footerLabel: 'Page 5',
        heading: 'Chapter 3: Kiem soat Chat luong & Post-Validation RAG',
        paragraphs: [
          'Backend bat buoc chay Post-Validation: kiem tra moi trich dan pdfPageNumber ma LLM tra ve phai nam trong tap trang cac chunks thuc te da truy xuat duoc tu Database.',
          'Neu cau hoi nam ngoai pham vi giao trinh, he thong buoc isAnsweredInBook = false va tu choi tra loi lich su.',
        ],
      },
    ],
  };

  return [doc1, doc2, doc3, doc4];
}

function buildBookCatalogSeed() {
  // 36 realistic university titles across 6 categories
  const books = [
    // --- Công nghệ Thông tin (6) ---
    {
      isbn: '9786040001016',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9786040001016.jpg',
      title: 'Giáo trình Hệ Điều Hành & Kiến trúc Máy tính — Luận văn/Tài liệu Chuẩn',
      authors: ['PGS.TS. Nguyễn Văn An', 'TS. Trần Minh Khoa'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2025,
      category: 'Công nghệ Thông tin',
      keywords: ['Hệ điều hành', 'Operating Systems', 'CPU Scheduling', 'Deadlock', 'Two-Phase Locking', 'Virtual Memory', 'Luận văn'],
      description: 'Giáo trình chuẩn môn Hệ điều hành & Kiến trúc máy tính: Tiến trình, Lập lịch CPU, Đồng bộ hóa Two-Phase Locking, Deadlock và Bộ nhớ ảo.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A1', shelf: 'Ngăn 1' },
      copyCount: 2,
      forceZeroAvailable: true, // Intentionally 0 available for M5 Out-of-Stock + PDF + Substitute demo!
      borrowCount: 48,
      demandMissCount: 6,
      price: 185000,
    },
    {
      isbn: '9780133591620',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9780133591620.jpg',
      title: 'Operating System Concepts (Silberschatz)',
      authors: ['Abraham Silberschatz', 'Peter B. Galvin', 'Greg Gagne'],
      publisher: 'Wiley',
      publishYear: 2023,
      category: 'Công nghệ Thông tin',
      keywords: ['Operating Systems', 'Hệ điều hành', 'Process', 'Thread', 'CPU Scheduling', 'Deadlock', 'Memory Management'],
      description: 'Sách kinh điển về nguyên lý Hệ điều hành: Tiến trình, luồng, lập lịch CPU, đồng bộ và quản lý bộ nhớ ảo.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A1', shelf: 'Ngăn 2' },
      copyCount: 3,
      hasReferenceOnly: true,
      borrowCount: 42,
      price: 260000,
    },
    {
      isbn: '9780133594140',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9780133594140.jpg',
      title: 'Modern Operating Systems — Nguyên lý Hệ điều hành Hiện đại',
      authors: ['Andrew S. Tanenbaum', 'Herbert Bos'],
      publisher: 'Pearson',
      publishYear: 2024,
      category: 'Công nghệ Thông tin',
      keywords: ['Modern Operating Systems', 'Hệ điều hành', 'Virtual Memory', 'File Systems', 'Deadlock', 'Synchronization'],
      description: 'Phân tích sâu kiến trúc nhân hệ điều hành Unix/Linux, quản lý bộ nhớ ảo, hệ thống tệp và đồng bộ đa nhân.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A1', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 31,
      price: 240000,
    },
    {
      isbn: '9786040001047',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9786040001047.jpg',
      title: 'Kiến trúc Máy tính & Hợp ngữ x86/ARM',
      authors: ['TS. Phạm Văn Hùng'],
      publisher: 'NXB Bách Khoa',
      publishYear: 2023,
      category: 'Công nghệ Thông tin',
      keywords: ['Kiến trúc máy tính', 'RISC-V', 'Pipeline', 'Cache', 'CPU'],
      description: 'Tập lệnh, đường ống Pipeline, bộ nhớ Cache đa cấp và tối ưu kiến trúc vi xử lý hiện đại.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A2', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 22,
      price: 145000,
    },
    {
      isbn: '9780262046305',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9780262046305.jpg',
      title: 'Introduction to Algorithms (CLRS)',
      authors: ['Thomas H. Cormen', 'Charles E. Leiserson', 'Ronald L. Rivest'],
      publisher: 'MIT Press',
      publishYear: 2022,
      category: 'Công nghệ Thông tin',
      keywords: ['Giải thuật', 'Cấu trúc dữ liệu', 'Algorithms', 'Dynamic Programming', 'Graph'],
      description: 'Giáo trình thuật toán và cấu trúc dữ liệu chuẩn mực: Sắp xếp, Cây cân bằng, Đồ thị, Quy hoạch động.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A2', shelf: 'Ngăn 2' },
      copyCount: 4,
      hasReferenceOnly: true,
      borrowCount: 55,
      price: 320000,
    },
    {
      isbn: '9786040001061',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/01-CongNgheThongTin/cover-9786040001061.jpg',
      title: 'Cấu trúc Dữ liệu & Giải thuật Ứng dụng với C++/Python',
      authors: ['ThS. Nguyễn Đức Minh'],
      publisher: 'NXB Khoa học Tự nhiên',
      publishYear: 2024,
      category: 'Công nghệ Thông tin',
      keywords: ['Cấu trúc dữ liệu', 'Giải thuật', 'C++', 'Python', 'Tree', 'Hash Table'],
      description: 'Cài đặt thực tế danh sách liên kết, cây AVL, bảng băm, đồ thị và phân tích độ phức tạp Big-O.',
      defaultShelfLocation: { floor: 1, zone: 'Khu CNTT', rack: 'Kệ A2', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 37,
      price: 135000,
    },

    // --- Kỹ thuật Phần mềm (6) ---
    {
      isbn: '9786040002020',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9786040002020.jpg',
      title: 'Giáo trình Công nghệ Phần mềm Mới & Kiến trúc Microservices',
      authors: ['PGS.TS. Lê Hoàng Nam', 'ThS. Phạm Quốc Bảo'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2025,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['Công nghệ phần mềm', 'Agile', 'Scrum', 'Microservices', 'Clean Architecture', 'CI/CD'],
      description: 'Quy trình phát triển phần mềm Agile/Scrum, Clean Architecture, Microservices và tích hợp CI/CD.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B1', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 39,
      price: 175000,
    },
    {
      isbn: '9780134494166',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9780134494166.jpg',
      title: 'Clean Architecture: Cẩm nang Cấu trúc & Thiết kế Phần mềm',
      authors: ['Robert C. Martin'],
      publisher: 'Prentice Hall',
      publishYear: 2021,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['Clean Architecture', 'SOLID', 'Software Design', 'Dependency Inversion'],
      description: 'Nguyên lý thiết kế SOLID, ranh giới kiến trúc và tách biệt nghiệp vụ khỏi chi tiết hạ tầng.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B1', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 44,
      price: 210000,
    },
    {
      isbn: '9780132350884',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9780132350884.jpg',
      title: 'Clean Code: Mã sạch trong Lập trình Hướng đối tượng',
      authors: ['Robert C. Martin'],
      publisher: 'Prentice Hall',
      publishYear: 2020,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['Clean Code', 'Refactoring', 'Unit Test', 'OOP'],
      description: 'Kỹ thuật viết mã dễ đọc, dễ bảo trì, tái cấu trúc code và viết Unit Test hiệu quả.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B1', shelf: 'Ngăn 3' },
      copyCount: 4,
      borrowCount: 51,
      price: 195000,
    },
    {
      isbn: '9780321125217',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9780321125217.jpg',
      title: 'Domain-Driven Design: Xử lý Phức tạp trong Thiết kế Phần mềm',
      authors: ['Eric Evans'],
      publisher: 'Addison-Wesley',
      publishYear: 2022,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['DDD', 'Bounded Context', 'Aggregate', 'Entity', 'Value Object'],
      description: 'Ngôn ngữ chung Ubiquitous Language, Bounded Context và mô hình hóa nghiệp vụ phức tạp.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B2', shelf: 'Ngăn 1' },
      copyCount: 2,
      borrowCount: 19,
      price: 230000,
    },
    {
      isbn: '9786040002051',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9786040002051.jpg',
      title: 'Kiểm thử Phần mềm Tự động & Đảm bảo Chất lượng (QA/QC)',
      authors: ['TS. Võ Thị Thu Hà'],
      publisher: 'NXB Thông tin & Truyền thông',
      publishYear: 2024,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['Software Testing', 'Kiểm thử', 'Automation Test', 'Jest', 'Playwright', 'QA'],
      description: 'Chiến lược Unit Test, Integration Test, API Testing và kiểm thử hiệu năng hệ thống Web.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B2', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 27,
      price: 150000,
    },
    {
      isbn: '9786040002068',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/02-KyThuatPhanMem/cover-9786040002068.jpg',
      title: 'Phát triển Ứng dụng Web MERN Stack & Realtime Socket.IO',
      authors: ['ThS. Trần Gia Huy'],
      publisher: 'NXB Giáo dục',
      publishYear: 2025,
      category: 'Kỹ thuật Phần mềm',
      keywords: ['React', 'Node.js', 'Express', 'MongoDB', 'MERN', 'Socket.IO', 'Web'],
      description: 'Xây dựng ứng dụng full-stack hiện đại với React, Node.js, Express, MongoDB và giao tiếp realtime.',
      defaultShelfLocation: { floor: 1, zone: 'Khu KTPM', rack: 'Kệ B2', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 34,
      price: 165000,
    },

    // --- Cơ sở Dữ liệu (6) ---
    {
      isbn: '9786040003034',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9786040003034.jpg',
      title: 'Cơ sở Dữ liệu Phân tán & Giao dịch ACID',
      authors: ['TS. Đặng Minh Tuấn'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2024,
      category: 'Cơ sở Dữ liệu',
      keywords: ['Cơ sở dữ liệu phân tán', 'ACID', 'CAP', 'Sharding', 'Replica Set', '2PC', 'MongoDB'],
      description: 'Định lý CAP, nhân bản dữ liệu, phân mảnh ngang Sharding, Two-Phase Commit và giao dịch ACID.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C1', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 29,
      price: 170000,
    },
    {
      isbn: '9781449373320',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9781449373320.jpg',
      title: 'Designing Data-Intensive Applications (DDIA)',
      authors: ['Martin Kleppmann'],
      publisher: "O'Reilly Media",
      publishYear: 2023,
      category: 'Cơ sở Dữ liệu',
      keywords: ['Distributed Systems', 'Data Intensive', 'Replication', 'Partitioning', 'Consensus', 'Transactions'],
      description: 'Tác phẩm kinh điển về thiết kế hệ thống dữ liệu quy mô lớn, độ tin cậy và khả năng mở rộng.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C1', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 46,
      price: 290000,
    },
    {
      isbn: '9786040003058',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9786040003058.jpg',
      title: 'Hệ quản trị Cơ sở Dữ liệu Quan hệ & Tối ưu SQL',
      authors: ['PGS.TS. Bùi Văn Long'],
      publisher: 'NXB Bách Khoa',
      publishYear: 2023,
      category: 'Cơ sở Dữ liệu',
      keywords: ['SQL', 'Relational Database', 'Indexing', 'B-Tree', 'Query Optimization', 'Normalization'],
      description: 'Chuẩn hóa lược đồ quan hệ, đại số quan hệ, chỉ mục B+Tree và tối ưu hóa kế hoạch thực thi SQL.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C1', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 25,
      price: 140000,
    },
    {
      isbn: '9786040003065',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9786040003065.jpg',
      title: 'NoSQL & MongoDB trong Ứng dụng Quy mô Lớn',
      authors: ['ThS. Nguyễn Hoàng Phúc'],
      publisher: 'NXB Thông tin & Truyền thông',
      publishYear: 2024,
      category: 'Cơ sở Dữ liệu',
      keywords: ['NoSQL', 'MongoDB', 'Aggregation Pipeline', 'Partial Index', 'Document Store'],
      description: 'Thiết kế Schema tài liệu, Aggregation Pipeline, Partial Unique Index và tối ưu hiệu năng MongoDB.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C2', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 28,
      price: 155000,
    },
    {
      isbn: '9786040003072',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9786040003072.jpg',
      title: 'Kho Dữ liệu (Data Warehouse) & Phân tích Dữ liệu Lớn',
      authors: ['TS. Trịnh Quang Vinh'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2024,
      category: 'Cơ sở Dữ liệu',
      keywords: ['Data Warehouse', 'ETL', 'OLAP', 'Big Data', 'Spark', 'Star Schema'],
      description: 'Mô hình hóa Star Schema, quy trình ETL/ELT và xử lý dữ liệu phân tán với Apache Spark.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C2', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 17,
      price: 180000,
    },
    {
      isbn: '9786040003089',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/03-CoSoDuLieu/cover-9786040003089.jpg',
      title: 'Kỹ thuật Dữ liệu Hiện đại & Stream Processing với Kafka',
      authors: ['ThS. Đỗ Thành Đạt'],
      publisher: 'NXB Khoa học Kỹ thuật',
      publishYear: 2025,
      category: 'Cơ sở Dữ liệu',
      keywords: ['Data Engineering', 'Kafka', 'Streaming', 'Event-Driven'],
      description: 'Thu thập và xử lý luồng sự kiện thời gian thực sử dụng Apache Kafka và Change Data Capture.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Dữ liệu', rack: 'Kệ C2', shelf: 'Ngăn 3' },
      copyCount: 2,
      borrowCount: 15,
      price: 190000,
    },

    // --- Trí tuệ Nhân tạo (6) ---
    {
      isbn: '9786040004048',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9786040004048.jpg',
      title: 'Trí tuệ Nhân tạo & Kiến trúc RAG Trích dẫn Trang',
      authors: ['TS. Nguyễn Thị Mai Lan', 'ThS. Hoàng Anh Vũ'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2026,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['Trí tuệ nhân tạo', 'AI', 'RAG', 'Embedding Vector', 'Hybrid Search', 'BM25', 'LLM'],
      description: 'Tổng quan LLM, Embedding Vector, Hybrid Search BM25 + Cosine RRF và kiểm soát trích dẫn số trang.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D1', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 41,
      price: 205000,
    },
    {
      isbn: '9780134610993',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9780134610993.jpg',
      title: 'Artificial Intelligence: A Modern Approach',
      authors: ['Stuart Russell', 'Peter Norvig'],
      publisher: 'Pearson',
      publishYear: 2022,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['Artificial Intelligence', 'Search', 'Heuristic', 'Knowledge Representation', 'Machine Learning'],
      description: 'Giáo trình kinh điển toàn diện về Trí tuệ nhân tạo: Tìm kiếm heuristic, logic, suy diễn xác suất và học máy.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D1', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 36,
      price: 310000,
    },
    {
      isbn: '9781098125974',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9781098125974.jpg',
      title: 'Hands-On Machine Learning with Scikit-Learn, Keras & TensorFlow',
      authors: ['Aurélien Géron'],
      publisher: "O'Reilly Media",
      publishYear: 2023,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['Machine Learning', 'Deep Learning', 'Neural Networks', 'Scikit-Learn', 'TensorFlow'],
      description: 'Hướng dẫn thực hành Học máy và Học sâu từ hồi quy, cây quyết định đến CNN và Transformer.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D1', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 45,
      price: 280000,
    },
    {
      isbn: '9786040004079',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9786040004079.jpg',
      title: 'Xử lý Ngôn ngữ Tự nhiên (NLP) & Mô hình Transformer',
      authors: ['PGS.TS. Ngô Minh Quân'],
      publisher: 'NXB Bách Khoa',
      publishYear: 2025,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['NLP', 'Transformer', 'Attention', 'BERT', 'LLM', 'Tokenization'],
      description: 'Từ Word2Vec đến kiến trúc Transformer, Self-Attention, Fine-tuning và ứng dụng tìm kiếm ngữ nghĩa.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D2', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 24,
      price: 185000,
    },
    {
      isbn: '9786040004086',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9786040004086.jpg',
      title: 'Thị giác Máy tính (Computer Vision) & Nhận diện Ảnh',
      authors: ['TS. Lương Đình Khôi'],
      publisher: 'NXB Khoa học Tự nhiên',
      publishYear: 2024,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['Computer Vision', 'CNN', 'Object Detection', 'OCR', 'YOLO'],
      description: 'Xử lý ảnh số, mạng tích chập CNN, phát hiện đối tượng và trích xuất văn bản OCR.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D2', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 20,
      price: 175000,
    },
    {
      isbn: '9786040004093',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/04-TriTueNhanTao/cover-9786040004093.jpg',
      title: 'Toán học cho Học máy (Linear Algebra, Calculus & Probability)',
      authors: ['PGS.TS. Vũ Hải Đăng'],
      publisher: 'NXB Giáo dục',
      publishYear: 2023,
      category: 'Trí tuệ Nhân tạo',
      keywords: ['Linear Algebra', 'Probability', 'Optimization', 'Gradient Descent', 'Cosine Similarity'],
      description: 'Đại số tuyến tính, giải tích ma trận, xác suất thống kê và tối ưu hóa lồi ứng dụng trong AI.',
      defaultShelfLocation: { floor: 2, zone: 'Khu AI & Dữ liệu', rack: 'Kệ D2', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 21,
      price: 130000,
    },

    // --- Mạng máy tính (6) ---
    {
      isbn: '9780136681557',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9780136681557.jpg',
      title: 'Computer Networking: A Top-Down Approach',
      authors: ['James F. Kurose', 'Keith W. Ross'],
      publisher: 'Pearson',
      publishYear: 2022,
      category: 'Mạng máy tính',
      keywords: ['Mạng máy tính', 'TCP/IP', 'HTTP', 'DNS', 'Routing', 'Socket', 'Network'],
      description: 'Tiếp cận từ tầng Ứng dụng xuống tầng Vật lý: HTTP, DNS, TCP/UDP, định tuyến và bảo mật mạng.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E1', shelf: 'Ngăn 1' },
      copyCount: 4,
      borrowCount: 38,
      price: 250000,
    },
    {
      isbn: '9786040005021',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9786040005021.jpg',
      title: 'Giáo trình Mạng máy tính & Giao thức TCP/IP Cơ bản',
      authors: ['TS. Nguyễn Hữu Thắng'],
      publisher: 'NXB Bách Khoa',
      publishYear: 2024,
      category: 'Mạng máy tính',
      keywords: ['Mạng máy tính', 'TCP/IP', 'OSI', 'Subnetting', 'IPv4', 'IPv6'],
      description: 'Mô hình OSI 7 tầng, chia địa chỉ IP, giao thức TCP/IP và định tuyến mạng doanh nghiệp.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E1', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 30,
      price: 135000,
    },
    {
      isbn: '9786040005038',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9786040005038.jpg',
      title: 'An toàn & Bảo mật Hệ thống Thông tin (Cybersecurity)',
      authors: ['PGS.TS. Phan Trọng Nghĩa'],
      publisher: 'NXB Thông tin & Truyền thông',
      publishYear: 2025,
      category: 'Mạng máy tính',
      keywords: ['An toàn thông tin', 'Mật mã học', 'JWT', 'HMAC', 'TLS', 'OWASP'],
      description: 'Mã hóa đối xứng/bất đối xứng, chữ ký số HMAC, giao thức TLS và phòng chống lỗ hổng Web OWASP Top 10.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E1', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 26,
      price: 165000,
    },
    {
      isbn: '9786040005045',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9786040005045.jpg',
      title: 'Điện toán Đám mây (Cloud Computing) & Container Docker/Kubernetes',
      authors: ['ThS. Lý Minh Tuấn'],
      publisher: 'NXB Khoa học Kỹ thuật',
      publishYear: 2025,
      category: 'Mạng máy tính',
      keywords: ['Cloud Computing', 'Docker', 'Kubernetes', 'DevOps', 'Container'],
      description: 'Ảo hóa, đóng gói ứng dụng với Docker, điều phối cụm Kubernetes và triển khai trên AWS/GCP.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E2', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 23,
      price: 185000,
    },
    {
      isbn: '9786040005052',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9786040005052.jpg',
      title: 'Quản trị Hệ thống Linux & Mạng Doanh nghiệp',
      authors: ['KS. Phạm Ngọc Sơn'],
      publisher: 'NXB Giáo dục',
      publishYear: 2023,
      category: 'Mạng máy tính',
      keywords: ['Linux', 'Shell Script', 'Nginx', 'Firewall', 'System Administration'],
      description: 'Vận hành máy chủ Linux, viết kịch bản Bash, cấu hình Reverse Proxy Nginx và tường lửa.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E2', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 16,
      price: 140000,
    },
    {
      isbn: '9786040005069',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/05-MangMayTinh/cover-9786040005069.jpg',
      title: 'Internet of Things (IoT) & Truyền thông Không dây',
      authors: ['TS. Huỳnh Tấn Phát'],
      publisher: 'NXB Đại học Quốc gia',
      publishYear: 2024,
      category: 'Mạng máy tính',
      keywords: ['IoT', 'MQTT', 'Wireless', 'Sensor Network', 'Embedded'],
      description: 'Giao thức nhẹ MQTT/CoAP, mạng cảm biến không dây và kết nối thiết bị nhúng lên nền tảng đám mây.',
      defaultShelfLocation: { floor: 2, zone: 'Khu Mạng & An toàn', rack: 'Kệ E2', shelf: 'Ngăn 3' },
      copyCount: 2,
      borrowCount: 12,
      price: 155000,
    },

    // --- Kinh tế & Quản trị (6) ---
    {
      isbn: '9786040006011',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006011.jpg',
      title: 'Kinh tế học Vi mô (Microeconomics)',
      authors: ['N. Gregory Mankiw'],
      publisher: 'NXB Hồng Đức',
      publishYear: 2023,
      category: 'Kinh tế & Quản trị',
      keywords: ['Kinh tế vi mô', 'Cung cầu', 'Thị trường', 'Microeconomics'],
      description: 'Nguyên lý cung cầu, độ co giãn, hành vi người tiêu dùng, chi phí sản xuất và cấu trúc thị trường.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F1', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 29,
      price: 160000,
    },
    {
      isbn: '9786040006028',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006028.jpg',
      title: 'Kinh tế học Vĩ mô (Macroeconomics)',
      authors: ['N. Gregory Mankiw'],
      publisher: 'NXB Hồng Đức',
      publishYear: 2023,
      category: 'Kinh tế & Quản trị',
      keywords: ['Kinh tế vĩ mô', 'GDP', 'Lạm phát', 'Chính sách tiền tệ', 'Macroeconomics'],
      description: 'Đo lường thu nhập quốc dân, tăng trưởng kinh tế, thất nghiệp, lạm phát và chính sách tài khóa.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F1', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 23,
      price: 165000,
    },
    {
      isbn: '9786040006035',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006035.jpg',
      title: 'Quản trị Dự án Công nghệ Thông tin',
      authors: ['TS. Trần Ngọc Bích'],
      publisher: 'NXB Kinh tế TP.HCM',
      publishYear: 2024,
      category: 'Kinh tế & Quản trị',
      keywords: ['Quản trị dự án', 'PMBOK', 'WBS', 'Quản lý rủi ro', 'Ngân sách'],
      description: 'Lập kế hoạch dự án, phân rã công việc WBS, quản trị chi phí, tiến độ và rủi ro trong dự án CNTT.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F1', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 20,
      price: 145000,
    },
    {
      isbn: '9786040006042',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006042.jpg',
      title: 'Marketing Số (Digital Marketing) & Phân tích Hành vi Khách hàng',
      authors: ['ThS. Lê Minh Châu'],
      publisher: 'NXB Tài chính',
      publishYear: 2025,
      category: 'Kinh tế & Quản trị',
      keywords: ['Digital Marketing', 'SEO', 'Content', 'Analytics', 'Thương mại điện tử'],
      description: 'Chiến lược tiếp thị số đa kênh, SEO/SEM, phễu chuyển đổi và đo lường ROI chiến dịch.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F2', shelf: 'Ngăn 1' },
      copyCount: 3,
      borrowCount: 18,
      price: 150000,
    },
    {
      isbn: '9786040006059',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006059.jpg',
      title: 'Khởi nghiệp Tinh gọn (The Lean Startup)',
      authors: ['Eric Ries'],
      publisher: 'NXB Tổng hợp',
      publishYear: 2022,
      category: 'Kinh tế & Quản trị',
      keywords: ['Startup', 'MVP', 'Build-Measure-Learn', 'Đổi mới sáng tạo'],
      description: 'Phương pháp kiểm chứng giả thuyết kinh doanh qua sản phẩm khả dụng tối thiểu (MVP) và vòng lặp học hỏi.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F2', shelf: 'Ngăn 2' },
      copyCount: 3,
      borrowCount: 27,
      price: 135000,
    },
    {
      isbn: '9786040006066',
      coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/cover-9786040006066.jpg',
      title: 'Tài chính Doanh nghiệp & Phân tích Báo cáo Tài chính',
      authors: ['PGS.TS. Nguyễn Thị Lan Anh'],
      publisher: 'NXB Tài chính',
      publishYear: 2024,
      category: 'Kinh tế & Quản trị',
      keywords: ['Tài chính doanh nghiệp', 'NPV', 'IRR', 'Báo cáo tài chính', 'Định giá'],
      description: 'Giá trị thời gian của tiền tệ, thẩm định dự án đầu tư NPV/IRR và phân tích chỉ số tài chính.',
      defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F2', shelf: 'Ngăn 3' },
      copyCount: 3,
      borrowCount: 14,
      price: 170000,
    },
  ];

  return books;
}

async function generateSampleSyllabiFiles(samplesDir) {
  await fs.promises.mkdir(samplesDir, { recursive: true });

  const txt1 = `ĐỀ CƯƠNG CHI TIẾT HỌC PHẦN
Mã môn học: IT301
Tên môn học: Hệ điều hành & Kiến trúc Máy tính

Tài liệu tham khảo chính:
1. Giáo trình Hệ Điều Hành & Kiến trúc Máy tính — Luận văn/Tài liệu Chuẩn (ISBN: 9786040001016)
2. Abraham Silberschatz - Operating System Concepts

Nội dung giảng dạy theo tuần:
Tuần 1: Tổng quan Hệ điều hành, Tiến trình và Luồng (Process & Thread)
Tuần 2: Lập lịch CPU (CPU Scheduling) và Điều độ đa nhân
Tuần 3: Đồng bộ hóa tiến trình, Two-Phase Locking và Xử lý Deadlock
Tuần 4: Quản lý Bộ nhớ Ảo (Virtual Memory) và Thay thế trang
`;

  const txt2 = `Mã học phần: SE402
Tên học phần: Công nghệ Phần mềm Hiện đại & Hệ thống AI

Tài liệu tham khảo:
1. Giáo trình Công nghệ Phần mềm Mới & Kiến trúc Microservices (ISBN: 9786040002020)
2. Trí tuệ Nhân tạo & Kiến trúc RAG Trích dẫn Trang (ISBN: 9786040004048)

Kế hoạch giảng dạy:
Tuần 1: Quy trình Agile, Scrum và Clean Architecture
Tuần 2: Thiết kế Cơ sở dữ liệu Phân tán và Giao dịch ACID
Tuần 3: Embedding Vector, Hybrid Search BM25 và Hệ thống RAG trích dẫn trang
`;

  const txt3 = `Mã môn: MK205
Tên môn: Kỹ thuật Số & Nghệ thuật Thủ công Nhật Bản

Nội dung từng tuần:
Tuần 1: Mạng máy tính và Giao thức TCP/IP cơ bản
Tuần 2: Nghệ thuật gốm sứ Raku truyền thống và Thiền học trà đạo Kyoto
Tuần 3: Phẫu thuật vi mô robot ứng dụng vật liệu sinh học nano lượng tử
`;

  await Promise.all([
    fs.promises.writeFile(path.join(samplesDir, 'syllabus_it301_operating_systems.txt'), txt1, 'utf8'),
    fs.promises.writeFile(path.join(samplesDir, 'syllabus_se402_software_ai.txt'), txt2, 'utf8'),
    fs.promises.writeFile(path.join(samplesDir, 'syllabus_mk205_demand_gap.txt'), txt3, 'utf8'),
  ]);

  // Also generate 1 real PDF sample syllabus for testing PDF upload in M5
  await generateStructuredPdf(path.join(samplesDir, 'syllabus_it301_operating_systems.pdf'), {
    title: 'IT301 Syllabus - Operating Systems',
    authors: ['Khoa CNTT'],
    headerLabel: 'SmartLib Sample Syllabus - IT301',
    pages: [
      {
        footerLabel: 'Page 1',
        heading: 'DE CUONG CHI TIET MON HOC IT301',
        subheading: 'Ten mon hoc: He dieu hanh & Kien truc May tinh',
        paragraphs: [
          'Ma mon hoc: IT301',
          'Tai lieu tham khao:',
          '1. Giao trinh He Dieu Hanh & Kien truc May tinh (ISBN: 9786040001016)',
          '2. Operating System Concepts - Abraham Silberschatz',
          'Tuan 1: Tong quan He dieu hanh, Tien trinh va Luong (Process & Thread)',
          'Tuan 2: Lap lich CPU (CPU Scheduling) va Dieu do da nhan',
          'Tuan 3: Dong bo hoa tien trinh, Two-Phase Locking va Xu ly Deadlock',
          'Tuan 4: Quan ly Bo nho Ao (Virtual Memory) va Thay the trang',
        ],
      },
    ],
  });
}

async function seedUsers() {
  const demoUsers = [
    {
      studentCode: 'ADM001',
      fullName: 'Quản trị viên Hệ thống',
      email: 'admin@smartlib.edu.vn',
      passwordPlain: 'Admin@123',
      role: 'ADMIN',
      department: 'Trung tâm Thư viện Số',
    },
    {
      studentCode: 'LIB001',
      fullName: 'Thủ thư Nguyễn Thu Hà',
      email: 'librarian@smartlib.edu.vn',
      passwordPlain: 'Lib@12345',
      role: 'LIBRARIAN',
      department: 'Phòng Nghiệp vụ Thư viện',
    },
    {
      studentCode: '23110004',
      fullName: 'Phạm Anh Khoa',
      email: 'user4@smartlib.edu.vn',
      passwordPlain: 'User@123',
      role: 'READER',
      department: 'Khoa Công nghệ Thông tin',
    },
    {
      studentCode: '23110001',
      fullName: 'Nguyễn Minh Quân',
      email: 'sv1@smartlib.edu.vn',
      passwordPlain: 'User@123',
      role: 'READER',
      department: 'Khoa Công nghệ Thông tin',
    },
    {
      studentCode: '23110002',
      fullName: 'Trần Thảo Vy',
      email: 'sv2@smartlib.edu.vn',
      passwordPlain: 'User@123',
      role: 'READER',
      department: 'Khoa Kỹ thuật Phần mềm',
    },
    {
      studentCode: '23110003',
      fullName: 'Lê Hoàng Bảo',
      email: 'sv3@smartlib.edu.vn',
      passwordPlain: 'User@123',
      role: 'READER',
      department: 'Khoa Trí tuệ Nhân tạo',
    },
  ];

  const userMap = new Map();
  for (const spec of demoUsers) {
    let user = await User.findOne({ email: spec.email });
    const passwordHash = await bcrypt.hash(spec.passwordPlain, 10);
    if (!user) {
      user = await User.create({
        studentCode: spec.studentCode,
        fullName: spec.fullName,
        email: spec.email,
        passwordHash,
        role: spec.role,
        department: spec.department,
        status: 'ACTIVE',
        cardExpiryDate: new Date('2028-12-31T23:59:59.000Z'),
        qrSecretSeed: crypto.randomBytes(16).toString('hex'),
      });
    } else {
      user.fullName = spec.fullName;
      user.role = spec.role;
      user.department = spec.department;
      user.status = 'ACTIVE';
      user.passwordHash = passwordHash;
      await user.save();
    }
    userMap.set(spec.email, user);
  }
  return userMap;
}

async function seedPolicy() {
  await ensureDefaultPolicy();
  const policy = await SystemPolicy.findOneAndUpdate(
    { key: 'DEFAULT_POLICY' },
    {
      $setOnInsert: {
        key: 'DEFAULT_POLICY',
      },
    },
    { upsert: true, new: true }
  );

  if (!policy.holidays || policy.holidays.length === 0) {
    policy.holidays = [
      { date: '2026-04-30', name: 'Ngày Giải phóng miền Nam' },
      { date: '2026-05-01', name: 'Ngày Quốc tế Lao động' },
      { date: '2026-09-02', name: 'Ngày Quốc khánh' },
    ];
    await policy.save();
  }
  return policy;
}

async function seedBooksAndCirculation(userMap) {
  const catalogSpecs = buildBookCatalogSeed();
  const bookByIsbn = new Map();
  let copySeq = 1;

  for (const spec of catalogSpecs) {
    const embText = [
      spec.title,
      spec.authors.join(' '),
      spec.category,
      spec.keywords.join(' '),
      spec.description,
    ].join(' ');
    const embedding = await embedText(embText);

    let book = await BookTitle.findOne({ isbn: spec.isbn });
    if (!book) {
      book = await BookTitle.create({
        isbn: spec.isbn,
        title: spec.title,
        authors: spec.authors,
        publisher: spec.publisher,
        publishYear: spec.publishYear,
        category: spec.category,
        keywords: spec.keywords,
        description: spec.description,
        coverUrl: spec.coverUrl || '',
        defaultShelfLocation: spec.defaultShelfLocation,
        totalCopies: 0,
        availableCopies: 0,
        borrowCount: spec.borrowCount || 0,
        demandMissCount: spec.demandMissCount || 0,
        embedding,
      });
    } else {
      let needSave = false;
      if (spec.coverUrl && (!book.coverUrl || book.coverUrl.endsWith('.svg'))) {
        book.coverUrl = spec.coverUrl;
        needSave = true;
      }
      if (!book.embedding || book.embedding.length === 0) {
        book.embedding = embedding;
        needSave = true;
      }
      if (needSave) await book.save();
    }
    if (false) {
      book.embedding = embedding;
      await book.save();
    }

    const existingCopies = await BookCopy.find({ bookTitleId: book._id }).sort({ copyCode: 1 });
    if (existingCopies.length === 0) {
      const targetCopies = spec.copyCount || 3;
      for (let i = 0; i < targetCopies; i += 1) {
        const copyCode = `BC-2026-${String(copySeq).padStart(4, '0')}`;
        copySeq += 1;

        const isRefOnly = Boolean(spec.hasReferenceOnly && i === targetCopies - 1);
        const status = spec.forceZeroAvailable ? 'MAINTENANCE' : 'AVAILABLE';

        await BookCopy.create({
          bookTitleId: book._id,
          copyCode,
          condition: i === 0 ? 'NEW' : 'GOOD',
          borrowType: isRefOnly && !spec.forceZeroAvailable ? 'REFERENCE_ONLY' : 'CIRCULATING',
          status,
          price: spec.price || 150000,
        });
      }
    } else {
      copySeq += existingCopies.length;
    }

    // Recount copies accurately
    const copies = await BookCopy.find({ bookTitleId: book._id }).lean();
    book.totalCopies = copies.length;
    book.availableCopies = copies.filter(
      (c) => c.status === 'AVAILABLE' && c.borrowType === 'CIRCULATING'
    ).length;
    await book.save();

    bookByIsbn.set(spec.isbn, book);
  }

  // Ensure BookTitle #1 (0 available) has active LoanTicket + LoanItem so earliestReturnDate works out of the box!
  const osBook = bookByIsbn.get('9786040001016');
  const librarian = userMap.get('librarian@smartlib.edu.vn');
  const sv2 = userMap.get('sv2@smartlib.edu.vn');
  const sv3 = userMap.get('sv3@smartlib.edu.vn');

  if (osBook && librarian && sv2 && sv3) {
    const osCopies = await BookCopy.find({ bookTitleId: osBook._id }).sort({ copyCode: 1 });
    const borrowers = [sv2, sv3];
    for (let i = 0; i < Math.min(osCopies.length, borrowers.length); i += 1) {
      const copy = osCopies[i];
      const existingActive = await LoanItem.findOne({
        bookCopyId: copy._id,
        status: { $in: ['BORROWED', 'OVERDUE'] },
      });
      if (!existingActive) {
        const borrowedAt = new Date(Date.now() - (5 + i * 2) * 86400000);
        const dueDate = new Date(Date.now() + (4 + i * 3) * 86400000);
        const ticket = await LoanTicket.create({
          ticketCode: `LT-SEED-OS-${i + 1}`,
          borrowerId: borrowers[i]._id,
          issuedByLibrarianId: librarian._id,
          borrowedAt,
          totalItems: 1,
          notes: 'Phiếu mượn mẫu phục vụ kiểm thử Out-of-Stock & Earliest Return Date',
        });
        await LoanItem.create({
          ticketId: ticket._id,
          borrowerId: borrowers[i]._id,
          bookTitleId: osBook._id,
          bookCopyId: copy._id,
          borrowedAt,
          dueDate,
          status: 'BORROWED',
        });
      }
    }
  }

  // Seed historical returned loan + 1 paid & 1 unpaid FineLedger if empty (for Analytics & M1 Fine UI)
  const existingLoansCount = await LoanTicket.countDocuments({});
  const clrsBook = bookByIsbn.get('9780262046305');
  const sv1 = userMap.get('sv1@smartlib.edu.vn');
  if (existingLoansCount <= 2 && clrsBook && sv1 && librarian && sv3) {
    const clrsCopy = await BookCopy.findOne({ bookTitleId: clrsBook._id });
    if (clrsCopy) {
      const pastBorrow = new Date(Date.now() - 20 * 86400000);
      const pastDue = new Date(Date.now() - 6 * 86400000);
      const pastReturn = new Date(Date.now() - 3 * 86400000);
      const histTicket = await LoanTicket.findOneAndUpdate(
        { ticketCode: 'LT-SEED-HIST-1' },
        {
          $setOnInsert: {
            ticketCode: 'LT-SEED-HIST-1',
            borrowerId: sv1._id,
            issuedByLibrarianId: librarian._id,
            borrowedAt: pastBorrow,
            totalItems: 1,
            notes: 'Phiếu mượn lịch sử đã trả',
          },
        },
        { upsert: true, new: true }
      );
      let histItem = await LoanItem.findOne({ ticketId: histTicket._id });
      if (!histItem) {
        histItem = await LoanItem.create({
          ticketId: histTicket._id,
          borrowerId: sv1._id,
          bookTitleId: clrsBook._id,
          bookCopyId: clrsCopy._id,
          borrowedAt: pastBorrow,
          dueDate: pastDue,
          returnedAt: pastReturn,
          returnedByLibrarianId: librarian._id,
          status: 'RETURNED',
          conditionOut: 'GOOD',
          conditionIn: 'GOOD',
        });
      }

      const fineCount = await FineLedger.countDocuments({});
      if (fineCount === 0) {
        await FineLedger.create([
          {
            userId: sv1._id,
            loanItemId: histItem._id,
            reason: 'OVERDUE',
            overdueDays: 3,
            amount: 15000,
            status: 'PAID',
            paymentMethod: 'VIETQR_MOCK',
            paidAt: pastReturn,
            processedById: librarian._id,
            notes: 'Thanh toán VietQR mẫu',
          },
          {
            userId: sv3._id,
            loanItemId: histItem._id,
            reason: 'OVERDUE',
            overdueDays: 2,
            amount: 10000,
            status: 'UNPAID',
            notes: 'Phí trễ hạn mẫu chờ thanh toán',
          },
        ]);
        await User.updateOne({ _id: sv3._id }, { $set: { unpaidFineTotal: 10000 } });
      }
    }
  }

  return bookByIsbn;
}

async function seedRichCirculationData(userMap, bookByIsbn) {
  const existingDemo = await LoanTicket.countDocuments({ ticketCode: /^LT-DEMO-/ });
  if (existingDemo > 0) {
    console.log('[Seed] Rich circulation demo data already exists, skipping');
    return;
  }
  const librarian = userMap.get('librarian@smartlib.edu.vn');
  const borrowerEmails = [
    'sv1@smartlib.edu.vn',
    'sv2@smartlib.edu.vn',
    'sv3@smartlib.edu.vn',
    'user4@smartlib.edu.vn',
  ];
  const borrowers = borrowerEmails.map((email) => userMap.get(email)).filter(Boolean);
  if (!librarian || borrowers.length === 0) return;

  const allCopies = await BookCopy.find({ borrowType: 'CIRCULATING' }).lean();
  const copiesByBook = new Map();
  for (const copy of allCopies) {
    const key = String(copy.bookTitleId);
    if (!copiesByBook.has(key)) copiesByBook.set(key, []);
    copiesByBook.get(key).push(copy);
  }
  const bookIds = Array.from(copiesByBook.keys());
  if (bookIds.length === 0) return;

  let rngState = 20261222;
  const rnd = () => {
    rngState = (rngState * 1664525 + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const now = new Date();
  const DAY = 86400000;
  const borrowInc = new Map();
  let ticketSeq = 0;
  let createdTickets = 0;
  let createdItems = 0;
  let createdFines = 0;

  // 60 historical returned tickets spread over the last 28 days (some overdue -> fines)
  for (let i = 0; i < 60; i += 1) {
    const borrower = pick(borrowers);
    const borrowedDaysAgo = 4 + Math.floor(rnd() * 25);
    const durationDays = 3 + Math.floor(rnd() * 14);
    const returnedDaysAgo = Math.max(0, borrowedDaysAgo - durationDays);
    const borrowedAt = new Date(now.getTime() - borrowedDaysAgo * DAY - Math.floor(rnd() * 6) * 3600000);
    const dueDate = new Date(borrowedAt.getTime() + 14 * DAY);
    const returnedAt = new Date(now.getTime() - returnedDaysAgo * DAY - Math.floor(rnd() * 6) * 3600000);
    if (returnedAt < borrowedAt) returnedAt.setTime(borrowedAt.getTime() + 2 * DAY);
    const overdueDays = Math.max(0, Math.floor((returnedAt.getTime() - dueDate.getTime()) / DAY));

    const itemCount = rnd() < 0.3 ? 2 : 1;
    const chosenItems = [];
    const usedCopies = new Set();
    const usedBooks = new Set();
    for (let k = 0; k < itemCount; k += 1) {
      let attempts = 0;
      while (attempts < 8) {
        attempts += 1;
        const bookId = pick(bookIds);
        if (usedBooks.has(bookId)) continue;
        const copy = pick(copiesByBook.get(bookId) || []);
        if (!copy || usedCopies.has(String(copy._id))) continue;
        usedBooks.add(bookId);
        usedCopies.add(String(copy._id));
        chosenItems.push({ copy, bookId });
        break;
      }
    }
    if (chosenItems.length === 0) continue;

    ticketSeq += 1;
    const ticketCode = `LT-DEMO-H${String(ticketSeq).padStart(3, '0')}`;
    const ticket = await LoanTicket.create({
      ticketCode,
      borrowerId: borrower._id,
      issuedByLibrarianId: librarian._id,
      borrowedAt,
      totalItems: chosenItems.length,
      notes: 'Dữ liệu mẫu lịch sử mượn/trả',
    });
    createdTickets += 1;

    for (const { copy, bookId } of chosenItems) {
      const item = await LoanItem.create({
        ticketId: ticket._id,
        borrowerId: borrower._id,
        bookTitleId: copy.bookTitleId,
        bookCopyId: copy._id,
        borrowedAt,
        dueDate,
        returnedAt,
        returnedByLibrarianId: librarian._id,
        renewalCount: rnd() < 0.2 ? 1 : 0,
        status: 'RETURNED',
        conditionOut: 'GOOD',
        conditionIn: 'GOOD',
      });
      createdItems += 1;
      borrowInc.set(bookId, (borrowInc.get(bookId) || 0) + 1);

      if (overdueDays > 0 && rnd() < 0.55) {
        const days = Math.min(overdueDays, 10);
        const amount = days * 5000;
        const isPaid = rnd() < 0.72;
        await FineLedger.create({
          userId: borrower._id,
          loanItemId: item._id,
          reason: 'OVERDUE',
          overdueDays: days,
          amount,
          status: isPaid ? 'PAID' : 'UNPAID',
          paymentMethod: isPaid ? (rnd() < 0.7 ? 'VIETQR_MOCK' : 'CASH') : null,
          paidAt: isPaid ? returnedAt : null,
          processedById: isPaid ? librarian._id : null,
          notes: 'Dữ liệu mẫu phí trễ hạn',
        });
        createdFines += 1;
      }
    }
  }

  // 9 active loans (mix BORROWED / OVERDUE) on unique available copies
  const usedActiveCopies = new Set();
  const activeCandidates = [];
  for (const bookId of bookIds) {
    for (const copy of copiesByBook.get(bookId) || []) {
      if (copy.status === 'AVAILABLE') activeCandidates.push(copy);
    }
  }
  // Fisher-Yates with deterministic RNG
  for (let i = activeCandidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [activeCandidates[i], activeCandidates[j]] = [activeCandidates[j], activeCandidates[i]];
  }

  let activeCreated = 0;
  for (let i = 0; i < activeCandidates.length && activeCreated < 9; i += 1) {
    const copy = activeCandidates[i];
    if (usedActiveCopies.has(String(copy._id))) continue;
    usedActiveCopies.add(String(copy._id));
    const borrower = borrowers[i % borrowers.length];
    const isOverdue = i < 3;
    const borrowedDaysAgo = isOverdue ? 17 + i * 2 : 2 + i * 2;
    const borrowedAt = new Date(now.getTime() - borrowedDaysAgo * DAY);
    const dueDate = new Date(borrowedAt.getTime() + 14 * DAY);
    ticketSeq += 1;
    const ticket = await LoanTicket.create({
      ticketCode: `LT-DEMO-A${String(activeCreated + 1).padStart(3, '0')}`,
      borrowerId: borrower._id,
      issuedByLibrarianId: librarian._id,
      borrowedAt,
      totalItems: 1,
      notes: isOverdue ? 'Dữ liệu mẫu phiếu quá hạn' : 'Dữ liệu mẫu phiếu đang mượn',
    });
    await LoanItem.create({
      ticketId: ticket._id,
      borrowerId: borrower._id,
      bookTitleId: copy.bookTitleId,
      bookCopyId: copy._id,
      borrowedAt,
      dueDate,
      status: dueDate < now ? 'OVERDUE' : 'BORROWED',
      conditionOut: 'GOOD',
      renewalCount: 0,
    });
    await BookCopy.updateOne({ _id: copy._id }, { $set: { status: 'BORROWED' } });
    borrowInc.set(String(copy.bookTitleId), (borrowInc.get(String(copy.bookTitleId)) || 0) + 1);
    activeCreated += 1;
    createdTickets += 1;
    createdItems += 1;
  }

  // Recompute copy counts + borrow counts for touched titles
  for (const bookId of borrowInc.keys()) {
    const copies = await BookCopy.find({ bookTitleId: bookId }).lean();
    const availableCopies = copies.filter(
      (c) => c.status === 'AVAILABLE' && c.borrowType === 'CIRCULATING'
    ).length;
    await BookTitle.updateOne(
      { _id: bookId },
      {
        $set: { totalCopies: copies.length, availableCopies },
        $inc: { borrowCount: borrowInc.get(bookId) || 0 },
      }
    );
  }

  // Recalculate user unpaid fine totals
  const unpaidAgg = await FineLedger.aggregate([
    { $match: { status: 'UNPAID' } },
    { $group: { _id: '$userId', total: { $sum: '$amount' } } },
  ]);
  const unpaidMap = new Map(unpaidAgg.map((row) => [String(row._id), row.total]));
  const allUsers = await User.find({}).select('_id').lean();
  for (const u of allUsers) {
    await User.updateOne(
      { _id: u._id },
      { $set: { unpaidFineTotal: unpaidMap.get(String(u._id)) || 0 } }
    );
  }

  console.log(
    `[Seed] Seeded rich circulation: ${createdTickets} tickets, ${createdItems} items (${activeCreated} active), ${createdFines} fines`
  );
}

async function seedExtraOverdueFines(userMap, bookByIsbn) {
  const marker = 'Dữ liệu mẫu phí trễ hạn bổ sung';
  const existing = await FineLedger.countDocuments({ notes: marker });
  if (existing > 0) return;

  const librarian = userMap.get('librarian@smartlib.edu.vn');
  const borrowers = [
    'sv1@smartlib.edu.vn',
    'sv2@smartlib.edu.vn',
    'sv3@smartlib.edu.vn',
    'user4@smartlib.edu.vn',
  ]
    .map((email) => userMap.get(email))
    .filter(Boolean);
  if (!librarian || borrowers.length === 0) return;

  const copies = await BookCopy.find({ borrowType: 'CIRCULATING' }).limit(200).lean();
  if (copies.length === 0) return;
  const now = new Date();
  const DAY = 86400000;
  let created = 0;

  for (let i = 0; i < 10; i += 1) {
    const copy = copies[(i * 13) % copies.length];
    const borrower = borrowers[i % borrowers.length];
    const overdueDays = 2 + (i % 6);
    const borrowedDaysAgo = 20 + overdueDays + (i % 5);
    const borrowedAt = new Date(now.getTime() - borrowedDaysAgo * DAY);
    const dueDate = new Date(borrowedAt.getTime() + 14 * DAY);
    const returnedAt = new Date(dueDate.getTime() + overdueDays * DAY);
    const ticket = await LoanTicket.create({
      ticketCode: `LT-DEMO-F${String(i + 1).padStart(2, '0')}`,
      borrowerId: borrower._id,
      issuedByLibrarianId: librarian._id,
      borrowedAt,
      totalItems: 1,
      notes: 'Dữ liệu mẫu quá hạn có phát sinh phí',
    });
    const item = await LoanItem.create({
      ticketId: ticket._id,
      borrowerId: borrower._id,
      bookTitleId: copy.bookTitleId,
      bookCopyId: copy._id,
      borrowedAt,
      dueDate,
      returnedAt,
      returnedByLibrarianId: librarian._id,
      status: 'RETURNED',
      conditionOut: 'GOOD',
      conditionIn: 'GOOD',
    });
    const isPaid = i % 3 !== 0;
    const amount = overdueDays * 5000;
    await FineLedger.create({
      userId: borrower._id,
      loanItemId: item._id,
      reason: 'OVERDUE',
      overdueDays,
      amount,
      status: isPaid ? 'PAID' : 'UNPAID',
      paymentMethod: isPaid ? (i % 2 === 0 ? 'VIETQR_MOCK' : 'CASH') : null,
      paidAt: isPaid ? returnedAt : null,
      processedById: isPaid ? librarian._id : null,
      notes: marker,
    });
    created += 1;
  }

  const unpaidAgg = await FineLedger.aggregate([
    { $match: { status: 'UNPAID' } },
    { $group: { _id: '$userId', total: { $sum: '$amount' } } },
  ]);
  const unpaidMap = new Map(unpaidAgg.map((row) => [String(row._id), row.total]));
  const allUsers = await User.find({}).select('_id').lean();
  for (const u of allUsers) {
    await User.updateOne(
      { _id: u._id },
      { $set: { unpaidFineTotal: unpaidMap.get(String(u._id)) || 0 } }
    );
  }
  console.log(`[Seed] Seeded ${created} extra overdue fine records`);
}

const REAL_SAMPLE_DOCS = {
  'os-architecture-standard.pdf': {
    sampleFile: 'os-xv6-riscv.pdf',
    title: 'xv6: A Simple, Unix-like Teaching Operating System',
    authors: ['Russ Cox', 'Frans Kaashoek', 'Robert Morris'],
    category: 'Công nghệ Thông tin',
    publishYear: 2022,
    docType: 'TEXTBOOK',
    keywords: ['Hệ điều hành', 'Operating Systems', 'Unix', 'RISC-V', 'Virtual Memory', 'File System'],
    description:
      'Sách học hệ điều hành mã nguồn mở của MIT: tiến trình, bộ nhớ ảo, lập lịch, hệ thống tệp và đồng bộ trong xv6 trên RISC-V. Nguồn mở: https://pdos.csail.mit.edu/6.828/2022/xv6/book-riscv-rev3.pdf',
    linkedBookIsbn: null,
  },
  'modern-software-engineering.pdf': {
    sampleFile: 'scrum-guide-2020-us.pdf',
    title: 'The Scrum Guide 2020',
    authors: ['Ken Schwaber', 'Jeff Sutherland'],
    category: 'Kỹ thuật Phần mềm',
    publishYear: 2020,
    docType: 'TEXTBOOK',
    keywords: ['Agile', 'Scrum', 'Sprint', 'Product Backlog', 'Quản lý dự án phần mềm'],
    description:
      'Hướng dẫn Scrum 2020 chính thức: vai trò, sự kiện, tạo tác và nguyên tắc vận hành nhóm phát triển sản phẩm linh hoạt. Nguồn mở: https://scrumguides.org/docs/scrumguide/v2020/2020-Scrum-Guide-US.pdf',
    linkedBookIsbn: null,
  },
  'distributed-databases.pdf': {
    sampleFile: 'gaussdb-global.pdf',
    title: 'GaussDB-Global: A Geographically Distributed Database System',
    authors: ['Puya Memarzia', 'Huaxin Zhang', 'Kelvin Ho', 'Ronen Grosman', 'Jiang Wang'],
    category: 'Cơ sở Dữ liệu',
    publishYear: 2025,
    docType: 'TEXTBOOK',
    keywords: ['Cơ sở dữ liệu phân tán', 'Distributed Database', 'Replication', 'Sharding', 'Transaction', 'Consensus'],
    description:
      'Bài báo khoa học về kiến trúc cơ sở dữ liệu phân tán toàn cầu GaussDB-Global: nhân bản, đồng thuận, giao dịch phân tán và khả năng sẵn sàng cao. Nguồn mở: https://arxiv.org/pdf/2501.05295',
    linkedBookIsbn: null,
  },
  'ai-rag-systems.pdf': {
    sampleFile: 'rag-aigc-survey.pdf',
    title: 'Retrieval-Augmented Generation for AI-Generated Content: A Survey',
    authors: [
      'Penghao Zhao', 'Hailin Zhang', 'Qinhan Yu', 'Zhengren Wang', 'Yunteng Geng',
      'Fangcheng Fu', 'Ling Yang', 'Wentao Zhang', 'Jie Jiang', 'Bin Cui',
    ],
    category: 'Trí tuệ Nhân tạo',
    publishYear: 2024,
    docType: 'TEXTBOOK',
    keywords: ['RAG', 'Retrieval-Augmented Generation', 'LLM', 'Embedding', 'Vector Search', 'AI-Generated Content'],
    description:
      'Khảo sát toàn diện về Retrieval-Augmented Generation cho nội dung do AI tạo: kiến trúc, truy xuất, đánh giá và ứng dụng. Nguồn mở: https://arxiv.org/pdf/2402.19473',
    linkedBookIsbn: null,
  },
};

async function seedDigitalDocuments(userMap, bookByIsbn) {
  await fs.promises.mkdir(env.storagePdfsDir, { recursive: true });
  const uploader = userMap.get('librarian@smartlib.edu.vn') || userMap.get('admin@smartlib.edu.vn');
  const specs = buildPdfSpecs();

  for (const baseSpec of specs) {
    const realSample = REAL_SAMPLE_DOCS[baseSpec.key];
    const spec = realSample ? { ...baseSpec, ...realSample } : baseSpec;
    const filePath = path.join(env.storagePdfsDir, spec.key);
    let meta;
    let usedRealSample = false;
    if (realSample) {
      const samplePath = path.join(__dirname, 'samples', 'real', realSample.sampleFile);
      try {
        const pdfBytes = await fs.promises.readFile(samplePath);
        await fs.promises.writeFile(filePath, pdfBytes);
        const pdfDoc = await PDFDocument.load(pdfBytes);
        meta = {
          fileHashSha256: crypto.createHash('sha256').update(pdfBytes).digest('hex'),
          fileSizeBytes: pdfBytes.length,
          pageCount: pdfDoc.getPageCount(),
        };
        usedRealSample = true;
      } catch (err) {
        console.warn(
          `[Seed] Real sample ${realSample.sampleFile} not found, generating structured PDF for ${spec.key}`
        );
      }
    }
    if (!usedRealSample) {
      meta = await generateStructuredPdf(filePath, spec);
    }
    const linkedBook = spec.linkedBookIsbn ? bookByIsbn.get(spec.linkedBookIsbn) : null;
    const embText = [spec.title, spec.authors.join(' '), spec.category, spec.keywords.join(' '), spec.description].join(' ');
    const embedding = await embedText(embText);

    let doc = await DigitalDocument.findOne({ fileStorageKey: spec.key });
    if (!doc) {
      doc = await DigitalDocument.findOne({ fileHashSha256: meta.fileHashSha256 });
    }

    if (!doc) {
      doc = await DigitalDocument.create({
        title: spec.title,
        authors: spec.authors,
        docType: spec.docType,
        category: spec.category,
        publishYear: spec.publishYear,
        description: spec.description,
        keywords: spec.keywords,
        linkedBookTitleId: linkedBook ? linkedBook._id : null,
        fileStorageKey: spec.key,
        originalFileName: spec.key,
        fileSizeBytes: meta.fileSizeBytes,
        fileHashSha256: meta.fileHashSha256,
        pageCount: meta.pageCount,
        accessLevel: spec.accessLevel,
        previewPageLimit: spec.previewPageLimit || 10,
        ingestionStatus: 'PENDING',
        uploadedById: uploader._id,
        embedding,
      });
    } else {
      doc.title = spec.title;
      doc.authors = spec.authors;
      doc.category = spec.category;
      doc.keywords = spec.keywords;
      doc.description = spec.description;
      doc.linkedBookTitleId = linkedBook ? linkedBook._id : doc.linkedBookTitleId;
      doc.fileSizeBytes = meta.fileSizeBytes;
      doc.fileHashSha256 = meta.fileHashSha256;
      doc.pageCount = meta.pageCount;
      doc.accessLevel = spec.accessLevel;
      doc.previewPageLimit = spec.previewPageLimit || 10;
      if (!doc.embedding || doc.embedding.length === 0) {
        doc.embedding = embedding;
      }
      await doc.save();
    }

    // Run M4 ingestion synchronously so every document is READY with chunks & exact pdfPageNumber
    if (typeof triggerDocumentIngestion === 'function') {
      try {
        await triggerDocumentIngestion(doc._id, { sync: true });
      } catch (err) {
        console.warn(`[Seed] M4 ingestion warning for ${spec.key}:`, err.message);
      }
    } else {
      // Fallback chunking if M4 module is absent
      const existingChunks = await DocumentChunk.countDocuments({ documentId: doc._id });
      if (existingChunks === 0) {
        const chapters = [];
        const chunks = [];
        for (let i = 0; i < spec.pages.length; i += 1) {
          const p = spec.pages[i];
          const text = [p.heading, p.subheading, ...(p.paragraphs || [])].filter(Boolean).join('\n');
          const chunkEmb = await embedText(text);
          chunks.push({
            documentId: doc._id,
            chapterIndex: 1,
            chunkIndex: i,
            pdfPageStart: i + 1,
            pdfPageEnd: i + 1,
            printedPageLabel: (p.footerLabel || '').replace(/^Page\s+/i, ''),
            content: text,
            tokenEstimate: text.split(/\s+/).length,
            embedding: chunkEmb,
          });
        }
        chapters.push({
          chapterIndex: 1,
          title: spec.title,
          pdfPageStart: 1,
          pdfPageEnd: spec.pages.length,
        });
        await DocumentChunk.insertMany(chunks);
        doc.chapters = chapters;
        doc.ingestionStatus = 'READY';
        await doc.save();
      }
    }
  }
}

async function seedInitialSyllabusAnalyses(userMap, bookByIsbn) {
  const sv1 = userMap.get('sv1@smartlib.edu.vn');
  const sv2 = userMap.get('sv2@smartlib.edu.vn');
  const lecturer = userMap.get('user4@smartlib.edu.vn');

  const osBook = bookByIsbn.get('9786040001016');
  const silber = bookByIsbn.get('9780133591620');
  const tanenbaum = bookByIsbn.get('9780133594140');
  const seBook = bookByIsbn.get('9786040002020');
  const cleanArch = bookByIsbn.get('9780134494166');
  const aiBook = bookByIsbn.get('9786040004048');
  const aima = bookByIsbn.get('9780134610993');
  const dbBook = bookByIsbn.get('9786040003034');
  const ddia = bookByIsbn.get('9781449373320');

  const [osDoc, seDoc, aiDoc, dbDoc] = await Promise.all([
    DigitalDocument.findOne({ fileStorageKey: 'os-architecture-standard.pdf' }).lean(),
    DigitalDocument.findOne({ fileStorageKey: 'modern-software-microservices.pdf' }).lean(),
    DigitalDocument.findOne({ fileStorageKey: 'ai-rag-systems.pdf' }).lean(),
    DigitalDocument.findOne({ fileStorageKey: 'distributed-databases-acid.pdf' }).lean(),
  ]);

  if (!osBook || !sv1) return;

  // Replace old Raku pottery sample if present
  await SyllabusAnalysis.deleteMany({
    'unmatchedTopics.topicTitle': /Raku/i,
  });

  const existingCount = await SyllabusAnalysis.countDocuments({});
  if (existingCount >= 4) return;

  const specs = [
    {
      userId: sv1._id,
      sourceFileName: 'syllabus_it301_operating_systems.pdf',
      courseCode: 'IT301',
      courseName: 'Hệ điều hành & Kiến trúc Máy tính',
      extractedReferences: [
        { rawTitle: osBook.title, authors: osBook.authors.join(', '), isbn: osBook.isbn, matchedInLibrary: true },
        { rawTitle: silber?.title || 'Operating System Concepts', authors: 'Abraham Silberschatz', isbn: silber?.isbn || '', matchedInLibrary: true },
      ],
      weeklyTopics: [
        { weekLabel: 'Tuần 1', topicTitle: 'Tiến trình và Luồng (Process & Thread)', keywords: ['process', 'thread'] },
        { weekLabel: 'Tuần 2', topicTitle: 'Lập lịch CPU (CPU Scheduling)', keywords: ['cpu', 'scheduling'] },
        { weekLabel: 'Tuần 3', topicTitle: 'Two-Phase Locking và Xử lý Deadlock', keywords: ['two-phase', 'locking', 'deadlock'] },
      ],
      matchedRecommendations: [
        {
          bookTitleId: osBook._id,
          digitalDocumentId: osDoc ? osDoc._id : null,
          matchedTitle: osBook.title,
          matchedCategory: osBook.category,
          coverUrl: osBook.coverUrl || '',
          matchSource: 'EXPLICIT_REFERENCE',
          relevantWeeks: ['Tài liệu đề cương', 'Tuần 2: CPU Scheduling', 'Tuần 3: Deadlock & 2PL'],
          relevanceScore: 10,
          aiReason: `Khớp chính xác ISBN ${osBook.isbn} trong danh mục đề cương`,
          availabilityStatus: 'OUT_OF_STOCK',
          availableCopiesSnapshot: 0,
          shelfLocationLabel: 'Tầng 1 - Khu CNTT - Kệ A1 - Ngăn 1',
          earliestReturnDate: new Date(Date.now() + 4 * 86400000),
          substituteBooks: [silber, tanenbaum].filter(Boolean).map((b) => ({
            bookTitleId: b._id,
            title: b.title,
            coverUrl: b.coverUrl || '',
            availableCopies: b.availableCopies,
            shelfLocationLabel: 'Tầng 1 - Khu CNTT - Kệ A1',
          })),
        },
        ...(silber
          ? [
              {
                bookTitleId: silber._id,
                digitalDocumentId: null,
                matchedTitle: silber.title,
                matchedCategory: silber.category,
                coverUrl: silber.coverUrl || '',
                matchSource: 'EXPLICIT_REFERENCE',
                relevantWeeks: ['Tài liệu đề cương', 'Tuần 1: Process & Thread'],
                relevanceScore: 9.4,
                aiReason: 'Khớp tài liệu tham khảo chính trong đề cương IT301',
                availabilityStatus: silber.availableCopies > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
                availableCopiesSnapshot: silber.availableCopies,
                shelfLocationLabel: 'Tầng 1 - Khu CNTT - Kệ A1 - Ngăn 2',
                substituteBooks: [],
              },
            ]
          : []),
      ],
      unmatchedTopics: [
        {
          topicTitle: 'Thiết kế Vi mạch Bán dẫn VLSI & Kiến trúc SoC RISC-V Mở rộng',
          suggestedPurchaseTitle: 'Giáo trình Thiết kế Vi mạch VLSI & Hệ thống Nhúng RISC-V',
        },
      ],
    },
    ...(seBook
      ? [
          {
            userId: sv1._id,
            sourceFileName: 'syllabus_se402_software_architecture.docx',
            courseCode: 'SE402',
            courseName: 'Công nghệ Phần mềm Mới & Kiến trúc Microservices',
            extractedReferences: [
              { rawTitle: seBook.title, authors: seBook.authors.join(', '), isbn: seBook.isbn, matchedInLibrary: true },
            ],
            weeklyTopics: [
              { weekLabel: 'Tuần 1', topicTitle: 'Agile/Scrum & Clean Architecture', keywords: ['agile', 'clean architecture'] },
              { weekLabel: 'Tuần 2', topicTitle: 'Microservices, Event-Driven & CI/CD Pipeline', keywords: ['microservices', 'ci/cd'] },
            ],
            matchedRecommendations: [
              {
                bookTitleId: seBook._id,
                digitalDocumentId: seDoc ? seDoc._id : null,
                matchedTitle: seBook.title,
                matchedCategory: seBook.category,
                coverUrl: seBook.coverUrl || '',
                matchSource: 'EXPLICIT_REFERENCE',
                relevantWeeks: ['Tài liệu đề cương', 'Tuần 1: Clean Architecture', 'Tuần 2: Microservices'],
                relevanceScore: 9.8,
                aiReason: `Khớp chính xác ISBN ${seBook.isbn} trong danh mục đề cương`,
                availabilityStatus: seBook.availableCopies > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
                availableCopiesSnapshot: seBook.availableCopies,
                shelfLocationLabel: 'Tầng 1 - Khu KTPM - Kệ B1 - Ngăn 1',
                substituteBooks: cleanArch
                  ? [
                      {
                        bookTitleId: cleanArch._id,
                        title: cleanArch.title,
                        coverUrl: cleanArch.coverUrl || '',
                        availableCopies: cleanArch.availableCopies,
                        shelfLocationLabel: 'Tầng 1 - Khu KTPM - Kệ B1 - Ngăn 2',
                      },
                    ]
                  : [],
              },
            ],
            unmatchedTopics: [
              {
                topicTitle: 'Kiểm chứng Hình thức Phần mềm (Formal Verification với TLA+)',
                suggestedPurchaseTitle: 'Tài liệu Kiểm chứng Hình thức Hệ phân tán với TLA+',
              },
            ],
          },
        ]
      : []),
    ...(aiBook
      ? [
          {
            userId: sv1._id,
            sourceFileName: 'syllabus_ai405_rag_llm.txt',
            courseCode: 'AI405',
            courseName: 'Trí tuệ Nhân tạo Ứng dụng & Hệ thống RAG',
            extractedReferences: [
              { rawTitle: aiBook.title, authors: aiBook.authors.join(', '), isbn: aiBook.isbn, matchedInLibrary: true },
            ],
            weeklyTopics: [
              { weekLabel: 'Tuần 1', topicTitle: 'Mô hình Ngôn ngữ Lớn (LLM) & Embedding Vector', keywords: ['llm', 'embedding'] },
              { weekLabel: 'Tuần 2', topicTitle: 'Hybrid Search BM25 + Cosine RRF & Kiểm soát Trích dẫn', keywords: ['bm25', 'rag'] },
            ],
            matchedRecommendations: [
              {
                bookTitleId: aiBook._id,
                digitalDocumentId: aiDoc ? aiDoc._id : null,
                matchedTitle: aiBook.title,
                matchedCategory: aiBook.category,
                coverUrl: aiBook.coverUrl || '',
                matchSource: 'EXPLICIT_REFERENCE',
                relevantWeeks: ['Tài liệu đề cương', 'Tuần 2: Hybrid Search & RAG'],
                relevanceScore: 9.9,
                aiReason: `Khớp chính xác ISBN ${aiBook.isbn} trong đề cương AI405`,
                availabilityStatus: aiBook.availableCopies > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
                availableCopiesSnapshot: aiBook.availableCopies,
                shelfLocationLabel: 'Tầng 2 - Khu AI & Dữ liệu - Kệ D1 - Ngăn 1',
                substituteBooks: aima
                  ? [
                      {
                        bookTitleId: aima._id,
                        title: aima.title,
                        coverUrl: aima.coverUrl || '',
                        availableCopies: aima.availableCopies,
                        shelfLocationLabel: 'Tầng 2 - Khu AI & Dữ liệu - Kệ D1 - Ngăn 2',
                      },
                    ]
                  : [],
              },
            ],
            unmatchedTopics: [
              {
                topicTitle: 'Điện toán Lượng tử & Học máy Lượng tử với Qiskit',
                suggestedPurchaseTitle: 'Giáo trình Nhập môn Điện toán Lượng tử & Thuật toán Qiskit',
              },
            ],
          },
        ]
      : []),
    ...(dbBook && (sv2 || lecturer)
      ? [
          {
            userId: (sv2 || lecturer)._id,
            sourceFileName: 'syllabus_db302_distributed_data.pdf',
            courseCode: 'DB302',
            courseName: 'Cơ sở Dữ liệu Phân tán & Xử lý Dữ liệu Lớn',
            extractedReferences: [
              { rawTitle: dbBook.title, authors: dbBook.authors.join(', '), isbn: dbBook.isbn, matchedInLibrary: true },
            ],
            weeklyTopics: [
              { weekLabel: 'Tuần 1', topicTitle: 'Giao dịch ACID, Sharding & Định lý CAP', keywords: ['acid', 'sharding', 'cap'] },
            ],
            matchedRecommendations: [
              {
                bookTitleId: dbBook._id,
                digitalDocumentId: dbDoc ? dbDoc._id : null,
                matchedTitle: dbBook.title,
                matchedCategory: dbBook.category,
                coverUrl: dbBook.coverUrl || '',
                matchSource: 'EXPLICIT_REFERENCE',
                relevantWeeks: ['Tài liệu đề cương', 'Tuần 1: ACID & CAP'],
                relevanceScore: 9.7,
                aiReason: `Khớp chính xác ISBN ${dbBook.isbn} trong đề cương DB302`,
                availabilityStatus: dbBook.availableCopies > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
                availableCopiesSnapshot: dbBook.availableCopies,
                shelfLocationLabel: 'Tầng 2 - Khu Dữ liệu - Kệ C1 - Ngăn 1',
                substituteBooks: ddia
                  ? [
                      {
                        bookTitleId: ddia._id,
                        title: ddia.title,
                        coverUrl: ddia.coverUrl || '',
                        availableCopies: ddia.availableCopies,
                        shelfLocationLabel: 'Tầng 2 - Khu Dữ liệu - Kệ C1 - Ngăn 2',
                      },
                    ]
                  : [],
              },
            ],
            unmatchedTopics: [
              {
                topicTitle: 'Mật mã Hậu Lượng tử (Post-Quantum Cryptography) trong Lưu trữ Phân tán',
                suggestedPurchaseTitle: 'Chuyên khảo Mật mã Hậu Lượng tử & Bảo mật Dữ liệu',
              },
              {
                topicTitle: 'Thiết kế Vi mạch Bán dẫn VLSI & Kiến trúc SoC RISC-V Mở rộng',
                suggestedPurchaseTitle: 'Giáo trình Thiết kế Vi mạch VLSI & Hệ thống Nhúng RISC-V',
              },
            ],
          },
        ]
      : []),
  ];

  await SyllabusAnalysis.insertMany(specs);
}

async function seedNotificationsAuditAndExtras(userMap, bookByIsbn) {
  const admin = userMap.get('admin@smartlib.edu.vn');
  const librarian = userMap.get('librarian@smartlib.edu.vn');
  const sv1 = userMap.get('sv1@smartlib.edu.vn');
  const sv2 = userMap.get('sv2@smartlib.edu.vn');
  const sv3 = userMap.get('sv3@smartlib.edu.vn');
  const user4 = userMap.get('user4@smartlib.edu.vn');
  const now = Date.now();
  const HOUR = 3600000;
  const DAY = 86400000;

  // 1) Seed DAMAGED & LOST FineLedger entries so fine breakdown chart covers all 3 reasons
  const nonOverdueFineCount = await FineLedger.countDocuments({ reason: { $in: ['DAMAGED', 'LOST'] } });
  if (nonOverdueFineCount === 0 && librarian && sv2 && user4) {
    const returnedItems = await LoanItem.find({ status: 'RETURNED' }).limit(3).lean();
    if (returnedItems.length >= 2) {
      await FineLedger.insertMany([
        {
          userId: sv2._id,
          loanItemId: returnedItems[0]._id,
          reason: 'DAMAGED',
          overdueDays: 0,
          amount: 85000,
          status: 'PAID',
          paymentMethod: 'CASH',
          paidAt: new Date(now - 5 * DAY),
          processedById: librarian._id,
          notes: 'Bìa sách bị rách nhẹ khi hoàn trả (50% giá bìa)',
          createdAt: new Date(now - 5 * DAY),
        },
        {
          userId: user4._id,
          loanItemId: returnedItems[1]._id,
          reason: 'LOST',
          overdueDays: 0,
          amount: 175000,
          status: 'PAID',
          paymentMethod: 'VIETQR_MOCK',
          paidAt: new Date(now - 9 * DAY),
          processedById: librarian._id,
          notes: 'Đền bù mất sách bản in (100% giá bìa)',
          createdAt: new Date(now - 9 * DAY),
        },
      ]);
    }
  }

  // 2) Seed Notifications for all accounts so Bell popover is populated immediately
  const notifCount = await Notification.countDocuments({});
  if (notifCount === 0) {
    const notifs = [];
    if (sv1) {
      notifs.push(
        {
          userId: sv1._id,
          type: 'LOAN_DUE_SOON',
          title: 'Sách sắp đến hạn hoàn trả',
          message: 'Bạn đang có phiếu mượn sắp đến hạn trả trong 2 ngày tới. Có thể gia hạn trực tuyến tại mục Mượn sách.',
          link: '/my-loans',
          isRead: false,
          createdAt: new Date(now - 3 * HOUR),
        },
        {
          userId: sv1._id,
          type: 'SYSTEM',
          title: 'Hoàn tất phân tích đề cương SE402 & AI405',
          message: 'Hệ thống đã đối chiếu danh mục tài liệu tham khảo với kho sách giấy và kho PDF số.',
          link: '/syllabus',
          isRead: false,
          createdAt: new Date(now - 18 * HOUR),
        },
        {
          userId: sv1._id,
          type: 'LOAN_DUE',
          title: 'Xác nhận phiếu mượn thành công',
          message: 'Phiếu mượn tại quầy mượn trả đã được ghi nhận vào tài khoản bạn đọc 23110001.',
          link: '/my-loans',
          isRead: true,
          createdAt: new Date(now - 3 * DAY),
        }
      );
    }
    for (const reader of [sv2, sv3, user4].filter(Boolean)) {
      notifs.push(
        {
          userId: reader._id,
          type: 'LOAN_DUE_SOON',
          title: 'Nhắc lịch trả sách thư viện',
          message: 'Vui lòng kiểm tra hạn trả các cuốn sách đang mượn để tránh phát sinh phí trễ hạn 5.000đ/ngày.',
          link: '/my-loans',
          isRead: false,
          createdAt: new Date(now - 6 * HOUR),
        },
        {
          userId: reader._id,
          type: 'SYSTEM',
          title: 'Kho tài liệu số vừa cập nhật giáo trình mới',
          message: '54 tài liệu PDF chuyên ngành CNTT & Kinh tế đã sẵn sàng hỗ trợ hỏi đáp với Trợ lý AI.',
          link: '/digital',
          isRead: true,
          createdAt: new Date(now - 4 * DAY),
        }
      );
    }
    if (librarian) {
      notifs.push(
        {
          userId: librarian._id,
          type: 'SYSTEM',
          title: 'Cảnh báo 3 đầu sách đề cương đang hết bản in',
          message: 'Giáo trình Hệ Điều Hành & Kiến trúc Máy tính hiện còn 0 bản khả dụng trên kệ A1.',
          link: '/admin/analytics',
          isRead: false,
          createdAt: new Date(now - 2 * HOUR),
        },
        {
          userId: librarian._id,
          type: 'SYSTEM',
          title: 'Tổng hợp phiên giao dịch quầy mượn trả',
          message: 'Quầy lưu thông đã xử lý 99 lượt mượn/trả và đối soát sổ phạt tự động.',
          link: '/librarian/pos',
          isRead: false,
          createdAt: new Date(now - 1 * DAY),
        }
      );
    }
    if (admin) {
      notifs.push(
        {
          userId: admin._id,
          type: 'SYSTEM',
          title: 'Báo cáo điều hành & dự toán bổ sung sách sẵn sàng',
          message: 'Đã cập nhật dự báo số lượng bản sao cần mua bổ sung dựa trên lượt mượn và thiếu hụt đề cương.',
          link: '/admin/analytics',
          isRead: false,
          createdAt: new Date(now - 1 * HOUR),
        },
        {
          userId: admin._id,
          type: 'SYSTEM',
          title: 'Chính sách lịch nghỉ lễ đang có hiệu lực',
          message: 'Hệ thống tự động loại trừ Chủ nhật và 3 ngày lễ quốc gia khi tính phí phạt quá hạn.',
          link: '/admin/policies',
          isRead: true,
          createdAt: new Date(now - 2 * DAY),
        }
      );
    }
    if (notifs.length > 0) {
      await Notification.insertMany(notifs);
      console.log(`[Seed] Seeded ${notifs.length} Notifications`);
    }
  }

  // 3) Seed AuditLog entries so System Audit Log export (.xlsx) has realistic records
  const auditCount = await AuditLog.countDocuments({});
  if (auditCount === 0 && admin && librarian) {
    const anyBook = bookByIsbn.get('9786040001016') || (await BookTitle.findOne({}).lean());
    const anyFine = await FineLedger.findOne({ status: 'PAID' }).lean();
    const anyDoc = await DigitalDocument.findOne({}).lean();
    const anyTicket = await LoanTicket.findOne({}).lean();
    const policy = await SystemPolicy.findOne({}).lean();

    const auditEntries = [
      {
        actorId: admin._id,
        action: 'POLICY_UPDATE',
        targetType: 'SystemPolicy',
        targetId: policy?._id || null,
        metadata: { finePerDay: 5000, maxBorrowBooksStudent: 5, openingTime: '07:30' },
        ipAddress: '10.10.12.10',
        createdAt: new Date(now - 12 * DAY),
      },
      {
        actorId: librarian._id,
        action: 'BOOK_CREATE',
        targetType: 'BookTitle',
        targetId: anyBook?._id || null,
        metadata: { isbn: anyBook?.isbn || '9786040001016', copiesAdded: 3 },
        ipAddress: '172.16.4.21',
        createdAt: new Date(now - 10 * DAY),
      },
      {
        actorId: librarian._id,
        action: 'DOC_UPLOAD',
        targetType: 'DigitalDocument',
        targetId: anyDoc?._id || null,
        metadata: { fileName: 'os-architecture-standard.pdf', accessLevel: 'STREAM_ONLY' },
        ipAddress: '172.16.4.21',
        createdAt: new Date(now - 8 * DAY),
      },
      {
        actorId: librarian._id,
        action: 'LOAN_CHECKOUT',
        targetType: 'LoanTicket',
        targetId: anyTicket?._id || null,
        metadata: { borrowerCode: '23110001', totalItems: 2 },
        ipAddress: '172.16.4.22',
        createdAt: new Date(now - 6 * DAY),
      },
      {
        actorId: librarian._id,
        action: 'FINE_PAY_CASH',
        targetType: 'FineLedger',
        targetId: anyFine?._id || null,
        metadata: { amount: 85000, paymentMethod: 'CASH', reason: 'DAMAGED' },
        ipAddress: '172.16.4.22',
        createdAt: new Date(now - 5 * DAY),
      },
      {
        actorId: sv1?._id || librarian._id,
        action: 'FINE_PAY_VIETQR',
        targetType: 'FineLedger',
        targetId: anyFine?._id || null,
        metadata: { amount: 15000, paymentMethod: 'VIETQR_MOCK' },
        ipAddress: '192.168.1.108',
        createdAt: new Date(now - 3 * DAY),
      },
      {
        actorId: admin._id,
        action: 'USER_STATUS_CHANGE',
        targetType: 'User',
        targetId: sv3?._id || null,
        metadata: { status: 'ACTIVE', reason: 'Gia hạn thẻ bạn đọc năm học mới' },
        ipAddress: '10.10.12.10',
        createdAt: new Date(now - 2 * DAY),
      },
      {
        actorId: admin._id,
        action: 'ANALYTICS_NL_QUERY',
        targetType: 'Analytics',
        targetId: null,
        metadata: { query: 'Dự báo số lượng bản sách cần mua bổ sung học kỳ này', intent: 'RESTOCK_RECOMMENDATIONS' },
        ipAddress: '10.10.12.10',
        createdAt: new Date(now - 4 * HOUR),
      },
    ];
    await AuditLog.insertMany(auditEntries);
    console.log(`[Seed] Seeded ${auditEntries.length} AuditLog entries`);
  }

  // 4) Seed ReadingProgress & AiReadingSession for demo reader sv1 if sparse
  if (sv1) {
    const osDoc = await DigitalDocument.findOne({ fileStorageKey: 'os-architecture-standard.pdf' }).lean();
    const seDoc = await DigitalDocument.findOne({ fileStorageKey: 'modern-software-microservices.pdf' }).lean();
    if (osDoc) {
      await ReadingProgress.findOneAndUpdate(
        { userId: sv1._id, documentId: osDoc._id },
        {
          $setOnInsert: {
            userId: sv1._id,
            documentId: osDoc._id,
            lastReadPage: 8,
            bookmarks: [
              { pdfPageNumber: 7, label: 'Chương 1: Tiến trình & PCB' },
              { pdfPageNumber: 9, label: 'Chương 2: Deadlock & Two-Phase Locking' },
            ],
            highlights: [
              {
                pdfPageNumber: 8,
                quoteSnippet: 'Round-Robin (RR): Moi tien trinh nhan mot luong thoi gian co dinh goi la time quantum',
                note: 'Ôn tập kỹ công thức tính thời gian chờ trung binh cho thi cuối kỳ',
              },
            ],
            lastReadAt: new Date(now - 5 * HOUR),
          },
        },
        { upsert: true }
      );

      const sv1Sessions = await AiReadingSession.countDocuments({ userId: sv1._id, documentId: osDoc._id });
      if (sv1Sessions === 0) {
        await AiReadingSession.create({
          userId: sv1._id,
          documentId: osDoc._id,
          title: 'Ôn tập Lập lịch CPU & Phòng tránh Deadlock',
          messages: [
            {
              messageId: 'seed-msg-1',
              role: 'USER',
              mode: 'QA',
              content: 'So sánh thuật toán lập lịch FCFS, SJF và Round-Robin trong giáo trình?',
              createdAt: new Date(now - 5 * HOUR),
            },
            {
              messageId: 'seed-msg-2',
              role: 'ASSISTANT',
              mode: 'QA',
              content:
                'Theo giáo trình:\n- **FCFS (First-Come First-Served):** Tiến trình vào hàng đợi Ready trước được cấp CPU trước, đơn giản nhưng dễ gặp *hiệu ứng đoàn tàu (Convoy Effect)*.\n- **SJF (Shortest Job First):** Ưu tiên tiến trình có CPU burst tiếp theo ngắn nhất để tối thiểu hóa thời gian chờ trung bình.\n- **Round-Robin (RR):** Cấp định mức thời gian `time quantum` cố định (10–100ms) cho từng tiến trình để đảm bảo công bằng.',
              isAnsweredInBook: true,
              citations: [
                {
                  pdfPageNumber: 8,
                  printedPageLabel: '2',
                  quoteSnippet: 'Round-Robin (RR): Moi tien trinh nhan mot luong thoi gian co dinh goi la time quantum q',
                },
              ],
              suggestedFollowUps: [
                'Giao thức khóa hai pha Two-Phase Locking (2PL) gồm những pha nào?',
                'Cấu trúc khối PCB lưu những thông tin gì?',
              ],
              confidenceLevel: 'HIGH',
              confidenceScore: 0.94,
              createdAt: new Date(now - 5 * HOUR + 5000),
            },
          ],
        });
      }
    }
    if (seDoc) {
      await ReadingProgress.findOneAndUpdate(
        { userId: sv1._id, documentId: seDoc._id },
        {
          $setOnInsert: {
            userId: sv1._id,
            documentId: seDoc._id,
            lastReadPage: 4,
            bookmarks: [{ pdfPageNumber: 4, label: 'Kiến trúc Microservices & Clean Architecture' }],
            highlights: [],
            lastReadAt: new Date(now - 2 * DAY),
          },
        },
        { upsert: true }
      );
    }
  }
}

async function seedEngagementData(userMap) {
  const sv1 = userMap.get('sv1@smartlib.edu.vn');
  const sv2 = userMap.get('sv2@smartlib.edu.vn');
  const sv3 = userMap.get('sv3@smartlib.edu.vn');
  const user4 = userMap.get('user4@smartlib.edu.vn');
  const librarian = userMap.get('librarian@smartlib.edu.vn');
  if (!sv1 || !sv2 || !sv3 || !user4 || !librarian) return;

  const now = new Date();
  const DAY = 86400000;
  const HOUR = 3600000;

  const book1 =
    (await BookTitle.findOne({ isbn: '9786040001016' }).lean()) ||
    (await BookTitle.findOne({}).lean());
  const book2 =
    (await BookTitle.findOne({ isbn: '9786040002020' }).lean()) ||
    (await BookTitle.findOne({ isbn: { $ne: book1?.isbn } }).lean()) ||
    book1;
  const book3 =
    (await BookTitle.findOne({ isbn: '9786040003034' }).lean()) ||
    (await BookTitle.findOne({ isbn: { $nin: [book1?.isbn, book2?.isbn].filter(Boolean) } }).lean()) ||
    book1;

  const doc1 =
    (await DigitalDocument.findOne({ fileStorageKey: 'os-architecture-standard.pdf' }).lean()) ||
    (await DigitalDocument.findOne({ isArchived: false, isRevoked: false }).lean());
  const doc2 =
    (await DigitalDocument.findOne({ fileStorageKey: 'ai-rag-systems.pdf' }).lean()) ||
    (await DigitalDocument.findOne({
      _id: { $ne: doc1?._id },
      isArchived: false,
      isRevoked: false,
    }).lean()) ||
    doc1;

  // 1) Personal shelves (favorites, reading statuses, manual/highlight/AI notes)
  const shelfSpecs = [];
  if (book1) {
    shelfSpecs.push(
      {
        user: sv1,
        itemType: 'BOOK',
        item: book1,
        notes: [
          {
            text: 'Ôn kỹ Chương 2: Deadlock và Two-Phase Locking trước buổi thảo luận nhóm.',
            createdAt: new Date(now - 3 * HOUR),
          },
        ],
      },
      {
        user: sv2,
        itemType: 'BOOK',
        item: book1,
        notes: [],
      },
      {
        user: sv3,
        itemType: 'BOOK',
        item: book1,
        notes: [
          {
            text: 'Đã đọc xong, phần bài tập cuối chương khá sát đề thi cuối kỳ.',
            createdAt: new Date(now - 6 * DAY),
          },
        ],
      }
    );
  }
  if (book2) {
    shelfSpecs.push(
      {
        user: sv1,
        itemType: 'BOOK',
        item: book2,
        notes: [],
      },
      {
        user: user4,
        itemType: 'BOOK',
        item: book2,
        notes: [
          {
            text: 'Tham khảo thêm phần kiến trúc Microservices để làm đồ án.',
            createdAt: new Date(now - 2 * DAY),
          },
        ],
      }
    );
  }
  if (book3) {
    shelfSpecs.push({
      user: sv2,
      itemType: 'BOOK',
      item: book3,
      notes: [],
    });
  }
  if (doc1) {
    shelfSpecs.push(
      {
        user: sv1,
        itemType: 'DOCUMENT',
        item: doc1,
        notes: [
          {
            text: 'Round-Robin (RR): mỗi tiến trình nhận một lượng thời gian cố định gọi là time quantum.',
            createdAt: new Date(now - 5 * HOUR),
          },
          {
            text: 'Hỏi: So sánh FCFS, SJF và Round-Robin?\n\nĐáp: FCFS đơn giản nhưng dễ gặp Convoy Effect; SJF tối thiểu thời gian chờ trung bình; Round-Robin đảm bảo công bằng nhờ time quantum.',
            createdAt: new Date(now - 4 * HOUR),
          },
        ],
      },
      {
        user: sv2,
        itemType: 'DOCUMENT',
        item: doc1,
        notes: [
          {
            text: 'Tóm tắt chương 1 rất dễ hiểu, nên đọc kèm phần trắc nghiệm để nhớ lâu.',
            createdAt: new Date(now - 4 * DAY),
          },
        ],
      },
      {
        user: sv3,
        itemType: 'DOCUMENT',
        item: doc1,
        notes: [],
      }
    );
  }
  if (doc2) {
    shelfSpecs.push({
      user: sv1,
      itemType: 'DOCUMENT',
      item: doc2,
      notes: [],
    });
  }

  for (const spec of shelfSpecs) {
    const targetKey = `${spec.itemType}:${spec.item._id}`;
    await ShelfItem.findOneAndUpdate(
      { userId: spec.user._id, targetKey },
      {
        $setOnInsert: {
          userId: spec.user._id,
          itemType: spec.itemType,
          targetKey,
          bookTitleId: spec.itemType === 'BOOK' ? spec.item._id : null,
          digitalDocumentId: spec.itemType === 'DOCUMENT' ? spec.item._id : null,
          status: spec.status,
          isFavorite: spec.isFavorite,
          notes: spec.notes,
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  // 2) Document reviews (public reviews + one hidden review for moderation demo)
  const reviewSpecs = [
    {
      user: sv1,
      itemType: 'BOOK',
      item: book1,
      rating: 5,
      comment: 'Giáo trình trình bày dễ hiểu, ví dụ về PCB và Context Switch rất trực quan.',
    },
    {
      user: sv2,
      itemType: 'BOOK',
      item: book1,
      rating: 4,
      comment: 'Nội dung đầy đủ, phù hợp ôn thi cuối kỳ. Mong có thêm bài giải chi tiết.',
    },
    {
      user: sv3,
      itemType: 'BOOK',
      item: book1,
      rating: 5,
      comment: 'Tài liệu gợi ý của thư viện rất sát chương trình học.',
    },
    {
      user: user4,
      itemType: 'BOOK',
      item: book1,
      rating: 2,
      comment: 'Một số trang bị mờ, khó đọc khi mượn bản in.',
      isHidden: true,
      hiddenReason: 'Nội dung không phù hợp (dữ liệu minh họa kiểm duyệt)',
    },
    {
      user: sv1,
      itemType: 'BOOK',
      item: book2,
      rating: 4,
      comment: 'Kiến trúc Microservices được giải thích rõ ràng, có ví dụ thực tế.',
    },
    {
      user: user4,
      itemType: 'BOOK',
      item: book2,
      rating: 5,
      comment: 'Rất hữu ích cho đồ án môn Công nghệ phần mềm mới.',
    },
    {
      user: sv2,
      itemType: 'BOOK',
      item: book3,
      rating: 4,
      comment: 'Phần giao dịch ACID và khóa hai pha trình bày dễ theo dõi.',
    },
  ];
  if (doc1) {
    reviewSpecs.push(
      {
        user: sv1,
        itemType: 'DOCUMENT',
        item: doc1,
        rating: 5,
        comment: 'Bản PDF rõ nét, trích dẫn trang chính xác khi hỏi Trợ lý AI.',
      },
      {
        user: sv2,
        itemType: 'DOCUMENT',
        item: doc1,
        rating: 4,
        comment: 'Đọc trực tuyến tiện, tìm nhanh được nội dung trọng tâm.',
      }
    );
  }
  if (doc2) {
    reviewSpecs.push({
      user: sv3,
      itemType: 'DOCUMENT',
      item: doc2,
      rating: 5,
      comment: 'Rất thích tính năng tóm tắt chương và thẻ ghi nhớ của Trợ lý AI.',
    });
  }

  for (const spec of reviewSpecs) {
    if (!spec.item) continue;
    const targetKey = `${spec.itemType}:${spec.item._id}`;
    const isHidden = Boolean(spec.isHidden);
    await Review.findOneAndUpdate(
      { userId: spec.user._id, targetKey },
      {
        $setOnInsert: {
          userId: spec.user._id,
          itemType: spec.itemType,
          targetKey,
          bookTitleId: spec.itemType === 'BOOK' ? spec.item._id : null,
          digitalDocumentId: spec.itemType === 'DOCUMENT' ? spec.item._id : null,
          rating: spec.rating,
          comment: spec.comment,
          isHidden,
          hiddenReason: isHidden ? spec.hiddenReason || '' : '',
          hiddenById: isHidden ? librarian._id : null,
          hiddenAt: isHidden ? new Date(now - 2 * DAY) : null,
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  // 3) Support tickets & error reports across all workflow statuses
  const ticketSpecs = [
    {
      ticketCode: 'SP-SEED-001',
      user: sv1,
      type: 'ERROR',
      title: 'Trang 8 hiển thị mờ khi đọc PDF',
      description: 'Trang 8 của bản PDF trông bị mờ, khó đọc phần chữ nhỏ ở cuối trang.',
      itemType: 'DOCUMENT',
      item: doc1,
      status: 'IN_PROGRESS',
      handledById: librarian._id,
      resolutionNote: 'Thư viện đã ghi nhận và đang render lại trang 8 để kiểm tra.',
      createdAt: new Date(now - 1 * DAY),
      resolvedAt: null,
    },
    {
      ticketCode: 'SP-SEED-002',
      user: sv2,
      type: 'SUPPORT',
      title: 'Không gia hạn được sách',
      description: 'Mình bấm gia hạn nhưng hệ thống báo đã hết lượt gia hạn, nhờ thư viện kiểm tra giúp.',
      itemType: null,
      item: null,
      status: 'NEW',
      handledById: null,
      resolutionNote: '',
      createdAt: new Date(now - 5 * HOUR),
      resolvedAt: null,
    },
    {
      ticketCode: 'SP-SEED-003',
      user: sv3,
      type: 'ERROR',
      title: 'Một số trang sách in bị thiếu',
      description: 'Bản sách in mình mượn bị thiếu trang phần bài tập cuối chương.',
      itemType: 'BOOK',
      item: book1,
      status: 'RESOLVED',
      handledById: librarian._id,
      resolutionNote: 'Đã ghi nhận và bố trí bản sao khác còn nguyên vẹn cho bạn đọc.',
      createdAt: new Date(now - 5 * DAY),
      resolvedAt: new Date(now - 3 * DAY),
    },
    {
      ticketCode: 'SP-SEED-004',
      user: user4,
      type: 'SUPPORT',
      title: 'Hỏi cách lưu trích dẫn vào tủ sách cá nhân',
      description: 'Làm sao để lưu đoạn văn đang đọc vào tủ sách cá nhân?',
      itemType: null,
      item: null,
      status: 'RESOLVED',
      handledById: librarian._id,
      resolutionNote:
        'Bạn bôi đen đoạn văn trong trình đọc PDF rồi chọn “Lưu trích dẫn”, hoặc dùng nút lưu câu trả lời AI vào tủ sách.',
      createdAt: new Date(now - 3 * DAY),
      resolvedAt: new Date(now - 1 * DAY),
    },
  ];

  for (const spec of ticketSpecs) {
    await SupportTicket.findOneAndUpdate(
      { ticketCode: spec.ticketCode },
      {
        $setOnInsert: {
          ticketCode: spec.ticketCode,
          userId: spec.user._id,
          type: spec.type,
          title: spec.title,
          description: spec.description,
          itemType: spec.itemType,
          bookTitleId: spec.itemType === 'BOOK' ? spec.item?._id || null : null,
          digitalDocumentId: spec.itemType === 'DOCUMENT' ? spec.item?._id || null : null,
          relatedLabel: spec.item?.title || '',
          status: spec.status,
          handledById: spec.handledById,
          resolutionNote: spec.resolutionNote,
          resolvedAt: spec.resolvedAt,
          createdAt: spec.createdAt,
          updatedAt: spec.resolvedAt || spec.createdAt,
        },
      },
      { upsert: true, setDefaultsOnInsert: true, timestamps: false }
    );
  }

  // 4) Audit log samples for new moderation & ticket workflows
  const hiddenReview = book1
    ? await Review.findOne({
        userId: user4._id,
        targetKey: `BOOK:${book1._id}`,
        isHidden: true,
      }).lean()
    : null;
  if (hiddenReview) {
    const exists = await AuditLog.findOne({
      action: 'REVIEW_HIDE',
      targetId: hiddenReview._id,
    }).lean();
    if (!exists) {
      await AuditLog.create({
        actorId: librarian._id,
        action: 'REVIEW_HIDE',
        targetType: 'Review',
        targetId: hiddenReview._id,
        metadata: {
          rating: hiddenReview.rating,
          targetKey: hiddenReview.targetKey,
          reason: hiddenReview.hiddenReason,
        },
        ipAddress: '172.16.4.21',
        createdAt: new Date(now - 2 * DAY),
      });
    }
  }

  const resolvedTicket = await SupportTicket.findOne({ ticketCode: 'SP-SEED-003' }).lean();
  if (resolvedTicket) {
    const exists = await AuditLog.findOne({
      action: 'TICKET_STATUS_UPDATE',
      targetId: resolvedTicket._id,
    }).lean();
    if (!exists) {
      await AuditLog.create({
        actorId: librarian._id,
        action: 'TICKET_STATUS_UPDATE',
        targetType: 'SupportTicket',
        targetId: resolvedTicket._id,
        metadata: {
          ticketCode: resolvedTicket.ticketCode,
          status: resolvedTicket.status,
          type: resolvedTicket.type,
        },
        ipAddress: '172.16.4.21',
        createdAt: new Date(now - 3 * DAY),
      });
    }
  }

  console.log(
    `[Seed] Seeded engagement data: ${shelfSpecs.length} shelf items, ${reviewSpecs.length} reviews, ${ticketSpecs.length} support tickets`
  );
}

async function runSeed() {
  console.log('[Seed] Connecting to MongoDB...');
  await connectDB();

  const policy = await seedPolicy();
  console.log(`[Seed] SystemPolicy ready (${policy.key})`);

  const userMap = await seedUsers();
  console.log(`[Seed] Upserted ${userMap.size} demo users`);

  const bookByIsbn = await seedBooksAndCirculation(userMap);
  console.log(`[Seed] Seeded ${bookByIsbn.size} BookTitles & physical copies`);

  await seedRichCirculationData(userMap, bookByIsbn);
  await seedExtraOverdueFines(userMap, bookByIsbn);


  await seedDigitalDocuments(userMap, bookByIsbn);
  console.log('[Seed] Generated 4 academic PDFs & completed M4 ingestion');

  const samplesDir = path.resolve(__dirname, '../../seeds/samples');
  await generateSampleSyllabiFiles(samplesDir);
  console.log(`[Seed] Generated sample syllabus files in ${samplesDir}`);

  await seedInitialSyllabusAnalyses(userMap, bookByIsbn);
  console.log('[Seed] Seeded initial SyllabusAnalysis data');

  await seedNotificationsAuditAndExtras(userMap, bookByIsbn);
  console.log('[Seed] Seeded Notifications, AuditLogs, Fine varieties & Reader AI/Progress data');

  await seedUteExpansion();

  await seedEngagementData(userMap);

  const { markOverdueLoans } = require('../modules/m1-loans/m1.cron');
  await markOverdueLoans();

  await disconnectDB();
  console.log('[Seed] Completed successfully!');
}

if (require.main === module) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed] Failed:', err);
      process.exit(1);
    });
}

module.exports = {
  runSeed,
};
