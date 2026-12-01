// End-to-end tests: run with `npm test`.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/lib/passwords.js';
import { createFormTokens } from '../src/lib/form-token.js';
import * as v from '../src/lib/validate.js';
import { now } from '../src/db.js';

const quiet = { info() {}, warn() {}, error() {} };

async function startApp(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'four-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    DATA_DIR: dir,
    FORM_MIN_SECONDS: '0',
    RATE_FORM_PER_15MIN: '1000',
    RATE_LOGIN_PER_15MIN: '1000',
    RATE_GLOBAL_PER_5MIN: '100000',
    ADMIN_PATH: '/control',
    SITE_URL: 'http://127.0.0.1',
    LOG_REQUESTS: 'false',
    ...env,
  });
  const instance = createApp(config, { log: quiet });
  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    config,
    instance,
    base,
    async stop() {
      await new Promise((r) => server.close(r));
      instance.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

class Jar {
  constructor() {
    this.c = new Map();
  }
  store(res) {
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      const val = pair.slice(i + 1);
      if (!val || /expires=thu, 01 jan 1970/i.test(sc)) this.c.delete(k);
      else this.c.set(k, val);
    }
  }
  header() {
    return [...this.c].map(([k, val]) => `${k}=${val}`).join('; ');
  }
}

function form(obj) {
  const p = new URLSearchParams();
  for (const [k, val] of Object.entries(obj)) {
    if (Array.isArray(val)) val.forEach((x) => p.append(k, x));
    else p.append(k, val);
  }
  return p;
}

const csrfFrom = (html) => html.match(/name="_csrf" value="([^"]+)"/)[1];
const tokenFrom = (html) => html.match(/name="token" value="([^"]+)"/)[1];

let app;
let req;

before(async () => {
  app = await startApp();
  app.instance.db
    .prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
    .run('owner', await hashPassword('correct horse battery'), now());
  app.instance.db
    .prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)')
    .run('partner', await hashPassword('another long password'), now());
  req = async (jar, p, opts = {}) => {
    const headers = { ...(opts.headers || {}) };
    if (jar && jar.c.size) headers.cookie = jar.header();
    const res = await fetch(app.base + p, { redirect: 'manual', ...opts, headers });
    if (jar) jar.store(res);
    return res;
  };
});

after(async () => {
  await app.stop();
});

async function login(username = 'owner', password = 'correct horse battery') {
  const jar = new Jar();
  const page = await req(jar, '/control/login');
  const csrf = csrfFrom(await page.text());
  const res = await req(jar, '/control/login', { method: 'POST', body: form({ _csrf: csrf, username, password }) });
  return { jar, res };
}

async function submitLead(fields) {
  const page = await req(null, '/contact');
  const token = tokenFrom(await page.text());
  return req(null, '/contact', {
    method: 'POST',
    body: form({
      token,
      name: 'أحمد علي',
      phone: '0770 123 4567',
      services: ['tech-website', 'studio-reels'],
      contact_method: 'whatsapp',
      consent: 'on',
      ...fields,
    }),
  });
}

describe('validation helpers', () => {
  test('Iraqi phone numbers are normalised', () => {
    assert.equal(v.phone('07701234567'), '+9647701234567');
    assert.equal(v.phone('٠٧٧٠١٢٣٤٥٦٧'), '+9647701234567');
    assert.equal(v.phone('+964 770 123 4567'), '+9647701234567');
    assert.equal(v.phone('00964-7701234567'), '+9647701234567');
    assert.equal(v.phone('+971501234567'), '+971501234567');
    assert.equal(v.phone('12345'), null);
    assert.equal(v.phone('0770abc'), null);
  });

  test('urls and emails', () => {
    assert.equal(v.url('javascript:alert(1)'), null);
    assert.equal(v.url('https://example.com/x'), 'https://example.com/x');
    assert.equal(v.url('http://example.com', { httpsOnly: true }), null);
    assert.equal(v.email('Info@Four.IQ'), 'info@four.iq');
    assert.equal(v.email('bad@'), null);
  });

  test('text is cleaned of control and bidi-override characters', () => {
    assert.equal(v.line(' a‮b\u0000c  d '), 'abc d');
  });

  test('form tokens: too fast, invalid, replayed', async () => {
    const t = createFormTokens({ secret: Buffer.from('x'.repeat(32)), minSeconds: 1, maxHours: 1 });
    const tok = t.issue();
    assert.equal(t.check(tok), 'too_fast');
    assert.equal(t.check(tok.slice(0, -2) + 'aa'), 'invalid');
    assert.equal(t.check(''), 'missing');
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal(t.check(tok), 'ok');
    assert.equal(t.check(tok), 'replayed');
  });
});

