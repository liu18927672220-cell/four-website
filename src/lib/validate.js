// Input cleaning and validation helpers. Everything a visitor or admin sends goes through these.

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
const ARABIC_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
const PERSIAN_DIGITS = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

export function toLatinDigits(s) {
  return s.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] ?? PERSIAN_DIGITS[d] ?? d);
}

/** Single-line text: strips control/bidi-override characters and collapses whitespace. */
export function line(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim();
}

/** Multi-line text: keeps line breaks, strips control characters, trims each line's end. */
export function block(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Normalises Iraqi mobile numbers to +9647XXXXXXXXX. Accepts other international numbers in +E.164 form. */
export function phone(value) {
  if (typeof value !== 'string') return null;
  const raw = toLatinDigits(value).replace(/[\s\-().]/g, '');
  const iq = raw.match(/^(?:\+964|00964|964)?0?(7\d{9})$/);
  if (iq) return '+964' + iq[1];
  const intl = raw.replace(/^00/, '+');
  if (/^\+[1-9]\d{7,14}$/.test(intl)) return intl;
  return null;
}

export function email(value) {
  const v = line(value).toLowerCase();
  if (!v) return '';
  if (v.length > 254) return null;
  return /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[a-z]{2,}$/i.test(v) ? v : null;
}

/** Accepts only absolute http(s) URLs. Returns '' for empty, null for invalid. */
export function url(value, { httpsOnly = false } = {}) {
  const v = line(value);
  if (!v) return '';
  if (v.length > 500) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' && (httpsOnly || u.protocol !== 'http:')) return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const SLUG_CHARS = 'a-z0-9\u0621-\u063A\u0641-\u064A';
const SLUG_RE = new RegExp(`^[${SLUG_CHARS}]+(?:-[${SLUG_CHARS}]+)*$`);

/** URL slugs: lowercase English letters, digits, Arabic letters and dashes. */
export function slug(value) {
  const v = line(value).toLowerCase();
  if (!v) return '';
  return SLUG_RE.test(v) && v.length <= 80 ? v : null;
}

/** Builds a slug from a title (keeps Arabic letters). */
export function slugify(title) {
  return line(title)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0640]/g, '') // harakat and tatweel
    .replace(new RegExp(`[^${SLUG_CHARS}]+`, 'g'), '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
}

export function intIn(value, min, max, fallback = 0) {
  const n = Number.parseInt(toLatinDigits(String(value ?? '')), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function oneOf(value, allowed, fallback = '') {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

export function manyOf(value, allowed) {
  const arr = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return [...new Set(arr.filter((v) => typeof v === 'string' && allowed.includes(v)))];
}

/** WhatsApp wa.me needs digits only, without + or leading zeros. */
export function waDigits(normalizedPhone) {
  return String(normalizedPhone || '').replace(/\D/g, '');
}
