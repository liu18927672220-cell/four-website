// Runs the whole site (public pages + admin panel) inside one Netlify Function, on the free plan.
//
// Netlify Functions have no permanent disk, so the SQLite database is kept in Netlify Blobs as one
// file (store "four-data", key "db"). For every request the runtime:
//   1. checks with the ETag whether the saved database changed (a tiny request) and reloads it if so;
//   2. runs the unchanged Express app (src/app.js) against an in-memory copy, through a local
//      HTTP server inside the function, so Express gets real Node requests;
//   3. if the request changed data, saves the copy back only if nobody else saved in between
//      (a conditional write). If someone did, the request is run again on the newer data, so no
//      change is ever lost.
// Uploaded images live in a second store ("four-uploads"). Public pages are cached by Netlify's CDN;
// the cache is cleared whenever something is saved from the admin panel.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { createApp } from '../app.js';
import { snapshot } from '../db.js';

export const ADMIN_PATH = '/admin';
export const CACHE_TAG = 'four-pages';
const DB_KEY = 'db';
const SECRET_KEY = 'session-secret';
const MAX_ATTEMPTS = 4;

/** Never served from the CDN cache: personal pages, forms with one-time tokens, health checks. */
const NO_CDN = [/^\/admin(\/|$)/, /^\/contact(\/|$)/, /^\/thanks\/?$/, /^\/healthz$/];
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade',
  'host', 'content-length', 'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'forwarded',
]);
const RESPONSE_SKIP = new Set(['connection', 'keep-alive', 'transfer-encoding']);

/** Finds the folder that holds src/views (it moves around once Netlify bundles the function). */
export function findRoot() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.FOUR_ROOT,
    process.env.LAMBDA_TASK_ROOT,
    process.cwd(),
    here,
    path.resolve(here, '..'),
    path.resolve(here, '../..'),
    path.resolve(here, '../../..'),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'src', 'views', 'pages', 'home.ejs'))) || process.cwd();
}

/**
 * @param opts.dataStore   Blobs store for the database and the session secret (strong consistency)
 * @param opts.uploadStore Blobs store for uploaded images
 * @param opts.siteUrl     public address, e.g. https://four-iq.netlify.app
 * @param opts.purge       clears the CDN cache for CACHE_TAG
 */