describe('public site', () => {
  const pages = ['/', '/tech', '/studio', '/packages', '/work', '/about', '/faq', '/contact', '/privacy', '/terms'];

  test('all pages load with security headers and set no cookies', async () => {
    for (const p of pages) {
      const res = await req(null, p);
      assert.equal(res.status, 200, p);
      const csp = res.headers.get('content-security-policy');
      assert.match(csp, /default-src 'self'/, p);
      assert.match(csp, /frame-ancestors 'none'/, p);
      assert.match(csp, /script-src 'self'/, p);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.match(res.headers.get('permissions-policy'), /camera=\(\)/);
      assert.equal(res.headers.get('x-powered-by'), null);
      assert.equal(res.headers.getSetCookie().length, 0, `${p} must not set cookies`);
      const html = await res.text();
      assert.match(html, /<html lang="ar" dir="rtl">/);
      assert.doesNotMatch(html, /style="/, `${p} must not use inline styles (CSP)`);
      assert.doesNotMatch(html, /<script>(?!\s*$)/, `${p} must not use inline scripts (CSP)`);
    }
  });

  test('unknown pages return a friendly 404', async () => {
    const res = await req(null, '/does-not-exist');
    assert.equal(res.status, 404);
    assert.match(await res.text(), /هذي الصفحة مو موجودة/);
  });

  test('robots, sitemap, health check', async () => {
    const robots = await (await req(null, '/robots.txt')).text();
    assert.match(robots, /Sitemap: http:\/\/127\.0\.0\.1\/sitemap\.xml/);
    assert.doesNotMatch(robots, /control/, 'the admin path must not be advertised');
    const sitemap = await (await req(null, '/sitemap.xml')).text();
    assert.match(sitemap, /<loc>http:\/\/127\.0\.0\.1\/tech<\/loc>/);
    assert.equal((await req(null, '/healthz')).status, 200);
  });

  test('service links preselect the service in the form', async () => {
    const html = await (await req(null, '/contact?service=tech-store')).text();
    assert.match(html, /value="tech-store" data-service="tech-store" checked/);
    assert.doesNotMatch(html, /value="tech-website" data-service="tech-website" checked/);
  });
});

describe('request form', () => {
  test('a valid request is saved and shows a reference number', async () => {
    const res = await submitLead({ phone: '07801112233', message: 'أريد متجر' });
    assert.equal(res.status, 303);
    const loc = res.headers.get('location');
    assert.match(loc, /^\/contact\/thanks\?ref=F4-[A-Z2-9]{6}$/);
    const ref = loc.split('=')[1];
    const row = app.instance.db.prepare('SELECT * FROM leads WHERE ref = ?').get(ref);
    assert.equal(row.phone, '+9647801112233');
    assert.equal(row.services, 'tech-website,studio-reels');
    assert.equal(row.status, 'new');
    assert.equal(row.ip_hash.length, 24);
    const thanks = await (await req(null, loc)).text();
    assert.match(thanks, new RegExp(ref));
  });

  test('invalid input is rejected and safely echoed back', async () => {
    const res = await submitLead({ name: '<script>alert(1)</script>', phone: '123', services: [] });
    assert.equal(res.status, 422);
    const html = await res.text();
    assert.match(html, /رقم الهاتف غير صحيح/);
    assert.match(html, /اختر خدمة واحدة على الأقل/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  });

  test('consent is required, and email is required when chosen as contact method', async () => {
    const res = await submitLead({ phone: '07805556677', consent: '', contact_method: 'email' });
    assert.equal(res.status, 422);
    const html = await res.text();
    assert.match(html, /سياسة الخصوصية حتى نستلم طلبك/);
    assert.match(html, /اكتب بريدك الإلكتروني/);
  });

  test('missing or reused tokens are rejected', async () => {
    const noToken = await req(null, '/contact', {
      method: 'POST',
      body: form({ name: 'Bot', phone: '07701112222', services: 'tech-app', consent: 'on' }),
    });
    assert.equal(noToken.status, 422);

    const page = await req(null, '/contact');
    const token = tokenFrom(await page.text());
    const body = { token, name: 'سارة', phone: '07702223333', services: 'tech-app', consent: 'on' };
    assert.equal((await req(null, '/contact', { method: 'POST', body: form(body) })).status, 303);
    assert.equal((await req(null, '/contact', { method: 'POST', body: form({ ...body, phone: '07703334444' }) })).status, 422);
  });

  test('the honeypot silently drops bots', async () => {
    const before = app.instance.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n;
    const res = await submitLead({ website: 'http://spam.example', phone: '07709998888' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/contact/thanks');
    assert.equal(app.instance.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, before);
  });

  test('double submissions from the same phone are merged', async () => {
    const a = await submitLead({ phone: '07711111111' });
    const b = await submitLead({ phone: '07711111111' });
    assert.equal(a.headers.get('location'), b.headers.get('location'));
    assert.equal(app.instance.db.prepare('SELECT COUNT(*) AS n FROM leads WHERE phone = ?').get('+9647711111111').n, 1);
  });

  test('oversized bodies are refused', async () => {
    const res = await req(null, '/contact', { method: 'POST', body: form({ message: 'x'.repeat(30_000) }) });
    assert.equal(res.status, 413);
  });
});

describe('admin panel', () => {
  test('requires login, and admin pages are never indexed or cached', async () => {
    const res = await req(new Jar(), '/control');
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/control/login');
    const loginPage = await req(new Jar(), '/control/login');
    assert.equal(loginPage.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(loginPage.headers.get('cache-control'), 'no-store');
    const cookie = loginPage.headers.getSetCookie().join(';');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    assert.match(cookie, /Path=\/control/i);
  });

  test('login without a CSRF token is refused', async () => {
    const jar = new Jar();
    await req(jar, '/control/login');
    const res = await req(jar, '/control/login', {
      method: 'POST',
      body: form({ username: 'owner', password: 'correct horse battery' }),
    });
    assert.equal(res.status, 403);
  });

  test('wrong password is refused with a generic message', async () => {
    const { res } = await login('owner', 'wrong password here');
    assert.equal(res.status, 401);
    assert.match(await res.text(), /اسم المستخدم أو كلمة المرور غير صحيحة/);
    const unknown = await login('nobody', 'whatever password');
    assert.equal(unknown.res.status, 401);
  });

  test('accounts lock after repeated failures', async () => {
    for (let i = 0; i < 5; i++) await login('partner', 'not the password ' + i);
    const { res } = await login('partner', 'another long password');
    assert.equal(res.status, 429);
    app.instance.db.prepare("UPDATE admins SET locked_until = 0, failed_attempts = 0 WHERE username = 'partner'").run();
  });

  test('full admin workflow', async () => {
    // A lead with a spreadsheet formula in the name, to test CSV safety.
    await submitLead({ name: '=HYPERLINK("http://evil")', phone: '07712345678' });

    const { jar, res } = await login();
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/control');

    const dash = await req(jar, '/control');
    assert.equal(dash.status, 200);
    const dashHtml = await dash.text();
    assert.match(dashHtml, /قائمة تجهيز الموقع/);

    const leads = await (await req(jar, '/control/leads')).text();
    assert.match(leads, /أحمد علي/);
    const id = leads.match(/\/control\/leads\/(\d+)/)[1];

    // Update a lead
    const leadPage = await (await req(jar, `/control/leads/${id}`)).text();
    const csrf = csrfFrom(leadPage);
    const upd = await req(jar, `/control/leads/${id}`, {
      method: 'POST',
      body: form({ _csrf: csrf, status: 'contacted', notes: 'اتصلنا بيه' }),
    });
    assert.equal(upd.status, 303);
    assert.equal(app.instance.db.prepare('SELECT status FROM leads WHERE id = ?').get(id).status, 'contacted');

    // Search by phone (local format)
    const search = await (await req(jar, '/control/leads?q=07712345678')).text();
    assert.match(search, /HYPERLINK/);

    // CSV export neutralises formulas
    const csvBuf = Buffer.from(await (await req(jar, '/control/leads/export.csv')).arrayBuffer());
    assert.deepEqual([...csvBuf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'CSV starts with a BOM so Excel reads Arabic');
    const csv = csvBuf.toString('utf8');
    assert.match(csv, /"'=HYPERLINK\(""http:\/\/evil""\)"/);

    // Wrong CSRF token
    const bad = await req(jar, '/control/settings', { method: 'POST', body: form({ _csrf: 'nope', whatsapp: '07700000000' }) });
    assert.equal(bad.status, 403);

    // Cross-site origin
    const evil = await req(jar, '/control/settings', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      body: form({ _csrf: csrf, whatsapp: '07700000000' }),
    });
    assert.equal(evil.status, 403);

    // Multipart sent to a non-upload route cannot skip CSRF
    const fd = new FormData();
    fd.append('status', 'spam');
    const sneaky = await req(jar, `/control/leads/${id}/delete`, { method: 'POST', body: fd });
    assert.equal(sneaky.status, 403);
    assert.ok(app.instance.db.prepare('SELECT id FROM leads WHERE id = ?').get(id));

    // Settings: invalid URL rejected, valid values shown on the public site
    const settingsPage = await (await req(jar, '/control/settings')).text();
    const sCsrf = csrfFrom(settingsPage);
    const invalid = await req(jar, '/control/settings', {
      method: 'POST',
      body: form({ _csrf: sCsrf, whatsapp: '07701234567', instagram_tech: 'javascript:alert(1)' }),
    });
    assert.equal(invalid.status, 422);
    const ok = await req(jar, '/control/settings', {
      method: 'POST',
      body: form({
        _csrf: sCsrf,
        whatsapp: '0770 123 4567',
        email: 'info@four.iq',
        instagram_tech: 'https://www.instagram.com/fourtech.iq/',
      }),
    });
    assert.equal(ok.status, 303);
    const home = await (await req(null, '/')).text();
    assert.match(home, /https:\/\/wa\.me\/9647701234567/);
    assert.match(home, /https:\/\/www\.instagram\.com\/fourtech\.iq\//);
    const sec = await req(null, '/.well-known/security.txt');
    assert.equal(sec.status, 200);
    assert.match(await sec.text(), /mailto:info@four\.iq/);

    // Portfolio: upload an image
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#19D3C5' } }).png().toBuffer();
    const newPage = await (await req(jar, '/control/projects/new')).text();
    const pCsrf = csrfFrom(newPage);
    const up = new FormData();
    up.append('_csrf', pCsrf);
    up.append('title', 'Cafe Website');
    up.append('category', 'tech');
    up.append('summary', 'موقع لمقهى في بغداد مع قائمة طعام وحجز طاولات.');
    up.append('body', 'الفقرة الأولى.\n\nالفقرة الثانية <b>ليست HTML</b>.');
    up.append('published', 'on');
    up.append('featured', 'on');
    up.append('image', new Blob([png], { type: 'image/png' }), 'cafe.png');
    const created = await req(jar, '/control/projects', { method: 'POST', body: up });
    assert.equal(created.status, 303);
    const project = app.instance.db.prepare("SELECT * FROM projects WHERE slug = 'cafe-website'").get();
    assert.ok(project);
    assert.match(project.image, /^[a-f0-9]{24}\.webp$/);

    const work = await (await req(null, '/work')).text();
    assert.match(work, /Cafe Website/);
    const detail = await (await req(null, '/work/cafe-website')).text();
    assert.match(detail, /&lt;b&gt;ليست HTML&lt;\/b&gt;/);
    const img = await req(null, `/uploads/${project.image}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/webp');
    const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.exif, undefined);

    // Upload without CSRF is refused
    const noCsrf = new FormData();
    noCsrf.append('title', 'X project');
    noCsrf.append('category', 'tech');
    noCsrf.append('summary', 'summary text long enough');
    const refused = await req(jar, '/control/projects', { method: 'POST', body: noCsrf });
    assert.equal(refused.status, 403);

    // A fake image is rejected
    const fake = new FormData();
    fake.append('_csrf', pCsrf);
    fake.append('title', 'Fake');
    fake.append('category', 'studio');
    fake.append('summary', 'محاولة رفع ملف مو صورة');
    fake.append('image', new Blob(['<?php echo 1; ?>'], { type: 'image/png' }), 'shell.png');
    const fakeRes = await req(jar, '/control/projects', { method: 'POST', body: fake });
    assert.equal(fakeRes.status, 422);
    assert.match(await fakeRes.text(), /ليس صورة صالحة/);

    // Team member
    const tPage = await (await req(jar, '/control/team/new')).text();
    const tFd = new FormData();
    tFd.append('_csrf', csrfFrom(tPage));
    tFd.append('name', 'علي');
    tFd.append('role', 'مطوّر مواقع');
    const tRes = await req(jar, '/control/team', { method: 'POST', body: tFd });
    assert.equal(tRes.status, 303);
    assert.match(await (await req(null, '/about')).text(), /مطوّر مواقع/);

    // Add a second admin with a weak password → refused
    const aPage = await (await req(jar, '/control/admins')).text();
    const weak = await req(jar, '/control/admins', {
      method: 'POST',
      body: form({ _csrf: csrfFrom(aPage), username: 'newbie', password: 'short' }),
    });
    assert.equal(weak.status, 422);

    // Logout ends the session
    const out = await req(jar, '/control/logout', { method: 'POST', body: form({ _csrf: csrfFrom(aPage) }) });
    assert.equal(out.status, 303);
    const after = await req(jar, '/control');
    assert.equal(after.status, 303);
    assert.equal(after.headers.get('location'), '/control/login');
  });

  test('changing the password signs out other devices', async () => {
    const a = await login('partner', 'another long password');
    const b = await login('partner', 'another long password');
    const page = await (await req(a.jar, '/control/account')).text();
    const res = await req(a.jar, '/control/account/password', {
      method: 'POST',
      body: form({
        _csrf: csrfFrom(page),
        current: 'another long password',
        password: 'a brand new long password',
        confirm: 'a brand new long password',
      }),
    });
    assert.equal(res.status, 303);
    assert.equal((await req(a.jar, '/control')).status, 200);
    const other = await req(b.jar, '/control');
    assert.equal(other.status, 303, 'the other device must be logged out');
  });
});

describe('rate limiting', () => {
  test('the request form is limited per visitor', async () => {
    const limited = await startApp({ RATE_FORM_PER_15MIN: '2' });
    try {
      const codes = [];
      for (let i = 0; i < 3; i++) {
        const r = await fetch(limited.base + '/contact', { method: 'POST', body: form({ name: 'x' }), redirect: 'manual' });
        codes.push(r.status);
      }
      assert.deepEqual(codes, [422, 422, 429]);
    } finally {
      await limited.stop();
    }
  });
});

describe('notifications', () => {
  test('new requests are sent to Telegram as plain text', async () => {
    const { createNotifier } = await import('../src/lib/notify.js');
    const sent = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      sent.push({ url, body: JSON.parse(opts.body) });
      return new Response('{}', { status: 200 });
    };
    try {
      const n = createNotifier({ telegram: { token: 'T0KEN', chatId: '42' }, smtp: {} }, quiet);
      assert.equal(n.enabled, true);
      n.newLead(
        { ref: 'F4-TEST22', name: '<b>علي</b>', phone: '+9647701234567', email: '', business: '', message: 'مرحبا' },
        { services: 'متجر إلكتروني', budget: '', timeline: '', contactMethod: 'واتساب' },
        'https://four.iq/control/leads'
      );
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, 'https://api.telegram.org/botT0KEN/sendMessage');
      assert.equal(sent[0].body.chat_id, '42');
      assert.equal(sent[0].body.parse_mode, undefined, 'no markup parsing');
      assert.match(sent[0].body.text, /F4-TEST22/);
      assert.match(sent[0].body.text, /<b>علي<\/b>/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('notifications are off when nothing is configured', async () => {
    const { createNotifier } = await import('../src/lib/notify.js');
    const n = createNotifier({ telegram: { token: '', chatId: '' }, smtp: { host: '', to: '' } }, quiet);
    assert.equal(n.enabled, false);
  });
});

describe('blog formatting', () => {
  test('post text is escaped and only safe formatting is allowed', async () => {
    const { renderPost } = await import('../src/lib/markdown.js');
    const html = renderPost(
      [
        '## عنوان <script>alert(1)</script>',
        'فقرة فيها **عريض** و [رابط](https://four.iq/x?a=1&b=2) و [سيء](javascript:alert(1)).',
        '- نقطة أولى\n- نقطة <img src=x onerror=alert(1)>',
        '1. أولاً\n2. ثانياً',
        '<iframe src="https://evil.example"></iframe>',
      ].join('\n\n')
    );
    assert.match(html, /<h2>عنوان &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h2>/);
    assert.match(html, /<strong>عريض<\/strong>/);
    assert.match(html, /<a href="https:\/\/four\.iq\/x\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow">رابط<\/a>/);
    assert.doesNotMatch(html, /href="javascript/);
    assert.match(html, /<ul><li>نقطة أولى<\/li><li>نقطة &lt;img src=x onerror=alert\(1\)&gt;<\/li><\/ul>/);
    assert.match(html, /<ol><li>أولاً<\/li><li>ثانياً<\/li><\/ol>/);
    assert.doesNotMatch(html, /<iframe|<script|<img/);
  });
});

describe('agency features', () => {
  before(() => {
    // Earlier tests changed the settings: start from the defaults again.
    app.instance.db.prepare('DELETE FROM settings').run();
    app.instance.ctx.settings.save({});
  });

  test('every service has its own page with price and structured data', async () => {
    const { techServices, studioServices } = await import('../src/content/services.js');
    for (const s of [...techServices, ...studioServices]) {
      const res = await req(null, `/services/${s.key}`);
      assert.equal(res.status, 200, s.key);
      const html = await res.text();
      assert.match(html, /"@type":"Service"/);
      assert.ok(html.includes(s.title));
    }
    assert.equal((await req(null, '/services/nope')).status, 404);
    const web = await (await req(null, '/services/tech-website')).text();
    assert.match(web, /يبدأ من<\/small> <strong><bdi>450\$<\/bdi><\/strong>/);
    assert.match(web, /"offers":\{"@type":"Offer","price":450,"priceCurrency":"USD"\}/);
  });

  test('packages show prices, the launch offer and the service price list', async () => {
    const html = await (await req(null, '/packages')).text();
    assert.match(html, /id="offers"/);
    assert.match(html, /باقة الانطلاق كاملة بـ <bdi>480\$<\/bdi> بدل <bdi>600\$<\/bdi>/);
    assert.match(html, /<bdi class="price-now">480\$<\/bdi>\s*<del class="price-old"><bdi>600\$<\/bdi><\/del>/);
    assert.match(html, /390\$/);
    assert.match(html, /من <bdi>2,500\$<\/bdi>/);
  });

  test('blog stays hidden until the first post is published', async () => {
    assert.equal((await req(null, '/blog')).status, 404);
    assert.doesNotMatch(await (await req(null, '/')).text(), /href="\/blog"/);
  });

  test('admin publishes testimonials, client logos, stats and a blog post', async () => {
    const { jar } = await login();
    const png = await sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();

    // Testimonial
    let page = await (await req(jar, '/control/testimonials/new')).text();
    let fd = new FormData();
    fd.append('_csrf', csrfFrom(page));
    fd.append('name', 'أبو محمد');
    fd.append('role', 'صاحب مطعم');
    fd.append('quote', 'شغل مرتب وسريع، والموقع صار يجيبلنا طلبات كل يوم.');
    fd.append('rating', '5');
    fd.append('published', 'on');
    assert.equal((await req(jar, '/control/testimonials', { method: 'POST', body: fd })).status, 303);

    // Hidden testimonial
    fd = new FormData();
    fd.append('_csrf', csrfFrom(page));
    fd.append('name', 'مخفي');
    fd.append('quote', 'هذا الرأي ما لازم يظهر بالموقع أبداً.');
    assert.equal((await req(jar, '/control/testimonials', { method: 'POST', body: fd })).status, 303);

    // Client logo
    page = await (await req(jar, '/control/clients/new')).text();
    fd = new FormData();
    fd.append('_csrf', csrfFrom(page));
    fd.append('name', 'مطعم الكرادة');
    fd.append('logo', new Blob([png], { type: 'image/png' }), 'logo.png');
    assert.equal((await req(jar, '/control/clients', { method: 'POST', body: fd })).status, 303);

    // Stats + analytics
    const sPage = await (await req(jar, '/control/settings')).text();
    const bad = await req(jar, '/control/settings', {
      method: 'POST',
      body: form({ _csrf: csrfFrom(sPage), announcement_link: '//evil.example', ga_id: 'UA-123' }),
    });
    assert.equal(bad.status, 422);
    const current = app.instance.ctx.settings.get();
    const saved = await req(jar, '/control/settings', {
      method: 'POST',
      body: form({ ...current, _csrf: csrfFrom(sPage), stat1_value: '+25', stat1_label: 'مشروع منجز', ga_id: 'G-ABC1234', meta_pixel_id: '123456789012345' }),
    });
    assert.equal(saved.status, 303);

    // Blog post with an Arabic title
    page = await (await req(jar, '/control/posts/new')).text();
    fd = new FormData();
    fd.append('_csrf', csrfFrom(page));
    fd.append('title', 'ليش محلك يحتاج موقع إلكتروني؟');
    fd.append('category', 'tech');
    fd.append('body', '## المقدمة\n\nالناس اليوم تدوّر بالنت قبل لا تطلع من البيت. <script>alert(1)</script>\n\n- سبب أول\n- سبب ثاني');
    fd.append('published', 'on');
    assert.equal((await req(jar, '/control/posts', { method: 'POST', body: fd })).status, 303);
    const post = app.instance.db.prepare('SELECT * FROM posts').get();
    assert.equal(post.slug, 'ليش-محلك-يحتاج-موقع-إلكتروني');
    assert.ok(post.published_at);

    // Public site
    const homeRes = await req(null, '/');
    const home = await homeRes.text();
    assert.match(home, /أبو محمد/);
    assert.doesNotMatch(home, /هذا الرأي ما لازم يظهر/);
    assert.match(home, /وثقوا بنا/);
    assert.match(home, /\+25/);
    assert.match(home, /href="\/blog"/);
    assert.match(home, /js\/analytics\.js\?v=[a-f0-9]+" data-ga="G-ABC1234" data-pixel="123456789012345"/);
    assert.match(homeRes.headers.get('content-security-policy'), /script-src 'self' https:\/\/www\.googletagmanager\.com https:\/\/connect\.facebook\.net/);

    const list = await req(null, '/blog');
    assert.equal(list.status, 200);
    const article = await req(null, `/blog/${encodeURIComponent(post.slug)}`);
    assert.equal(article.status, 200);
    const articleHtml = await article.text();
    assert.match(articleHtml, /<h2>المقدمة<\/h2>/);
    assert.match(articleHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(articleHtml, /"@type":"BlogPosting"/);

    const rss = await (await req(null, '/blog/feed.xml')).text();
    assert.match(rss, /<title>ليش محلك يحتاج موقع إلكتروني؟<\/title>/);
    const sitemap = await (await req(null, '/sitemap.xml')).text();
    assert.ok(sitemap.includes(`/blog/${encodeURIComponent(post.slug)}`));
    assert.match(sitemap, /\/services\/studio-reels/);

    const privacy = await (await req(null, '/privacy')).text();
    assert.match(privacy, /Google Analytics/);
    assert.match(privacy, /Meta Pixel/);

    const thanks = await (await req(null, '/contact/thanks?ref=F4-ABCDEF')).text();
    assert.match(thanks, /<meta name="four-event" content="lead">/);
    const noRef = await (await req(null, '/contact/thanks')).text();
    assert.doesNotMatch(noRef, /four-event/);
  });
});

describe('static Netlify build', () => {
  let site;
  before(async () => {
    site = await startApp({ STATIC_MODE: 'netlify', SITE_URL: 'https://four-iq.netlify.app' });
  });
  after(async () => {
    await site.stop();
  });
  const get = (p) => fetch(site.base + p);

  test('the request form is a Netlify form with readable values and a honeypot', async () => {
    const html = await (await get('/contact')).text();
    assert.match(html, /<form class="request-form card" name="quote" method="post" action="\/thanks" accept-charset="utf-8" data-netlify="true" netlify-honeypot="website"/);
    assert.match(html, /name="website"/);
    assert.doesNotMatch(html, /name="token"/);
    assert.match(html, /name="services\[\]" value="متجر إلكتروني" data-service="tech-store"/);
    assert.match(html, /name="contact_method" value="واتساب" data-method="whatsapp" checked/);
    assert.match(html, /<option value="أقل من 500\$">/);
    assert.match(html, /name="consent" value="موافق" required/);
    assert.match(html, /name="ref" value="" data-ref-input/);
  });

  test('thanks page lives at /thanks and is not indexed', async () => {
    const res = await get('/thanks');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /data-ref-box hidden/);
    assert.match(html, /noindex/);
    assert.equal((await get('/contact/thanks')).status, 404);
    const robots = await (await get('/robots.txt')).text();
    assert.match(robots, /Disallow: \/thanks\n/);
    assert.match(robots, /Sitemap: https:\/\/four-iq\.netlify\.app\/sitemap\.xml/);
  });

  test('privacy policy describes Netlify hosting, not the admin panel', async () => {
    const html = await (await get('/privacy')).text();
    assert.match(html, /Netlify/);
    assert.doesNotMatch(html, /لوحة التحكم الخاصة بفريق Four/);
    assert.doesNotMatch(html, /بصمة رقمية مشفّرة/);
  });

  test('pages use the public address and the empty work page has no filter', async () => {
    const html = await (await get('/work')).text();
    assert.match(html, /<link rel="canonical" href="https:\/\/four-iq\.netlify\.app\/work">/);
    assert.doesNotMatch(html, /class="filter"/);
    assert.match(html, /مشاريعنا الأولى في الطريق/);
  });
});

describe('content management from the admin panel', () => {
  let jar;
  let csrf;
  before(async () => {
    ({ jar } = await login());
    csrf = csrfFrom(await (await req(jar, '/control/services')).text());
  });
  const post = (p, body) => req(jar, p, { method: 'POST', body: form({ _csrf: csrf, ...body }) });
  const idFrom = (res) => Number(res.headers.get('location').match(/\/(\d+)$/)?.[1]);

  test('seeded content is in the database and the pages show it', async () => {
    const list = await (await req(jar, '/control/services')).text();
    assert.match(list, /المتاجر الإلكترونية/);
    assert.match(list, /\/services\/studio-reels/);
    const contact = await (await req(null, '/contact')).text();
    assert.match(contact, /value="tech-store" data-service="tech-store"/);
    assert.match(contact, /value="package-start" data-service="package-start"/);
  });

  test('a new service gets its own page, shows in its branch, the form and the sitemap', async () => {
    const bad = await post('/control/services', { title: 'x', branch: '', summary: 'قصير', includes: '' });
    assert.equal(bad.status, 422);
    const badHtml = await bad.text();
    assert.match(badHtml, /اختر القسم/);
    assert.match(badHtml, /اكتب بند واحد على الأقل/);

    const res = await post('/control/services', {
      title: 'تصوير الأعراس والمناسبات',
      label: 'تصوير مناسبات',
      branch: 'studio',
      key: 'events-photo',
      icon: 'camera',
      summary: 'نصوّر مناسبتك بالكامل ونسلّمك صور وفيديو جاهزة خلال أسبوع.',
      includes: 'تصوير فوتو\nفيديو مونتاج\n\n  ألبوم رقمي  ',
      ideal_for: 'الأعراس والخطوبات وأعياد الميلاد',
      price_from: '300$',
      published: 'on',
      sort: '5',
    });
    assert.equal(res.status, 303);
    const dash = await (await req(jar, '/control/services')).text();
    assert.match(dash, /href="\/services\/events-photo" target="_blank"/, 'flash links to the new page');

    const page = await req(null, '/services/events-photo');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<h1>تصوير الأعراس والمناسبات<\/h1>/);
    assert.match(html, /<bdi>300\$<\/bdi>/);
    assert.match(html, /ألبوم رقمي/);
    assert.match(html, /"@type":"Service"/);
    assert.match(await (await req(null, '/studio')).text(), /تصوير الأعراس والمناسبات/);
    assert.match(await (await req(null, '/contact')).text(), /value="events-photo" data-service="events-photo"/);
    assert.match(await (await req(null, '/sitemap.xml')).text(), /\/services\/events-photo/);

    // Same key again is refused.
    const dup = await post('/control/services', { title: 'خدمة ثانية مكررة', branch: 'tech', key: 'events-photo', summary: 'وصف مختصر للخدمة هنا', includes: 'بند' });
    assert.equal(dup.status, 422);
    assert.match(await dup.text(), /هذا الرابط مستخدم/);

    // Hide it: page gone, not offered in the form.
    const id = app.instance.db.prepare("SELECT id FROM services WHERE key = 'events-photo'").get().id;
    const hide = await post(`/control/services/${id}`, {
      title: 'تصوير الأعراس والمناسبات', branch: 'studio', icon: 'camera',
      summary: 'نصوّر مناسبتك بالكامل ونسلّمك صور وفيديو جاهزة خلال أسبوع.', includes: 'تصوير فوتو', price_from: '350$',
    });
    assert.equal(hide.status, 303);
    assert.equal((await req(null, '/services/events-photo')).status, 404);
    assert.doesNotMatch(await (await req(null, '/contact')).text(), /events-photo/);

    // A lead that asked for it still shows a readable name, and the filter works.
    await submitLead({ phone: '07501112222', services: ['tech-store'] });
    const leadsHtml = await (await req(jar, '/control/leads?service=tech-store')).text();
    assert.match(leadsHtml, /الخدمة: <span class="a-chip">متجر إلكتروني/);
    assert.match(leadsHtml, /0750 111 2222/);
    const none = await (await req(jar, '/control/leads?service=studio-branding')).text();
    assert.doesNotMatch(none, /0750 111 2222/);

    const del = await post(`/control/services/${id}/delete`, {});
    assert.equal(del.status, 303);
    assert.equal(app.instance.db.prepare("SELECT COUNT(*) AS n FROM services WHERE key = 'events-photo'").get().n, 0);
  });

  test('package prices and offers', async () => {
    const growth = app.instance.db.prepare("SELECT * FROM packages WHERE key = 'package-growth'").get();
    const bad = await post(`/control/packages/${growth.id}`, { name: 'باقة النمو', price: '', offer_price: '300$', includes: 'بند' });
    assert.equal(bad.status, 422);
    assert.match(await bad.text(), /اكتب السعر الأصلي أولاً/);
    const ok = await post(`/control/packages/${growth.id}`, {
      name: 'باقة النمو', audience: growth.audience, period: 'شهرياً', accent: 'both', price: '400$', offer_price: '320$',
      includes: growth.includes, recommended: 'on', published: 'on', sort: '20',
    });
    assert.equal(ok.status, 303);
    const pkgs = await (await req(null, '/packages')).text();
    assert.match(pkgs, /<bdi class="price-now">320\$<\/bdi>\s*<del class="price-old"><bdi>400\$<\/bdi><\/del>/);
    assert.match(await (await req(null, '/')).text(), /320\$/);

    // An offer with {offer} hides itself when the package has no offer price.
    const start = app.instance.db.prepare("SELECT * FROM packages WHERE key = 'package-start'").get();
    assert.match(pkgs, /باقة الانطلاق كاملة بـ <bdi>480\$<\/bdi> بدل <bdi>600\$<\/bdi>/);
    await post(`/control/packages/${start.id}`, { name: start.name, audience: start.audience, period: start.period, accent: start.accent, price: '600$', offer_price: '', includes: start.includes, published: 'on', sort: '10' });
    assert.doesNotMatch(await (await req(null, '/packages')).text(), /خصم الافتتاح على باقة الانطلاق/);
    const offersAdmin = await (await req(jar, '/control/offers')).text();
    assert.match(offersAdmin, /مخفي تلقائياً/);

    const missingPkg = await post('/control/offers', { title: 'عرض تجربة', text: 'ادفع {price} بس', icon: 'bolt', published: 'on' });
    assert.equal(missingPkg.status, 422);
    assert.match(await missingPkg.text(), /اختر الباقة/);
    const plain = await post('/control/offers', { title: 'شهر مجاني للصيانة', text: 'أول شهر صيانة واستضافة مجاناً لكل موقع جديد.', icon: 'shield', service: 'tech-hosting', cta: 'اطلبه', published: 'on' });
    assert.equal(plain.status, 303);
    const after = await (await req(null, '/packages')).text();
    assert.match(after, /شهر مجاني للصيانة/);
    assert.match(after, /href="\/contact\?service=tech-hosting#request">اطلبه/);
  });

  test('FAQ items show on their pages and in structured data', async () => {
    const res = await post('/control/faqs', { grp: 'tech', question: 'هل تسوون تطبيقات للآيفون؟', answer: 'نعم، لأندرويد و iPhone.', published: 'on', sort: '1' });
    assert.equal(res.status, 303);
    assert.match(await (await req(null, '/tech')).text(), /هل تسوون تطبيقات للآيفون؟/);
    const faq = await (await req(null, '/faq')).text();
    assert.match(faq, /"name":"هل تسوون تطبيقات للآيفون؟"/);
    const id = app.instance.db.prepare("SELECT id FROM faqs WHERE question LIKE 'هل تسوون تطبيقات%'").get().id;
    await post(`/control/faqs/${id}`, { grp: 'tech', question: 'هل تسوون تطبيقات للآيفون؟', answer: 'نعم، لأندرويد و iPhone.', sort: '1' });
    assert.doesNotMatch(await (await req(null, '/faq')).text(), /هل تسوون تطبيقات للآيفون؟/);
  });

  test('dashboard: stats, chart, breakdowns and content blocks', async () => {
    const html = await (await req(jar, '/control')).text();
    assert.match(html, /الطلبات آخر 30 يوم/);
    assert.match(html, /<svg viewBox="0 -14 600 184" role="img"/);
    assert.match(html, /<rect class="a-bar" /);
    assert.match(html, /أكثر الخدمات طلباً/);
    assert.match(html, /href="\/control\/leads\?service=tech-store"/);
    assert.match(html, /href="\/control\/services">/);
    assert.match(html, /<span class="a-count" title="طلبات جديدة">\d+<\/span>/);
    assert.doesNotMatch(html, /style="/, 'no inline styles (blocked by the CSP)');
  });

  test('notifications: Telegram is connected from the panel and secrets are never shown', async () => {
    const realFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (!u.startsWith('https://api.telegram.org/')) return realFetch(url, opts);
      calls.push({ url: u, body: opts?.body ? JSON.parse(opts.body) : null });
      if (u.endsWith('/getUpdates')) {
        return Response.json({ ok: true, result: [{ update_id: 1, message: { chat: { id: 987654321, first_name: 'عبدالله' } } }] });
      }
      return Response.json({ ok: true });
    };
    try {
      const page = await (await req(jar, '/control/notifications')).text();
      assert.match(page, /ربط تيليگرام/);
      const badToken = await post('/control/notifications/telegram', { telegram_token: 'not a token' });
      assert.equal(badToken.status, 303);
      const token = '123456789:AAEhBP0av28zA1bCdEfGhIjKlMnOpQrStUv';
      const linked = await post('/control/notifications/telegram', { telegram_token: token });
      assert.equal(linked.status, 303);
      const s = app.instance.ctx.settings.get();
      assert.equal(s.telegram_token, token);
      assert.equal(s.telegram_chat_id, '987654321');
      const shown = await (await req(jar, '/control/notifications')).text();
      assert.match(shown, /تم ربط تيليگرام بمحادثة «عبدالله»/);
      assert.ok(!shown.includes(token), 'the token is never sent back to the browser');
      assert.match(shown, /تيليگرام مفعّل/);

      const test = await post('/control/notifications/test', {});
      assert.equal(test.status, 303);
      const sent = calls.find((c) => c.url.endsWith('/sendMessage'));
      assert.equal(sent.body.chat_id, '987654321');
      assert.match(sent.body.text, /رسالة تجربة/);

      // Saving the general settings page keeps the notification settings.
      const sCsrf = csrfFrom(await (await req(jar, '/control/settings')).text());
      const gen = await req(jar, '/control/settings', { method: 'POST', body: form({ _csrf: sCsrf, whatsapp: '07701234567' }) });
      assert.equal(gen.status, 303);
      assert.equal(app.instance.ctx.settings.get().telegram_chat_id, '987654321');
      assert.equal(app.instance.ctx.settings.get().telegram_token, token);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('backup download is a database without login sessions', async () => {
    const page = await req(jar, '/control/backup');
    assert.equal(page.status, 200);
    const res = await req(jar, '/control/backup/download');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /four-backup-\d{4}-\d{2}-\d{2}\.db/);
    const Database = (await import('better-sqlite3')).default;
    const copy = new Database(Buffer.from(await res.arrayBuffer()));
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
    assert.ok(copy.prepare('SELECT COUNT(*) AS n FROM services').get().n >= 15);
    assert.ok(copy.prepare('SELECT COUNT(*) AS n FROM leads').get().n >= 1);
    copy.close();
  });
});
