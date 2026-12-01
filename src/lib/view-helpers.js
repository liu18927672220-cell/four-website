// Helpers available inside every template.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Adds a content hash to CSS/JS URLs so browsers can cache them for a long time safely. */
export function assetVersioner(publicDir) {
  const cache = new Map();
  return function asset(urlPath) {
    if (!cache.has(urlPath)) {
      let v = 'dev';
      try {
        const buf = fs.readFileSync(path.join(publicDir, urlPath));
        v = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
      } catch {
        /* missing file: keep 'dev' */
      }
      cache.set(urlPath, `${urlPath}?v=${v}`);
    }
    return cache.get(urlPath);
  };
}

const dateFmt = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', {
  timeZone: 'Asia/Baghdad',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const dayFmt = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', {
  timeZone: 'Asia/Baghdad',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});

export function formatDateTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : dateFmt.format(d);
}

export function formatDay(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : dayFmt.format(d);
}

/** Pretty Iraqi number: +9647701234567 -> 0770 123 4567 */
export function prettyPhone(p) {
  const m = String(p || '').match(/^\+964(7\d{2})(\d{3})(\d{4})$/);
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : String(p || '');
}

export function waLink(p, text = '') {
  const digits = String(p || '').replace(/\D/g, '');
  if (!digits) return '';
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function telLink(p) {
  const clean = String(p || '').replace(/[^\d+]/g, '');
  return clean ? `tel:${clean}` : '';
}

/** Splits admin-written text into paragraphs (rendered escaped, never as HTML). */
export function paragraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export { icon, mark } from './icons.js';

/** Safe JSON for <script type="application/ld+json"> blocks. */
export function jsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/** Active state for navigation links. */
export function isActive(currentPath, href) {
  return href === '/' ? currentPath === '/' : currentPath === href || currentPath.startsWith(href + '/');
}