export function createRuntime({ dataStore, uploadStore, siteUrl, setupCodeHash = '', purge = async () => {}, log = console }) {
  const root = findRoot();
  let secret = null;
  let state = null; // { app, db, close, etag, changes }
  let server = null;
  let port = 0;
  let job = null; // bookkeeping for the request being handled
  let queue = Promise.resolve();
  const background = new Set();
  const keep = {}; // rate limits and used form tokens survive app rebuilds
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });

  const files = {
    kind: 'blobs',
    async put(name, buffer) {
      await uploadStore.set(name, buffer);
      job?.uploaded.push(name);
    },
    async get(name) {
      const data = await uploadStore.get(name, { type: 'arrayBuffer' });
      return data ? Buffer.from(data) : null;
    },
    async remove(name) {
      await uploadStore.delete(name);
    },
  };

  async function loadSecret() {
    const saved = await dataStore.get(SECRET_KEY, { type: 'text' });
    if (saved) return saved;
    const fresh = crypto.randomBytes(48).toString('hex');
    const { modified } = await dataStore.set(SECRET_KEY, fresh, { onlyIfNew: true });
    return modified ? fresh : dataStore.get(SECRET_KEY, { type: 'text' });
  }

  function build(buffer, etag) {
    drop();
    const config = loadConfig({
      FOUR_ROOT: root,
      NODE_ENV: 'production',
      SESSION_SECRET: secret,
      SITE_URL: siteUrl,
      ADMIN_PATH,
      DATA_DIR: '/tmp/four',
      TRUST_PROXY: 'loopback',
      LOG_REQUESTS: 'false',
      UPLOAD_MAX_MB: '4',
      ADMIN_SETUP_CODE_HASH: setupCodeHash,
    });
    const inst = createApp(config, {
      log,
      files,
      dbBuffer: buffer,
      keep,
      afterCommit: (fn) => {
        if (job) job.after.push(fn);
        else later([fn]);
      },
    });
    const changes = inst.db.prepare('SELECT total_changes() AS n');
    state = { ...inst, etag, changes };
  }

  function drop() {
    if (state) {
      try {
        state.close();
      } catch {
        /* already closed */
      }
    }
    state = null;
  }

  /** Saves the in-memory database. Resolves to false if someone else saved first. */
  async function save() {
    const conditions = state.etag ? { onlyIfMatch: state.etag } : { onlyIfNew: true };
    const { modified, etag } = await dataStore.set(DB_KEY, snapshot(state.db), conditions);
    if (modified) state.etag = etag || null;
    return modified;
  }

  /** Makes sure the in-memory database is the latest saved one. */
  async function sync() {
    const res = await dataStore.getWithMetadata(DB_KEY, { type: 'arrayBuffer', etag: state?.etag || undefined });
    if (res === null) {
      // Nothing saved yet: start from the built-in content and save it (the first instance wins).
      if (state && !state.etag) return;
      build(null, null);
      if (!(await save())) return sync();
      return;
    }
    if (state && res.data === null) return; // unchanged (304)
    build(Buffer.from(res.data), res.etag);
    // A new deploy upgraded the database structure: store the upgraded copy.
    if (state.db.migrationsRun && !(await save())) return sync();
  }

  function startServer() {
    return new Promise((resolve, reject) => {
      server = http.createServer((req, res) => state.app(req, res));
      server.keepAliveTimeout = 30_000;
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        resolve();
      });
    });
  }

  function forward(request, url, body, ip) {
    return new Promise((resolve, reject) => {
      const headers = {};
      for (const [name, value] of request.headers) if (!HOP_BY_HOP.has(name)) headers[name] = value;
      headers.host = url.host;
      headers['x-forwarded-for'] = ip || '0.0.0.0';
      headers['x-forwarded-proto'] = url.protocol.replace(':', '');
      headers['x-forwarded-host'] = url.host;
      if (body) headers['content-length'] = String(body.length);
      const req = http.request(
        { host: '127.0.0.1', port, agent, method: request.method, path: url.pathname + url.search, headers },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, raw: res.rawHeaders, body: Buffer.concat(chunks) }));
          res.on('error', reject);
        }
      );
      req.on('error', reject);
      req.end(body || undefined);
    });
  }

  function toResponse(res, url, method) {
    const headers = new Headers();
    for (let i = 0; i < res.raw.length; i += 2) {
      if (!RESPONSE_SKIP.has(res.raw[i].toLowerCase())) headers.append(res.raw[i], res.raw[i + 1]);
    }
    const readable = (method === 'GET' || method === 'HEAD') && res.status === 200 && !headers.has('set-cookie');
    if (readable && url.pathname.startsWith('/uploads/')) {
      headers.set('Netlify-CDN-Cache-Control', 'public, durable, max-age=31536000, immutable');
    } else if (readable && !NO_CDN.some((re) => re.test(url.pathname))) {
      // Cached by Netlify's CDN (cleared on every admin change; refreshed every 10 minutes at the latest).
      headers.set('Netlify-CDN-Cache-Control', 'public, durable, s-maxage=600, stale-while-revalidate=86400');
      headers.set('Netlify-Cache-Tag', CACHE_TAG);
      headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
    }
    const noBody = method === 'HEAD' || res.status === 204 || res.status === 304;
    return new Response(noBody ? null : res.body, { status: res.status, headers });
  }

  /** Work that runs after the response (notifications, cache purge, image clean-up). */
  function later(fns, waitUntil) {
    if (!fns.length) return;
    const p = Promise.allSettled(fns.map((fn) => Promise.resolve().then(fn))).then((results) => {
      for (const r of results) if (r.status === 'rejected') log.error('[after-commit]', r.reason?.message || r.reason);
    });
    background.add(p);
    p.finally(() => background.delete(p));
    if (waitUntil) waitUntil(p);
  }

  async function handleOne(request, { ip, waitUntil }) {
    secret ??= await loadSecret();
    if (!server) await startServer();
    const url = new URL(request.url);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const body = hasBody ? Buffer.from(await request.arrayBuffer()) : null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await sync();
      job = { after: [], uploaded: [] };
      const before = state.changes.get().n;
      let res;
      try {
        res = await forward(request, url, body, ip);
      } catch (err) {
        job = null;
        throw err;
      }
      const changed = state.changes.get().n !== before;
      const done = job;
      job = null;
      if (changed && !(await save())) {
        // Someone else saved first: forget this attempt and run the request again on the newer data.
        log.warn(`[netlify] saved by another request first, retrying ${request.method} ${url.pathname}`);
        await Promise.allSettled(done.uploaded.map((name) => uploadStore.delete(name)));
        drop();
        continue;
      }
      const after = [...done.after];
      if (changed && request.method === 'POST' && url.pathname.startsWith(ADMIN_PATH)) after.push(() => purge());
      later(after, waitUntil);
      return toResponse(res, url, request.method);
    }
    return new Response('الموقع مشغول هسه، حاول مرة ثانية بعد ثواني.', {
      status: 503,
      headers: { 'Retry-After': '2', 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  return {
    /** Handles one Web Request. Requests in the same instance are handled one at a time. */
    handle(request, { ip = '', waitUntil } = {}) {
      const run = queue.then(() => handleOne(request, { ip, waitUntil }));
      queue = run.catch(() => {});
      return run;
    },
    /** Waits for background work (tests). */
    async idle() {
      await queue;
      while (background.size) await Promise.allSettled([...background]);
    },
    /** For tests: the live app instance. */
    get state() {
      return state;
    },
    async close() {
      await this.idle();
      drop();
      agent.destroy();
      if (server) await new Promise((r) => server.close(r));
      server = null;
    },
  };
}
