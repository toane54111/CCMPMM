const { AppError } = require('./apiResponse');
const { SystemPolicy } = require('../../models');

/**
 * Format Date into local YYYY-MM-DD string.
 */
function formatLocalDate(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseTimeToMinutes(hhmm = '07:30') {
  const [hStr, mStr] = String(hhmm).split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) {
    return 7 * 60 + 30;
  }
  return h * 60 + m;
}

function setTimeOnDate(date, hhmm) {
  const [hStr, mStr] = String(hhmm).split(':');
  const d = new Date(date);
  d.setHours(Number(hStr) || 0, Number(mStr) || 0, 0, 0);
  return d;
}

/**
 * Retrieve singleton SystemPolicy document (creating default if missing).
 */
async function getPolicy() {
  let policy = await SystemPolicy.findOne({ key: 'DEFAULT_POLICY' }).lean();
  if (!policy) {
    const created = await SystemPolicy.findOneAndUpdate(
      { key: 'DEFAULT_POLICY' },
      { $setOnInsert: { key: 'DEFAULT_POLICY' } },
      { upsert: true, new: true }
    );
    policy = created.toObject();
  }
  // Older installations may have a policy predating digital lending.
  for (const key of ['maxDigitalLoansPerReader', 'digitalLoanDays', 'digitalRenewalDays',
    'digitalMaxRenewals', 'digitalRenewalWindowHours', 'digitalCooldownHours']) {
    policy[key] ??= SystemPolicy.schema.path(key).defaultValue;
  }
  return policy;
}

/**
 * Return true if the given date is an open library day (not in closedWeekdays or holidays).
 */
function isLibraryOpenDay(date, policy = {}) {
  const d = new Date(date);
  const closedWeekdays = Array.isArray(policy?.closedWeekdays) ? policy.closedWeekdays : [0];
  if (closedWeekdays.includes(d.getDay())) {
    return false;
  }

  const ymd = formatLocalDate(d);
  const holidays = Array.isArray(policy?.holidays) ? policy.holidays : [];
  const isHoliday = holidays.some((h) => h && h.date === ymd);
  return !isHoliday;
}

/**
 * Advance date forward until it lands on an open library day.
 */
function adjustDueDateToOpenDay(date, policy = {}) {
  const d = new Date(date);
  const closed = new Set(policy.closedWeekdays ?? [0]);
  const holidays = new Set((policy.holidays ?? []).map(h => h?.date));
  // Each week offers at least one opening unless a holiday consumes it.
  const limit = 7 * (holidays.size + 1);
  for (let i = 0; i < limit && Number.isFinite(d.getTime()); i += 1) {
    if (!closed.has(d.getDay()) && !holidays.has(formatLocalDate(d))) return d;
    d.setDate(d.getDate() + 1);
  }
  throw new AppError('Không tìm được ngày mở cửa để hẹn trả. Hãy kiểm tra lịch thư viện.', 400, 'NO_OPEN_DAY');
}

/**
 * Compute reservation hold expiration timestamp.
 * If placed outside opening hours or on a closed day, hold starts at the next valid opening morning.
 */
function computeReservationExpiry(now = new Date(), policy = {}) {
  const holdHours = Number(policy?.reservationHoldHours) > 0 ? Number(policy.reservationHoldHours) : 4;
  const openingTime = policy?.openingTime || '07:30';
  const closingTime = policy?.closingTime || '20:30';
  const openMins = parseTimeToMinutes(openingTime);
  const closeMins = parseTimeToMinutes(closingTime);

  const cursor = new Date(now);
  const curMins = cursor.getHours() * 60 + cursor.getMinutes();

  let holdStart;
  if (isLibraryOpenDay(cursor, policy) && curMins >= openMins && curMins < closeMins) {
    holdStart = new Date(cursor);
  } else {
    const candidate = setTimeOnDate(cursor, openingTime);
    if (!isLibraryOpenDay(cursor, policy) || curMins >= closeMins) {
      candidate.setDate(candidate.getDate() + 1);
    }
    holdStart = adjustDueDateToOpenDay(candidate, policy);
    holdStart = setTimeOnDate(holdStart, openingTime);
  }

  return new Date(holdStart.getTime() + holdHours * 60 * 60 * 1000);
}

/**
 * Count open library days strictly after dueDate up to and including returnedAt.
 */
function countOpenOverdueDays(dueDate, returnedAt = new Date(), policy = {}) {
  const due = new Date(dueDate);
  const ret = new Date(returnedAt);
  if (ret <= due) {
    return 0;
  }

  const dueStart = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const retStart = new Date(ret.getFullYear(), ret.getMonth(), ret.getDate());
  if (retStart <= dueStart) {
    return 0;
  }

  let openDays = 0;
  const cursor = new Date(dueStart);
  cursor.setDate(cursor.getDate() + 1);

  while (cursor <= retStart) {
    if (isLibraryOpenDay(cursor, policy)) {
      openDays += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return openDays;
}

/**
 * Compute overdue fine capped by fineCapPercent of copyPrice.
 */
function calculateOverdueFine(overdueDays, copyPrice, policy = {}) {
  if (!overdueDays || overdueDays <= 0) {
    return 0;
  }
  const finePerDay = policy?.finePerDay !== undefined ? Number(policy.finePerDay) : 5000;
  const fineCapPercent = policy?.fineCapPercent !== undefined ? Number(policy.fineCapPercent) : 100;
  const rawFine = Math.round(overdueDays * finePerDay);
  const price = Number(copyPrice) || 0;
  if (price <= 0) {
    return rawFine;
  }
  const cap = Math.round((price * fineCapPercent) / 100);
  return Math.min(rawFine, cap);
}

module.exports = {
  getPolicy,
  formatLocalDate,
  setTimeOnDate,
  isLibraryOpenDay,
  adjustDueDateToOpenDay,
  computeReservationExpiry,
  countOpenOverdueDays,
  calculateOverdueFine,
};
