/**
 * Strict real-world Indian fleet validation & normalization helpers.
 * Used across all API Zod schemas and route handlers.
 */

/**
 * Normalizes an Indian mobile phone number.
 * Accepts: "9876543210", "09876543210", "919876543210", "+91-98765-43210", "+91 98765 43210".
 * Rejects anything that is not a valid 10-digit Indian mobile number (starting with 6-9).
 */
export function normalizeIndianPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Reject letters or unexpected punctuation (allow only digits, spaces, +, -, parentheses)
  if (!/^[+\d\s\-()]+$/.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91-${digits.slice(0, 5)}-${digits.slice(5)}`;
}

/** Extracts raw 10-digit Indian mobile digits for duplicate checks. */
export function phoneDigits10(raw: string): string {
  let digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/**
 * Validates Indian Driving License number (RTO format).
 * Examples: RJ14-2019-0041231, MH12 20180088124, DL-0420110149646, TN3620200033811.
 */
export function normalizeIndianDl(raw: string): string | null {
  const upper = raw.trim().toUpperCase();
  if (!upper) return null;
  if (!/^[A-Z0-9\s\-/]+$/.test(upper)) return null;
  const compact = upper.replace(/[\s\-/]/g, '');
  // State(2) + RTO(2) + optional series letter + Year(19xx/20xx) + 6-7 digits (total 14-16 chars)
  if (!/^[A-Z]{2}\d{2}[A-Z]?(?:19|20)\d{2}\d{6,7}$/.test(compact)) return null;
  return upper.replace(/\s+/g, '-');
}

/**
 * Validates Indian vehicle registration number (standard RTO or BH series).
 * Examples: RJ14 VT 1001, MH12AB1234, DL01C1234, 22 BH 1234 AA.
 */
export function normalizeIndianReg(raw: string): string | null {
  const upper = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!upper) return null;
  const compact = upper.replace(/[\s-]/g, '');
  const isStandard = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(compact);
  const isBhSeries = /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(compact);
  if (!isStandard && !isBhSeries) return null;
  return upper;
}

/**
 * Validates M2M SIM / MSISDN or ICCID (digits only, 10 to 22 digits).
 */
export function normalizeSimNumber(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^[\d\s-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (!/^\d{10,22}$/.test(digits)) return null;
  return digits;
}

/** Validates Indian RTO code (e.g. RJ-14, RJ14, MH04, DL-01). */
export function normalizeRtoCode(raw: string): string | null {
  const upper = raw.trim().toUpperCase();
  const compact = upper.replace(/[\s-]/g, '');
  if (!/^[A-Z]{2}\d{2}$/.test(compact)) return null;
  return `${compact.slice(0, 2)}-${compact.slice(2)}`;
}

/** Validates real calendar date (YYYY-MM-DD), rejecting e.g. 2026-02-31. */
export function isValidCalendarDate(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
