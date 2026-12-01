// Tests for the Netlify runtime (src/netlify/runtime.js) with an in-memory stand-in for Netlify Blobs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import Database from 'better-sqlite3';
import { createRuntime } from '../src/netlify/runtime.js';
import { hashPassword } from '../src/lib/passwords.js';
import { snapshot } from '../src/db.js';

process.env.FORM_MIN_SECONDS = '0';
process.env.RATE_FORM_PER_15MIN = '1000';
process.env.RATE_LOGIN_PER_15MIN = '1000';

const SITE = 'https://four-iq.netlify.app';
const CODE = 'K7QM-4TZP-WX2D-9HNB';
const quiet = { info() {}, warn() {}, error() {} };

/** Same rules as Netlify Blobs: ETags, If-None-Match reads, onlyIfNew / onlyIfMatch writes. */
function fakeStore() {
  const items = new Map();
  let n = 0;
  const stats = { writes: 0, conflicts: 0 };
  const copy = (data) => (typeof data === 'string' ? Buffer.from(data) : Buffer.from(data));
  const out = (it, type) =>
    type === 'arrayBuffer' ? it.data.buffer.slice(it.data.byteOffset, it.data.byteOffset + it.data.length) : it.data.toString();
  return {
    items,
    stats,
    hooks: { beforeSet: null },
    async get(key, { type } = {}) {
      const it = items.get(key);
      return it ? out(it, type) : null;
    },
    async getWithMetadata(key, { type, etag } = {}) {
      const it = items.get(key);
      if (!it) return null;
      if (etag && etag === it.etag) return { data: null, etag: it.etag, metadata: {} };
      return { data: out(it, type), etag: it.etag, metadata: {} };
    },
    async set(key, data, opts = {}) {
      if (this.hooks.beforeSet) await this.hooks.beforeSet(key, opts);
      const it = items.get(key);
      if ((opts.onlyIfNew && it) || (opts.onlyIfMatch && (!it || it.etag !== opts.onlyIfMatch))) {
        stats.conflicts++;
        return { modified: false };
      }
      const etag = `"e${++n}"`;
      items.set(key, { data: copy(data), etag });
      stats.writes++;
      return { modified: true, etag };
    },
    async delete(key) {
      items.delete(key);
    },
  };
}

/** A browser-like client for one runtime instance (keeps cookies). */
function client(rt, background) {
  const jar = new Map();
  const call = async (path, { method = 'GET', form, body, ip = '203.0.113.7' } = {}) => {
    const headers = new Headers();
    if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    let payload = body;
    if (form) {
      payload = new URLSearchParams(form).toString();
      headers.set('content-type', 'application/x-www-form-urlencoded');
    }
    const res = await rt.handle(new Request(SITE + path, { method, headers, body: payload }), {
      ip,
      waitUntil: (p) => background.push(p),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      const v = pair.slice(i + 1);
      if (!v || /expires=thu, 01 jan 1970/i.test(c)) jar.delete(k);
      else jar.set(k, v);
    }
    return res;
  };
  call.jar = jar;
  /** Same cookies, but requests go to another instance. */
  call.via = (other) => {
    const c = client(other, background);
    for (const [k, v] of jar) c.jar.set(k, v);
    return c;
  };
  return call;
}

const csrfOf = (html) => html.match(/name="_csrf" value="([^"]+)"/)[1];
const tokenOf = (html) => html.match(/name="token" value="([^"]+)"/)[1];

