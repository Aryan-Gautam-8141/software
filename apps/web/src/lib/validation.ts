/**
 * Shared client-side validation & formatting helpers (mirrors API validation.ts).
 */

/** Strips non-digits and clamps to at most 10 digits (handles pasting +91 / 0 prefixes). */
export function sanitizePhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length > 10 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 10);
}

/** Strips non-digits and clamps SIM/MSISDN/ICCID to at most 22 digits. */
export function sanitizeDigitsInput(raw: string, maxLen: number): string {
  return raw.replace(/\D/g, '').slice(0, maxLen);
}

export function extractPhoneDigits10(raw: string): string {
  let digits = (raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

export function isValidIndianPhone(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed || !/^[+\d\s\-()]+$/.test(trimmed)) return false;
  return /^[6-9]\d{9}$/.test(extractPhoneDigits10(trimmed));
}

export function formatPhoneDisplay(raw: string): string {
  if (!isValidIndianPhone(raw)) return raw || '—';
  const d = extractPhoneDigits10(raw);
  return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
}

export function isValidIndianDl(raw: string): boolean {
  const upper = (raw || '').trim().toUpperCase();
  if (!upper || !/^[A-Z0-9\s\-/]+$/.test(upper)) return false;
  const compact = upper.replace(/[\s\-/]/g, '');
  return /^[A-Z]{2}\d{2}[A-Z]?(?:19|20)\d{2}\d{6,7}$/.test(compact);
}

export function isValidIndianReg(raw: string): boolean {
  const compact = (raw || '').trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(compact) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(compact);
}

export function isValidSimNumber(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!/^[\d\s-]+$/.test(trimmed)) return false;
  return /^\d{10,22}$/.test(trimmed.replace(/\D/g, ''));
}

export function isValidRtoCode(raw: string): boolean {
  const compact = (raw || '').trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]{2}\d{2}$/.test(compact);
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((raw || '').trim());
}

/** Formats YYYY-MM-DD as "18 Feb 2028" (consistent across cards & tables). */
export function formatDateShort(ymd: string | undefined | null): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '—';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return ymd;
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
