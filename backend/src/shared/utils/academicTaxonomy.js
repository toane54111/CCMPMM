const { normalizeText } = require('../services/vectorSearch.service');

const UTE_FACULTY_RULES = [
  {
    faculty: 'Khoa Điện – Điện tử',
    keywords: [
      'dien tu',
      'tu dong hoa',
      'dieu khien',
      'plc',
      'scada',
      'vi dieu khien',
      'vien thong',
      'mach dien',
      'cong suat',
      'vlsi',
      'fpga',
      'iot cong nghiep',
    ],
  },
  {
    faculty: 'Khoa Cơ khí Chế tạo máy',
    keywords: [
      'co khi',
      'co dien tu',
      'robot',
      'che tao may',
      'cad',
      'cam',
      'cnc',
      'suc ben vat lieu',
      'thuy luc',
      'khi nen',
    ],
  },
  {
    faculty: 'Khoa Cơ khí Động lực',
    keywords: [
      'o to',
      'co khi dong luc',
      'dong luc',
      'dong co dot trong',
      'xe dien',
      'hybrid',
      'nhiet lanh',
      'truyen luc',
    ],
  },
  {
    faculty: 'Khoa Xây dựng',
    keywords: [
      'xay dung',
      'ket cau',
      'be tong',
      'kien truc',
      'bim',
      'revit',
      'nen mong',
      'co hoc dat',
    ],
  },
  {
    faculty: 'Khoa Kinh tế',
    keywords: [
      'kinh te',
      'quan tri',
      'tai chinh',
      'marketing',
      'logistics',
      'chuoi cung ung',
      'quan ly cong nghiep',
      'ke toan',
    ],
  },
  {
    faculty: 'Khoa Khoa học Ứng dụng',
    keywords: [
      'toan cao cap',
      'vat ly dai cuong',
      'hoa hoc',
      'khoa hoc ung dung',
      'tieng anh ky thuat',
    ],
  },
  {
    faculty: 'Khoa Công nghệ Thông tin',
    keywords: [
      'cong nghe thong tin',
      'khoa hoc may tinh',
      'kien truc may tinh',
      'he dieu hanh',
      'ky thuat phan mem',
      'co so du lieu',
      'tri tue nhan tao',
      'mang may tinh',
      'an toan thong tin',
      'khoa hoc du lieu',
    ],
  },
];

const VALID_BOOK_TYPES = new Set([
  'TEXTBOOK',
  'LECTURE_NOTES',
  'LAB_MANUAL',
  'THESIS',
  'RESEARCH_PAPER',
  'STANDARD',
  'REFERENCE',
]);

// Prefer a specific phrase ("cơ điện tử" before "điện tử") and the
// catalogued subject before hints in the title ("kiến trúc" in IT books).
const facultyPhrases = UTE_FACULTY_RULES
  .flatMap(({ faculty, keywords }) => keywords.map(keyword => ({ faculty, keyword })))
  .sort((a, b) => b.keyword.length - a.keyword.length);

function inferFacultyFromCategory(category = '', title = '') {
  for (const value of [category, title]) {
    const text = ` ${normalizeText(value)} `;
    const match = facultyPhrases.find(({ keyword }) => text.includes(` ${keyword} `));
    if (match) return match.faculty;
  }
  return 'Khoa Công nghệ Thông tin';
}

function resolveFaculty(record) {
  return String(record.faculty || '').trim() || inferFacultyFromCategory(record.category, record.title);
}

function resolveBookFields(book) {
  const type = String(book.bookType || '').trim().toUpperCase();
  return {
    faculty: resolveFaculty(book),
    bookType: VALID_BOOK_TYPES.has(type) ? type : inferBookTypeFromTitle(book.title),
  };
}

function buildTaxonomy(records) {
  const groups = new Map();
  const categories = new Set();
  for (const record of records) {
    const category = String(record.category || '').trim();
    if (!category) continue;
    const faculty = resolveFaculty(record);
    if (!groups.has(faculty)) groups.set(faculty, new Set());
    groups.get(faculty).add(category);
    categories.add(category);
  }
  const sorted = values => [...values].sort((a, b) => a.localeCompare(b, 'vi'));
  const faculties = sorted(groups.keys());
  return {
    faculties,
    categories: sorted(categories),
    taxonomy: Object.fromEntries(faculties.map(faculty => [faculty, sorted(groups.get(faculty))])),
  };
}

function inferBookTypeFromTitle(title = '', fallback = 'TEXTBOOK') {
  const norm = normalizeText(title);
  if (/\b(thi nghiem|thuc hanh|lab|practice|huong dan thuc hanh)\b/.test(norm)) {
    return 'LAB_MANUAL';
  }
  if (/\b(luan van|do an|khoa luan|thesis|capstone)\b/.test(norm)) {
    return 'THESIS';
  }
  if (/\b(bai giang|slide|lecture|guide)\b/.test(norm)) {
    return 'LECTURE_NOTES';
  }
  if (/\b(survey|systematic review|chuyen khao|bai bao|readings in)\b/.test(norm)) {
    return 'RESEARCH_PAPER';
  }
  if (/\b(tieu chuan|so tay|nist|handbook|cam nang)\b/.test(norm)) {
    return 'STANDARD';
  }
  if (/\b(giao trinh|textbook|nguyen ly|nhap mon|introduction to|foundations of|principles of)\b/.test(norm)) {
    return 'TEXTBOOK';
  }
  return VALID_BOOK_TYPES.has(fallback) ? fallback : 'REFERENCE';
}

module.exports = {
  VALID_BOOK_TYPES,
  inferFacultyFromCategory,
  inferBookTypeFromTitle,
  resolveFaculty,
  resolveBookFields,
  buildTaxonomy,
};

