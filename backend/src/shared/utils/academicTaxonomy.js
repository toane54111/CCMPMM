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

function inferFacultyFromCategory(category = '', title = '') {
  const hay = normalizeText(`${category} ${title}`);
  for (const rule of UTE_FACULTY_RULES) {
    if (rule.keywords.some((kw) => hay.includes(kw))) {
      return rule.faculty;
    }
  }
  return 'Khoa Công nghệ Thông tin';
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
};