describe('Netlify runtime', () => {
  let data;
  let uploads;
  let purges;
  let A;
  let B;
  let background;
  let admin; // logged-in client on instance A

  before(async () => {
    data = fakeStore();
    uploads = fakeStore();
    purges = 0;
    background = [];
    const opts = {
      dataStore: data,
      uploadStore: uploads,
      siteUrl: SITE,
      setupCodeHash: await hashPassword(CODE),
      purge: async () => {
        purges++;
      },
      log: quiet,
    };
    A = createRuntime(opts);
    B = createRuntime(opts);
  });

  after(async () => {
    await Promise.allSettled(background);
    await A.close();
    await B.close();
  });

  test('the first request creates the database in Blobs and another instance reads it', async () => {
    const home = await client(A, background)('/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /نبني حضورك الرقمي/);
    assert.ok(data.items.has('db'), 'database saved');
    assert.ok(data.items.has('session-secret'), 'secret created once');
    const pkgs = await client(B, background)('/packages');
    assert.equal(pkgs.status, 200);
    assert.match(await pkgs.text(), /<bdi class="price-now">480\$<\/bdi>/);
  });

  test('public pages are cached by the CDN; forms and the admin panel never are', async () => {
    const c = client(A, background);
    const home = await c('/');
    assert.equal(home.headers.get('netlify-cdn-cache-control'), 'public, durable, s-maxage=600, stale-while-revalidate=86400');
    assert.equal(home.headers.get('netlify-cache-tag'), 'four-pages');
    assert.equal(home.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
    assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(home.headers.get('strict-transport-security'), /max-age=31536000/);
    const contact = await c('/contact');
    assert.equal(contact.headers.get('netlify-cdn-cache-control'), null);
    const adminPage = await c('/admin/login');
    assert.equal(adminPage.headers.get('netlify-cdn-cache-control'), null);
    assert.equal(adminPage.headers.get('cache-control'), 'no-store');
    const missing = await c('/no-such-page');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('netlify-cdn-cache-control'), null);
  });

  test('the first admin account is created with the one-time code, then setup closes', async () => {
    admin = client(A, background);
    let res = await admin('/admin');
    assert.equal(res.headers.get('location'), '/admin/login');
    res = await admin('/admin/login');
    assert.equal(res.headers.get('location'), '/admin/setup');
    const csrf = csrfOf(await (await admin('/admin/setup')).text());
    const wrong = await admin('/admin/setup', {
      method: 'POST',
      form: { _csrf: csrf, code: 'AAAA-BBBB-CCCC-DDDD', username: 'abdullah', password: 'a very long password 1', confirm: 'a very long password 1' },
    });
    assert.equal(wrong.status, 422);
    assert.match(await wrong.text(), /رمز الإعداد غير صحيح/);
    const before = purges;
    const ok = await admin('/admin/setup', {
      method: 'POST',
      form: { _csrf: csrf, code: 'k7qm 4tzp wx2d 9hnb', username: 'abdullah', password: 'a very long password 1', confirm: 'a very long password 1' },
    });
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get('location'), '/admin');
    const dash = await admin('/admin');
    assert.equal(dash.status, 200);
    assert.match(await dash.text(), /أهلاً بيك! هذا حسابك الأول/);
    await Promise.allSettled(background);
    assert.ok(purges > before, 'admin changes clear the CDN cache');

    // Another instance sees the account: setup is closed there too.
    const other = await client(B, background)('/admin/setup');
    assert.equal(other.headers.get('location'), '/admin/login');
  });

  test('a request sent to one instance shows in the admin panel of the other', async () => {
    const visitor = client(B, background);
    const token = tokenOf(await (await visitor('/contact')).text());
    const before = purges;
    const sent = await visitor('/contact', {
      method: 'POST',
      form: { token, name: 'زينب حسن', phone: '07801234567', services: 'tech-store', contact_method: 'whatsapp', consent: 'on' },
    });
    assert.equal(sent.status, 303);
    assert.match(sent.headers.get('location'), /^\/contact\/thanks\?ref=F4-/);
    await Promise.allSettled(background);
    assert.equal(purges, before, 'a new request does not clear the page cache');
    const leads = await (await admin('/admin/leads')).text();
    assert.match(leads, /زينب حسن/);
  });

  test('two instances saving at the same time: both changes are kept', async () => {
    const onB = admin.via(B);
    const csrf = csrfOf(await (await onB('/admin/faqs/new')).text());
    let injected = false;
    data.hooks.beforeSet = async (key, opts) => {
      // Just before B saves, another instance saves its own change first.
      if (key !== 'db' || !opts.onlyIfMatch || injected) return;
      injected = true;
      const current = await data.getWithMetadata('db', { type: 'arrayBuffer' });
      const other = new Database(Buffer.from(current.data));
      other
        .prepare("INSERT INTO faqs (grp, question, answer, published, sort, created_at, updated_at) VALUES ('general', ?, ?, 1, 99, ?, ?)")
        .run('سؤال من نسخة ثانية؟', 'نعم.', new Date().toISOString(), new Date().toISOString());
      const buf = snapshot(other);
      other.close();
      data.hooks.beforeSet = null;
      await data.set('db', buf, { onlyIfMatch: current.etag });
      data.hooks.beforeSet = null;
    };
    const conflictsBefore = data.stats.conflicts;
    const res = await onB('/admin/faqs', {
      method: 'POST',
      form: { _csrf: csrf, grp: 'general', question: 'سؤال من النسخة الأولى؟', answer: 'أكيد.', published: 'on', sort: '98' },
    });
    data.hooks.beforeSet = null;
    assert.equal(res.status, 303);
    assert.ok(injected, 'the other change was saved first');
    assert.ok(data.stats.conflicts > conflictsBefore, 'the first save attempt was refused');
    const faq = await (await client(A, background)('/faq')).text();
    assert.match(faq, /سؤال من نسخة ثانية؟/);
    assert.match(faq, /سؤال من النسخة الأولى؟/);
  });

  test('uploaded images are stored in Blobs and served with long caching', async () => {
    const page = await (await admin('/admin/projects/new')).text();
    const csrf = csrfOf(page);
    const png = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#19D3C5' } }).png().toBuffer();
    const fd = new FormData();
    fd.set('_csrf', csrf);
    fd.set('title', 'موقع مطعم الدورة');
    fd.set('category', 'tech');
    fd.set('summary', 'موقع سريع لمطعم مع قائمة طعام وطلب عبر واتساب.');
    fd.set('published', 'on');
    fd.set('image', new File([png], 'shot.png', { type: 'image/png' }));
    const res = await admin('/admin/projects', { method: 'POST', body: fd });
    assert.equal(res.status, 303);
    const names = [...uploads.items.keys()];
    assert.equal(names.length, 2);
    assert.ok(names.every((n) => /^[a-f0-9]{24}(-thumb)?\.webp$/.test(n)));
    const img = await client(B, background)(`/uploads/${names[0]}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/webp');
    assert.equal(img.headers.get('netlify-cdn-cache-control'), 'public, durable, max-age=31536000, immutable');
    const bytes = Buffer.from(await img.arrayBuffer());
    assert.equal((await sharp(bytes).metadata()).format, 'webp');

    const work = await (await client(B, background)('/work')).text();
    assert.match(work, /موقع مطعم الدورة/);

    const id = A.state.db.prepare('SELECT id FROM projects WHERE title = ?').get('موقع مطعم الدورة').id;
    const del = await admin(`/admin/projects/${id}/delete`, { method: 'POST', form: { _csrf: csrf } });
    assert.equal(del.status, 303);
    await Promise.allSettled(background);
    assert.equal(uploads.items.size, 0, 'images removed with the project');
  });

  test('request notifications go out after the request is saved', async () => {
    const realFetch = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (!u.startsWith('https://api.telegram.org/')) return realFetch(url, opts);
      if (u.endsWith('/getUpdates')) return Response.json({ ok: true, result: [{ message: { chat: { id: 42, title: 'Four' } } }] });
      sent.push(JSON.parse(opts.body));
      return Response.json({ ok: true });
    };
    try {
      const csrf = csrfOf(await (await admin('/admin/notifications')).text());
      const linked = await admin('/admin/notifications/telegram', {
        method: 'POST',
        form: { _csrf: csrf, telegram_token: '123456789:AAEhBP0av28zA1bCdEfGhIjKlMnOpQrStUv' },
      });
      assert.equal(linked.status, 303);
      const visitor = client(B, background);
      const token = tokenOf(await (await visitor('/contact')).text());
      const res = await visitor('/contact', {
        method: 'POST',
        form: { token, name: 'حيدر جاسم', phone: '07712223344', services: 'studio-reels', contact_method: 'call', consent: 'on' },
      });
      assert.equal(res.status, 303);
      await Promise.allSettled(background);
      const msg = sent.find((m) => /حيدر جاسم/.test(m.text));
      assert.ok(msg, 'Telegram message sent');
      assert.equal(msg.chat_id, '42');
      assert.match(msg.text, /https:\/\/four-iq\.netlify\.app\/admin\/leads/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
