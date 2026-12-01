// Editable site settings (contact details, social links, notifications…) stored in the database.
// Secrets (bot token, mail password) are never sent back to the browser: an empty field keeps the saved value.
import { settingsSchema } from '../content/site.js';
import * as v from './validate.js';

export function createSettings(db) {
  const getAll = db.prepare('SELECT key, value FROM settings');
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  let cache = null;

  function load() {
    const out = Object.fromEntries(settingsSchema.map((f) => [f.key, f.default]));
    for (const row of getAll.all()) if (row.key in out) out[row.key] = row.value;
    return out;
  }

  return {
    get() {
      cache ??= load();
      return cache;
    },

    /**
     * Validates a submitted settings form. Returns { values, errors }.
     * `keys` limits it to the fields shown on that page, so other pages' values are left alone.
     */
    validate(body, keys = null) {
      const values = {};
      const errors = {};
      const current = this.get();
      for (const f of settingsSchema) {
        if (keys && !keys.includes(f.key)) continue;
        const raw = body[f.key];
        if (f.type === 'secret') {
          const t = typeof raw === 'string' ? raw.trim() : '';
          if (body[`${f.key}__clear`] === 'on') values[f.key] = '';
          else if (!t) values[f.key] = current[f.key] || '';
          else if (t.length > 300 || /[\s<>"']/.test(t)) errors[f.key] = 'القيمة غير صحيحة.';
          else values[f.key] = t;
        } else if (f.type === 'chatid') {
          const t = v.toLatinDigits(v.line(raw));
          if (t && !/^(?:-?\d{3,20}|@[A-Za-z0-9_]{5,32})$/.test(t)) errors[f.key] = 'رقم المحادثة أرقام فقط (ممكن يبدأ بـ -)، أو اسم قناة يبدأ بـ @.';
          else values[f.key] = t;
        } else if (f.type === 'host') {
          const t = v.line(raw).toLowerCase();
          if (t && !/^[a-z0-9.-]{3,120}$/.test(t)) errors[f.key] = 'اسم السيرفر غير صحيح، مثال: smtp.gmail.com';
          else values[f.key] = t;
        } else if (f.type === 'port') {
          const t = v.toLatinDigits(v.line(raw));
          if (t && !/^\d{2,5}$/.test(t)) errors[f.key] = 'المنفذ رقم، مثل 465 أو 587.';
          else values[f.key] = t;
        } else if (f.type === 'phone') {
          const t = v.line(raw);
          if (!t) values[f.key] = '';
          else {
            const p = v.phone(t);
            if (p) values[f.key] = p;
            else errors[f.key] = 'رقم غير صحيح. مثال: 07701234567';
          }
        } else if (f.type === 'email') {
          const e = v.email(raw);
          if (e === null) errors[f.key] = 'إيميل غير صحيح.';
          else values[f.key] = e;
        } else if (f.type === 'url') {
          const u = v.url(raw, { httpsOnly: true });
          if (u === null) errors[f.key] = 'لازم يكون رابط كامل يبدأ بـ https://';
          else values[f.key] = u;
        } else if (f.type === 'path') {
          const t = v.line(raw);
          if (t && (t.startsWith('//') || !/^\/[A-Za-z0-9/_#?=&.-]{0,200}$/.test(t))) errors[f.key] = 'لازم يكون رابط داخلي يبدأ بـ / مثل /packages';
          else values[f.key] = t;
        } else if (f.type === 'gaid') {
          const t = v.line(raw).toUpperCase();
          if (t && !/^G-[A-Z0-9]{4,15}$/.test(t)) errors[f.key] = 'المعرّف لازم يبدأ بـ G- مثل G-ABC123XYZ';
          else values[f.key] = t;
        } else if (f.type === 'pixel') {
          const t = v.toLatinDigits(v.line(raw));
          if (t && !/^\d{8,20}$/.test(t)) errors[f.key] = 'رقم البكسل أرقام فقط (عادةً 15–16 رقم).';
          else values[f.key] = t;
        } else if (f.type === 'short') {
          const t = v.line(raw);
          if (t.length > 12) errors[f.key] = 'قصير لو سمحت (الحد 12 حرف).';
          else values[f.key] = t;
        } else {
          const t = v.line(raw);
          if (t.length > 120) errors[f.key] = 'النص طويل (الحد 120 حرف).';
          else values[f.key] = t;
        }
      }
      return { values, errors };
    },

    save(values) {
      db.transaction(() => {
        for (const f of settingsSchema) if (f.key in values) upsert.run(f.key, values[f.key]);
      })();
      cache = null;
    },
  };
}
