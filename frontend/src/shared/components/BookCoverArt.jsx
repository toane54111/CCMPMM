import React, { useEffect, useMemo, useState } from 'react';
import { FilePdfOutlined } from '@ant-design/icons';
import { useThemeMode } from '../context/ThemeContext';

const ACADEMIC_PALETTES = [
  {
    key: 'sys',
    match: ['he dieu hanh', 'kien truc', 'nhung', 'phan cung', 'vi xu ly'],
    code: 'SYS',
    coverBg: 'linear-gradient(145deg, #0f172a 0%, #1e3a5f 100%)',
    studioBg: 'linear-gradient(180deg, #f1f5f9 0%, #e2e8f0 100%)',
    darkStudioBg: 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)',
    accent: '#93c5fd',
    band: '#2563eb',
  },
  {
    key: 'ai',
    match: ['tri tue nhan tao', 'hoc may', 'khoa hoc du lieu', 'ai', 'rag', 'nlp', 'thi giac'],
    code: 'AI·ML',
    coverBg: 'linear-gradient(145deg, #1e1b4b 0%, #4c1d95 100%)',
    studioBg: 'linear-gradient(180deg, #f5f3ff 0%, #ede9fe 100%)',
    darkStudioBg: 'linear-gradient(180deg, #241b3b 0%, #0f172a 100%)',
    accent: '#ddd6fe',
    band: '#7c3aed',
  },
  {
    key: 'swe',
    match: ['cong nghe phan mem', 'ky thuat phan mem', 'lap trinh', 'web', 'di dong', 'kiem thu'],
    code: 'SWE',
    coverBg: 'linear-gradient(145deg, #172554 0%, #1e40af 100%)',
    studioBg: 'linear-gradient(180deg, #eff6ff 0%, #dbeafe 100%)',
    darkStudioBg: 'linear-gradient(180deg, #172544 0%, #0f172a 100%)',
    accent: '#bfdbfe',
    band: '#3b82f6',
  },
  {
    key: 'data',
    match: ['co so du lieu', 'du lieu lon', 'sql', 'nosql', 'phan tich du lieu', 'thong tin'],
    code: 'DATA',
    coverBg: 'linear-gradient(145deg, #042f2e 0%, #115e59 100%)',
    studioBg: 'linear-gradient(180deg, #f0fdfa 0%, #ccfbf1 100%)',
    darkStudioBg: 'linear-gradient(180deg, #102a2e 0%, #0f172a 100%)',
    accent: '#99f6e4',
    band: '#0d9488',
  },
  {
    key: 'net',
    match: ['mang', 'an toan', 'bao mat', 'mat ma', 'cloud', 'dien toan dam may'],
    code: 'NET·SEC',
    coverBg: 'linear-gradient(145deg, #0c4a6e 0%, #164e63 100%)',
    studioBg: 'linear-gradient(180deg, #f0f9ff 0%, #e0f2fe 100%)',
    darkStudioBg: 'linear-gradient(180deg, #12283a 0%, #0f172a 100%)',
    accent: '#bae6fd',
    band: '#0284c7',
  },
  {
    key: 'sci',
    match: ['toan', 'xac suat', 'thong ke', 'vat ly', 'thuat toan', 'cau truc du lieu'],
    code: 'ALGO',
    coverBg: 'linear-gradient(145deg, #3b0764 0%, #701a75 100%)',
    studioBg: 'linear-gradient(180deg, #fdf4ff 0%, #fae8ff 100%)',
    darkStudioBg: 'linear-gradient(180deg, #2a1835 0%, #0f172a 100%)',
    accent: '#f5d0fe',
    band: '#a21caf',
  },
  {
    key: 'biz',
    match: ['kinh te', 'quan tri', 'marketing', 'tai chinh', 'ke toan', 'luat', 'logistics', 'cong nghiep'],
    code: 'ECON',
    coverBg: 'linear-gradient(145deg, #451a03 0%, #78350f 100%)',
    studioBg: 'linear-gradient(180deg, #fffbeb 0%, #fef3c7 100%)',
    darkStudioBg: 'linear-gradient(180deg, #2c2115 0%, #0f172a 100%)',
    accent: '#fde68a',
    band: '#d97706',
  },
  {
    key: 'eee',
    match: ['dien tu', 'tu dong hoa', 'dieu khien', 'plc', 'vi dieu khien', 'vien thong', 'cong suat'],
    code: 'EEE·AUTO',
    coverBg: 'linear-gradient(145deg, #064e3b 0%, #047857 100%)',
    studioBg: 'linear-gradient(180deg, #ecfdf5 0%, #d1fae5 100%)',
    darkStudioBg: 'linear-gradient(180deg, #0f2922 0%, #0f172a 100%)',
    accent: '#a7f3d0',
    band: '#10b981',
  },
  {
    key: 'mech',
    match: ['co khi', 'co dien tu', 'robot', 'cad', 'cnc', 'o to', 'dong luc', 'xe dien'],
    code: 'MECH·AUTO',
    coverBg: 'linear-gradient(145deg, #7c2d12 0%, #b45309 100%)',
    studioBg: 'linear-gradient(180deg, #fff7ed 0%, #ffedd5 100%)',
    darkStudioBg: 'linear-gradient(180deg, #2b1810 0%, #0f172a 100%)',
    accent: '#fed7aa',
    band: '#ea580c',
  },
  {
    key: 'civil',
    match: ['xay dung', 'ket cau', 'be tong', 'bim', 'kien truc', 'nen mong'],
    code: 'CIVIL·BIM',
    coverBg: 'linear-gradient(145deg, #1e293b 0%, #334155 100%)',
    studioBg: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)',
    darkStudioBg: 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)',
    accent: '#cbd5e1',
    band: '#64748b',
  },
];

