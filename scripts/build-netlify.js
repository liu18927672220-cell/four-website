#!/usr/bin/env node
// Builds the static version of the site for Netlify (free hosting) and packs it into one ZIP:
//   npm run build:netlify
//   SITE_URL=https://my-name.netlify.app npm run build:netlify
//
// Output: dist/netlify/ (the site) and dist/four-site-netlify.zip (upload this to Netlify).
// The request form uses Netlify Forms. In Netlify, turn on Forms → "Enable form detection",
// upload the ZIP again, then add an email under Forms → "Submission notifications".
//
// The static site has no admin panel: contact details and social links are set here.
// Leave a value empty to hide it. Phone numbers like 07701234567, links must start with https://
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

const SITE_SETTINGS = {
  whatsapp: '',
  phone: '',
  email: '',
  instagram_tech: '',
  instagram_studio: '',
  tiktok: '',
  facebook: '',
  hours: '',
};

const SITE_URL = (process.env.SITE_URL || 'https://four-iq.netlify.app').replace(/\/+$/, '');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const out = path.join(distDir, 'netlify');
const zipFile = path.join(distDir, 'four-site-netlify.zip');

const pagesFor = (services) => [
  ['/', 'index.html'],
  ['/tech', 'tech.html'],
  ['/studio', 'studio.html'],
  ['/packages', 'packages.html'],
  ['/work', 'work.html'],
  ['/about', 'about.html'],
  ['/faq', 'faq.html'],
  ['/contact', 'contact.html'],
  ['/thanks', 'thanks.html'],
  ['/privacy', 'privacy.html'],
  ['/terms', 'terms.html'],
  ...services.map((s) => [`/services/${encodeURIComponent(s.key)}`, `services/${s.key}.html`]),
  ['/sitemap.xml', 'sitemap.xml'],
  ['/robots.txt', 'robots.txt'],
  ['/.well-known/security.txt', '.well-known/security.txt'],
];

// Files only the server version needs.
const SKIP_ASSETS = new Set(['css/admin.css', 'js/admin.js']);

