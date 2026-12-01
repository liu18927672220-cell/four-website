#!/usr/bin/env node
// Builds a static, clickable preview of the public pages into ./preview
// (forms and the admin panel only work on the real server).
//   npm run preview:build
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const ROUTES = {
  '/': 'index.html',
  '/tech': 'tech.html',
  '/studio': 'studio.html',
  '/packages': 'packages.html',
  '/work': 'work.html',
  '/about': 'about.html',
  '/faq': 'faq.html',
  '/contact': 'contact.html',
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/contact/thanks': 'thanks.html',
};
const extraFor = (services) => [
  ['/contact/thanks?ref=F4-PREV42', 'thanks.html'],
  ['/this-page-does-not-exist', '404.html'],
  ...services.map((s) => [`/services/${encodeURIComponent(s.key)}`, `service-${s.key}.html`]),
];

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'preview');

function rewriteUrl(url) {
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  const m = url.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
  const [, p, query = '', hash = ''] = m;
  if (ROUTES[p]) return ROUTES[p] + hash;
  if (p.startsWith('/work/')) return 'work.html';
  if (p.startsWith('/services/')) return `service-${p.slice('/services/'.length)}.html` + hash;
  if (p.startsWith('/blog')) return 'index.html';
  if (/^\/(css|js|fonts|img|uploads)\//.test(p) || /^\/(favicon\.(ico|svg)|site\.webmanifest)$/.test(p)) {
    return p.slice(1) + query + hash;
  }
  return url;
}

function rewriteHtml(html) {
  html = html.replace(/(href|src|action)="([^"]*)"/g, (all, attr, url) => `${attr}="${rewriteUrl(url)}"`);
  html = html.replace(
    '<body>',
    '<body>\n<div class="preview-bar" role="note">نسخة معاينة للتصميم — نموذج الطلب ولوحة التحكم يشتغلون بعد نشر الموقع على السيرفر.</div>'
  );
  html = html.replace('</body>', '<script src="js/preview.js" defer></script>\n</body>');
  return html;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'four-preview-'));
  const config = loadConfig({ NODE_ENV: 'test', DATA_DIR: dir, SITE_URL: 'https://four.iq', LOG_REQUESTS: 'false' });
  const { app, ctx, close } = createApp(config, { log: { info() {}, warn() {}, error() {} } });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(path.join(root, 'public'), out, { recursive: true });

  // Fonts are referenced from CSS with absolute paths: make them relative to /css.
  const cssFile = path.join(out, 'css', 'site.css');
  fs.writeFileSync(cssFile, fs.readFileSync(cssFile, 'utf8').replace(/url\("\/fonts\//g, 'url("../fonts/'));
  fs.appendFileSync(
    cssFile,
    `
/* preview only */
.preview-bar { background: #ff6b3d; color: #06132a; text-align: center; font-weight: 700; font-size: 14px; padding: 8px 16px; }
.preview-note { margin-top: 12px; padding: 14px 16px; border-radius: 12px; background: rgba(25, 211, 197, .12); border: 1px solid rgba(25, 211, 197, .5); color: #fff; font-size: 15px; }
.preview-note a { text-decoration: underline; }
`
  );
  fs.writeFileSync(
    path.join(out, 'js', 'preview.js'),
    `(function () {
  var form = document.querySelector('[data-request-form]');
  if (!form) return;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = form.querySelector('[data-submit]');
    setTimeout(function () { if (btn) { btn.disabled = false; btn.textContent = 'أرسل الطلب'; } }, 0);
    var note = form.querySelector('.preview-note');
    if (!note) {
      note = document.createElement('p');
      note.className = 'preview-note';
      note.setAttribute('role', 'status');
      form.appendChild(note);
    }
    note.textContent = 'هذي نسخة معاينة، فالطلب ما ينرسل. على الموقع الحقيقي ينحفظ الطلب بلوحة التحكم ويوصلكم إشعار. ';
    var a = document.createElement('a');
    a.href = 'thanks.html';
    a.textContent = 'شوف صفحة الشكر اللي تظهر للزبون';
    note.appendChild(a);
  });
})();
`
  );

  const pages = [...Object.entries(ROUTES).filter(([p]) => p !== '/contact/thanks'), ...extraFor(ctx.content.services())];
  for (const [p, file] of pages) {
    const res = await fetch(base + p);
    const html = await res.text();
    fs.writeFileSync(path.join(out, file), rewriteHtml(html));
    console.log(`${res.status} ${p} -> ${file}`);
  }

  await new Promise((r) => server.close(r));
  close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Preview written to ' + out);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