function stripVietnamese(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function hashString(str = '') {
  let h = 0;
  const s = String(str);
  for (let i = 0; i < s.length; i += 1) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function resolveAcademicPalette(category = '', title = '') {
  const norm = stripVietnamese(`${category} ${title}`);
  for (const p of ACADEMIC_PALETTES) {
    if (p.match.some((kw) => norm.includes(kw))) {
      return p;
    }
  }
  const idx = hashString(category || title) % ACADEMIC_PALETTES.length;
  return ACADEMIC_PALETTES[idx];
}

export const BOOK_TYPE_LABELS = {
  TEXTBOOK: 'Giáo trình',
  LECTURE_NOTES: 'Bài giảng',
  LAB_MANUAL: 'Thực hành / Thí nghiệm',
  THESIS: 'Đồ án / Luận văn',
  RESEARCH_PAPER: 'Chuyên khảo / Bài báo',
  STANDARD: 'Tiêu chuẩn / Sổ tay',
  REFERENCE: 'Sách tham khảo',
};

const DOC_TYPE_SHORT = {
  TEXTBOOK: 'GIÁO TRÌNH',
  THESIS: 'ĐỒ ÁN',
  LECTURE_NOTES: 'BÀI GIẢNG',
  LAB_MANUAL: 'THỰC HÀNH',
  RESEARCH_PAPER: 'CHUYÊN KHẢO',
  STANDARD: 'TIÊU CHUẨN',
  REFERENCE: 'THAM KHẢO',
};

/**
 * Renders a real book cover (`coverUrl`) if available, or a realistic
 * academic publisher-style cover with spine crease and subject color coding.
 *
 * Variants:
 * - "studio": Full card top studio shelf (`h-40`) with centered 2:3 book + optional overlay slots
 * - "thumbnail": Compact `2:3` book cover (`w-20 h-28`) for horizontal cards (e.g. Digital Repo)
 * - "portrait": Standalone large `2:3` book cover (`w-40 sm:w-44`) for Book Detail page
 */
export default function BookCoverArt({
  title = 'Tài liệu học thuật',
  authors = [],
  category = '',
  coverUrl = '',
  publishYear,
  docType,
  variant = 'studio',
  topLeftBadge = null,
  topRightBadge = null,
  className = '',
}) {
  const { isDark } = useThemeMode();
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [coverUrl]);
  const palette = useMemo(() => resolveAcademicPalette(category, title), [category, title]);

  const authorLine = Array.isArray(authors)
    ? authors.filter(Boolean).join(', ')
    : String(authors || '');

  const showRealImg = Boolean(coverUrl && String(coverUrl).trim() && !imgFailed);
  const badgeCode = docType ? DOC_TYPE_SHORT[docType] || palette.code : palette.code;

  const renderBookObject = (sizeClass) => (
    <div
      className={`relative rounded-r-md rounded-l-[3px] overflow-hidden shadow-md select-none shrink-0 transition-transform duration-200 group-hover:scale-[1.03] ${sizeClass}`}
      style={{
        background: palette.coverBg,
      }}
    >
      {/* Realistic book spine highlight & crease */}
      <div
        className="absolute inset-y-0 left-0 w-2.5 z-10 pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, rgba(255,255,255,0.22) 0%, rgba(0,0,0,0.28) 48%, rgba(255,255,255,0.08) 75%, transparent 100%)',
        }}
      />

      {showRealImg ? (
        <img
          src={coverUrl}
          alt={title}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="relative w-full h-full pl-3.5 pr-2.5 py-2.5 flex flex-col justify-between text-white">
          {/* Subtle geometric decorative circle */}
          <div
            className="absolute -right-5 -bottom-5 w-20 h-20 rounded-full opacity-15 pointer-events-none"
            style={{ backgroundColor: palette.accent }}
          />
          <div
            className="absolute top-0 right-2.5 w-1.5 h-6 rounded-b-xs opacity-90"
            style={{ backgroundColor: palette.band }}
          />

          <div className="flex items-center justify-between gap-1">
            <span
              className="text-[9px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-xs"
              style={{
                backgroundColor: 'rgba(255,255,255,0.14)',
                color: palette.accent,
              }}
            >
              {badgeCode}
            </span>
            {docType && <FilePdfOutlined className="text-[11px] opacity-75" />}
          </div>

          <div className="my-auto py-1">
            <div className="font-semibold text-[11px] leading-snug line-clamp-3 text-white/95 drop-shadow-2xs">
              {title}
            </div>
          </div>

          <div className="pt-1 border-t border-white/15 flex items-center justify-between gap-1 text-[9px] text-white/75">
            <span className="truncate">{authorLine || category || 'SmartLib'}</span>
            {publishYear && <span className="shrink-0 font-mono">{publishYear}</span>}
          </div>
        </div>
      )}
    </div>
  );

  if (variant === 'mini') {
    return (
      <div className={`group shrink-0 ${className}`}>
        <div
          className="relative w-8 h-11 rounded-r-md rounded-l-[2px] overflow-hidden shadow-sm border border-black/10 flex items-center justify-center"
          style={{ background: palette.coverBg }}
        >
          <div className="absolute inset-y-0 left-0 w-1 z-10 bg-white/25 pointer-events-none" />
          {showRealImg ? (
            <img
              src={coverUrl}
              alt={title}
              loading="lazy"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[7px] font-bold text-white/90 tracking-wider">
              {badgeCode}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (variant === 'thumbnail') {
    return <div className={`group ${className}`}>{renderBookObject('w-20 h-28')}</div>;
  }

  if (variant === 'portrait') {
    return (
      <div className={`group inline-flex flex-col items-center ${className}`}>
        {renderBookObject('w-36 h-52 sm:w-40 sm:h-56')}
      </div>
    );
  }

  // Default: "studio" card header
  return (
    <div
      className={`relative h-36 w-full px-3.5 py-3 flex items-center justify-center overflow-hidden border-b ${
        isDark ? 'border-slate-700/80 bg-slate-800' : 'border-slate-100 bg-slate-100'
      } ${className}`}
      style={{ background: isDark ? '#1e293b' : '#f1f5f9' }}
    >
      {/* Top inside badges — max 2, cleanly bounded inside the card */}
      {(topLeftBadge || topRightBadge) && (
        <div className="absolute top-2.5 inset-x-2.5 z-20 flex items-start justify-between gap-1.5 pointer-events-none">
          <div>{topLeftBadge}</div>
          <div>{topRightBadge}</div>
        </div>
      )}

      {/* Subtle shelf shadow */}
      <div
        className={`absolute bottom-2.5 w-28 h-2 rounded-full blur-[3px] pointer-events-none ${
          isDark ? 'bg-black/45' : 'bg-slate-900/10'
        }`}
      />

      {renderBookObject('w-20 h-28 mt-2')}
    </div>
  );
}

