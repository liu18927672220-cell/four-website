// SQLite database: schema, migrations and a few helpers.
// All queries in the app use prepared statements (never string-built SQL).
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { techServices, studioServices } from './content/services.js';
import { packages as seedPackages, offers as seedOffers } from './content/packages.js';
import { faqGroups as seedFaq } from './content/faq.js';

const MIGRATIONS = [
  // 1: initial schema
  `
  CREATE TABLE leads (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    business TEXT NOT NULL DEFAULT '',
    services TEXT NOT NULL DEFAULT '',
    budget TEXT NOT NULL DEFAULT '',
    timeline TEXT NOT NULL DEFAULT '',
    contact_method TEXT NOT NULL DEFAULT 'whatsapp',
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    notes TEXT NOT NULL DEFAULT '',
    ip_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX leads_created ON leads(created_at DESC);
  CREATE INDEX leads_status ON leads(status, created_at DESC);
  CREATE INDEX leads_phone ON leads(phone, created_at DESC);

  CREATE TABLE admins (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0,
    last_login_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    sid TEXT PRIMARY KEY,
    expires INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE INDEX sessions_expires ON sessions(expires);

  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('tech','studio')),
    client TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    thumb TEXT NOT NULL DEFAULT '',
    featured INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX projects_public ON projects(published, sort, created_at DESC);

  CREATE TABLE team (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    photo TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: testimonials, client logos, blog
  `
  CREATE TABLE testimonials (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    quote TEXT NOT NULL,
    rating INTEGER NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
    photo TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    logo TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE posts (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('general','tech','studio')),
    excerpt TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    cover TEXT NOT NULL DEFAULT '',
    thumb TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 0,
    published_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX posts_public ON posts(published, published_at DESC);
  `,
  // 3: services, packages, offers and FAQ move from code into the database (edited from the admin panel)
  (db) => {
    db.exec(`
    CREATE TABLE services (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      branch TEXT NOT NULL CHECK (branch IN ('tech','studio')),
      label TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'grid',
      summary TEXT NOT NULL DEFAULT '',
      includes TEXT NOT NULL DEFAULT '',
      ideal_for TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      price_from TEXT NOT NULL DEFAULT '',
      published INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX services_public ON services(published, branch, sort);

    CREATE TABLE packages (
      id INTEGER PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      audience TEXT NOT NULL DEFAULT '',
      period TEXT NOT NULL DEFAULT '',
      accent TEXT NOT NULL DEFAULT 'teal' CHECK (accent IN ('teal','coral','both')),
      price TEXT NOT NULL DEFAULT '',
      offer_price TEXT NOT NULL DEFAULT '',
      includes TEXT NOT NULL DEFAULT '',
      recommended INTEGER NOT NULL DEFAULT 0,
      published INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE offers (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      icon TEXT NOT NULL DEFAULT 'bolt',
      cta TEXT NOT NULL DEFAULT '',
      service TEXT NOT NULL DEFAULT '',
      package TEXT NOT NULL DEFAULT '',
      published INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE faqs (
      id INTEGER PRIMARY KEY,
      grp TEXT NOT NULL CHECK (grp IN ('general','tech','studio','packages')),
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX faqs_public ON faqs(published, grp, sort);
    `);

    // Prices used to be settings: keep whatever was saved there.
    const setting = db.prepare('SELECT value FROM settings WHERE key = ?');
    const saved = (key, fallback) => {
      const row = setting.get(key);
      return row ? row.value : fallback;
    };
    const t = now();

    const insService = db.prepare(`INSERT INTO services
      (key, branch, label, title, icon, summary, includes, ideal_for, note, price_from, published, sort, created_at, updated_at)
      VALUES (@key, @branch, @label, @title, @icon, @summary, @includes, @ideal_for, @note, @price_from, 1, @sort, @t, @t)`);
    [...techServices.map((x) => ['tech', x]), ...studioServices.map((x) => ['studio', x])].forEach(([branch, x], i) => {
      insService.run({
        key: x.key, branch, label: x.label || x.title, title: x.title, icon: x.icon || 'grid', summary: x.summary || '',
        includes: (x.includes || []).join('\n'), ideal_for: x.idealFor || '', note: x.note || '',
        price_from: saved(`from_${x.key}`, x.from || ''), sort: (i + 1) * 10, t,
      });
    });

    const insPackage = db.prepare(`INSERT INTO packages
      (key, name, audience, period, accent, price, offer_price, includes, recommended, published, sort, created_at, updated_at)
      VALUES (@key, @name, @audience, @period, @accent, @price, @offer_price, @includes, @recommended, 1, @sort, @t, @t)`);
    seedPackages.forEach((x, i) => {
      insPackage.run({
        key: x.key, name: x.name, audience: x.audience || '', period: x.period || '', accent: x.accent || 'teal',
        price: saved(x.priceKey, x.price || ''), offer_price: saved(x.offerKey, x.offer || ''),
        includes: (x.includes || []).join('\n'), recommended: x.recommended ? 1 : 0, sort: (i + 1) * 10, t,
      });
    });

    const insOffer = db.prepare(`INSERT INTO offers (title, text, icon, cta, service, package, published, sort, created_at, updated_at)
      VALUES (@title, @text, @icon, @cta, @service, @package, 1, @sort, @t, @t)`);
    seedOffers.forEach((x, i) => {
      insOffer.run({
        title: x.title, text: x.text, icon: x.icon || 'bolt', cta: x.cta || 'اطلب العرض', service: x.service || '',
        package: x.package || '', sort: (i + 1) * 10, t,
      });
    });

    const insFaq = db.prepare(`INSERT INTO faqs (grp, question, answer, published, sort, created_at, updated_at)
      VALUES (@grp, @question, @answer, 1, @sort, @t, @t)`);
    for (const g of seedFaq) {
      g.items.forEach((x, i) => insFaq.run({ grp: g.key, question: x.q, answer: x.a, sort: (i + 1) * 10, t }));
    }
  },
];

/**
 * Opens the database file from config, or — with `{ buffer }` — an in-memory copy of a saved database
 * (used on Netlify, where the database is kept in Blobs storage). `buffer: null` starts an empty one.
 */
export function openDb(config, { buffer } = {}) {
  let db;
  if (buffer !== undefined) {
    db = buffer ? new Database(buffer) : new Database(':memory:');
  } else {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    db = new Database(config.dbFile);
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('synchronous = NORMAL');
  }
  db.pragma('foreign_keys = ON');

  const current = db.pragma('user_version', { simple: true });
  db.migrationsRun = Math.max(0, MIGRATIONS.length - current);
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      const m = MIGRATIONS[v];
      if (typeof m === 'function') m(db);
      else db.exec(m);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}

export const now = () => new Date().toISOString();

/**
 * A self-contained copy of the whole database. The header is switched to the classic journal format
 * (a WAL database copy cannot be opened from memory), so the copy opens anywhere — also with `new Database(buffer)`.
 */
export function snapshot(db) {
  const buf = db.serialize();
  if (buf.length > 19) {
    buf[18] = 1;
    buf[19] = 1;
  }
  return buf;
}
