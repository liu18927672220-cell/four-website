#!/usr/bin/env node
// Netlify build step (npm run build:app): puts the static files (CSS, JS, fonts, images) in
// dist/public, where Netlify serves them directly from its CDN. Pages and the admin panel are
// served by the function in netlify/functions/app.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'public');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true });

fs.writeFileSync(
  path.join(out, '_headers'),
  `# Static files. CSS and JS are linked with ?v=<hash>, so they can be kept for a year.
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cross-Origin-Resource-Policy: same-origin
/css/*
  Cache-Control: public, max-age=31536000, immutable
/js/*
  Cache-Control: public, max-age=31536000, immutable
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/img/*
  Cache-Control: public, max-age=604800
`
);

for (const required of ['src/views/pages/home.ejs', 'src/views/admin/dashboard.ejs', 'src/netlify/setup-code.js']) {
  if (!fs.existsSync(path.join(root, required))) throw new Error(`Missing ${required}`);
}
const count = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
console.log(`Static files ready in dist/public (${count(out)} files).`);