function write(file, content) {
  const target = path.join(out, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

/** Netlify serves /tech from tech.html and / from index.html. Returns the file for a site path, or null. */
function fileFor(urlPath) {
  let p = decodeURIComponent(urlPath);
  if (p.endsWith('/')) p += 'index.html';
  const candidates = [p, `${p}.html`, `${p}/index.html`];
  for (const c of candidates) {
    const f = path.join(out, c);
    if (f.startsWith(out) && fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

/** Every internal link, image, script and #anchor in the built pages must exist. */
function checkLinks() {
  const problems = [];
  const htmlFiles = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (f.endsWith('.html')) htmlFiles.push(f);
    }
  };
  walk(out);
  const ids = new Map();
  const idsOf = (file) => {
    if (!ids.has(file)) ids.set(file, new Set([...fs.readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
    return ids.get(file);
  };
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    const rel = path.relative(out, file);
    for (const m of html.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) {
      const url = m[1].replace(/&amp;/g, '&');
      if (!url || /^(https?:|mailto:|tel:|data:)/.test(url)) continue;
      if (url.startsWith('#')) {
        if (url.length > 1 && !idsOf(file).has(url.slice(1))) problems.push(`${rel}: missing anchor ${url}`);
        continue;
      }
      if (!url.startsWith('/') || url.startsWith('//')) {
        problems.push(`${rel}: unexpected link ${url}`);
        continue;
      }
      const [beforeHash, hash] = url.split('#');
      const target = fileFor(beforeHash.split('?')[0]);
      if (!target) problems.push(`${rel}: broken link ${url}`);
      else if (hash && target.endsWith('.html') && !idsOf(target).has(hash)) problems.push(`${rel}: missing anchor ${url}`);
    }
  }
  // Fonts referenced from the stylesheet.
  const css = fs.readFileSync(path.join(out, 'css', 'site.css'), 'utf8');
  for (const m of css.matchAll(/url\("?([^")]+)"?\)/g)) {
    if (m[1].startsWith('/') && !fileFor(m[1])) problems.push(`css/site.css: missing ${m[1]}`);
  }
  return { problems, pages: htmlFiles.length };
}

function headersFile(csp) {
  return `# Security headers and caching for every page (Netlify reads this file automatically).
/*
  Content-Security-Policy: ${csp}
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()
  Referrer-Policy: strict-origin-when-cross-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY

# CSS and JS are linked with ?v=<hash>, so browsers may keep them for a year.
/css/*
  Cache-Control: public, max-age=31536000, immutable
/js/*
  Cache-Control: public, max-age=31536000, immutable
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/img/*
  Cache-Control: public, max-age=604800
`;
}

const REDIRECTS = `# Old address of the thank-you page on the server version.
/contact/thanks  /thanks  301
`;

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'four-netlify-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    SITE_URL,
    STATIC_MODE: 'netlify',
    SECURITY_CONTACT: `${SITE_URL}/contact`,
    LOG_REQUESTS: 'false',
    RATE_GLOBAL_PER_5MIN: '100000',
  });
  const { app, ctx, close } = createApp(config, { log: { info() {}, warn() {}, error: console.error } });

  // Apply SITE_SETTINGS with the same validation as the admin panel (phones become +964…).
  const { values, errors } = ctx.settings.validate({ ...ctx.settings.get(), ...SITE_SETTINGS });
  if (Object.keys(errors).length) throw new Error('Invalid SITE_SETTINGS: ' + JSON.stringify(errors));
  ctx.settings.save(values);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(zipFile, { force: true });
    fs.mkdirSync(out, { recursive: true });

    // Assets
    const settings = ctx.settings.get();
    if (!settings.ga_id && !settings.meta_pixel_id) SKIP_ASSETS.add('js/analytics.js');
    fs.cpSync(config.publicDir, out, {
      recursive: true,
      filter: (src) => !SKIP_ASSETS.has(path.relative(config.publicDir, src).split(path.sep).join('/')),
    });

    // Pages
    let csp = '';
    for (const [urlPath, file] of pagesFor(ctx.content.services())) {
      const res = await fetch(base + urlPath);
      if (res.status !== 200) throw new Error(`${urlPath} returned ${res.status}`);
      if (!csp && file.endsWith('.html')) {
        csp = (res.headers.get('content-security-policy') || '')
          .split(';')
          .map((d) => d.trim().replace(/\s+/g, ' '))
          .filter(Boolean)
          .join('; ');
      }
      write(file, Buffer.from(await res.arrayBuffer()));
      console.log(`200 ${urlPath} -> ${file}`);
    }
    const notFound = await fetch(base + '/__this-page-does-not-exist__');
    if (notFound.status !== 404) throw new Error(`404 page returned ${notFound.status}`);
    write('404.html', await notFound.text());
    console.log('404 -> 404.html');

    if (!csp) throw new Error('No Content-Security-Policy header found');
    write('_headers', headersFile(`${csp}; upgrade-insecure-requests`));
    write('_redirects', REDIRECTS);

    // The Netlify form must be in the HTML exactly once.
    const contact = fs.readFileSync(path.join(out, 'contact.html'), 'utf8');
    if ((contact.match(/data-netlify="true"/g) || []).length !== 1) throw new Error('contact.html must contain one Netlify form');

    const { problems, pages } = checkLinks();
    if (problems.length) throw new Error('Link check failed:\n  ' + problems.join('\n  '));
    console.log(`Link check: ${pages} pages, no broken links or anchors.`);

    // ZIP with the site files at the top level (what Netlify Drop expects).
    try {
      execFileSync('zip', ['-r', '-X', '-q', zipFile, '.'], { cwd: out });
      const kb = (fs.statSync(zipFile).size / 1024).toFixed(0);
      console.log(`\nSite: ${SITE_URL}\nFolder: ${out}\nZIP: ${zipFile} (${kb} KB)`);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      console.log(`\nSite: ${SITE_URL}\nFolder: ${out}\n(The zip tool is not installed: upload the folder above to Netlify Drop instead.)`);
    }
  } finally {
    await new Promise((r) => server.close(r));
    close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
