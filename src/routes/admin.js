// Admin panel: login, requests (leads), portfolio, team, settings and accounts.
import crypto from 'node:crypto';
import express from 'express';
import session from 'express-session';
import { SQLiteSessionStore } from '../lib/session-store.js';
import { privatePages, sameOrigin, csrfToken, verifyCsrf, hashIp } from '../lib/security.js';
import { hashPassword, verifyPassword, dummyVerify, passwordProblems } from '../lib/passwords.js';
import { uploadField, saveImage, deleteImages, ImageError } from '../lib/images.js';
import {
  leadStatuses,
  budgetOptions,
  timelineOptions,
  contactMethods,
  labelOf,
  settingsSchema,
} from '../content/site.js';
import * as v from '../lib/validate.js';
import { now, snapshot } from '../db.js';
import { registerContentRoutes } from './admin-content.js';
import Database from 'better-sqlite3';

const PAGE_SIZE = 25;
const NOTIFY_GROUP = 'الإشعارات';
const generalSchema = settingsSchema.filter((f) => f.group !== NOTIFY_GROUP);
const notifySchema = settingsSchema.filter((f) => f.group === NOTIFY_GROUP);
const generalKeys = generalSchema.map((f) => f.key);
const notifyKeys = notifySchema.map((f) => f.key);
const TELEGRAM_TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{25,60}$/;
const MULTIPART_ROUTES = [/^\/(projects|team|testimonials|clients|posts)(?:\/\d+)?$/];
const USERNAME = /^[A-Za-z0-9._-]{3,32}$/;

export function adminRouter(ctx) {
  const { config, db, settings, limiters, notifier, log, files, content } = ctx;
  const dropImages = (...names) => ctx.afterCommit(() => deleteImages(files, ...names));
  const serviceLabel = (key) => content.serviceLabel(key);
  const base = config.adminPath;
  const idleMs = config.limits.sessionIdleMinutes * 60 * 1000;
  const maxMs = config.limits.sessionMaxHours * 3600 * 1000;
  const r = express.Router();

  const store = new SQLiteSessionStore(db, { ttlMs: idleMs });
  ctx.onClose(() => store.close());

  // ---------- Queries ----------
  const q = {
    adminByName: db.prepare('SELECT * FROM admins WHERE username = ?'),
    adminById: db.prepare('SELECT * FROM admins WHERE id = ?'),
    admins: db.prepare('SELECT id, username, last_login_at, created_at FROM admins ORDER BY id'),
    adminCount: db.prepare('SELECT COUNT(*) AS n FROM admins'),
    adminFail: db.prepare('UPDATE admins SET failed_attempts = ? WHERE id = ?'),
    adminLock: db.prepare('UPDATE admins SET failed_attempts = 0, locked_until = ? WHERE id = ?'),
    adminOk: db.prepare('UPDATE admins SET failed_attempts = 0, locked_until = 0, last_login_at = ? WHERE id = ?'),
    adminSetPass: db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?'),
    adminInsert: db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)'),
    adminDelete: db.prepare('DELETE FROM admins WHERE id = ?'),
    killSessions: db.prepare("DELETE FROM sessions WHERE sid != ? AND json_extract(data, '$.adminId') = ?"),

    lead: db.prepare('SELECT * FROM leads WHERE id = ?'),
    leadUpdate: db.prepare('UPDATE leads SET status = ?, notes = ?, updated_at = ? WHERE id = ?'),
    leadDelete: db.prepare('DELETE FROM leads WHERE id = ?'),
    recentLeads: db.prepare("SELECT * FROM leads WHERE status != 'spam' ORDER BY created_at DESC LIMIT 8"),
    countStatus: db.prepare('SELECT COUNT(*) AS n FROM leads WHERE status = ?'),
    countSince: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE created_at >= ? AND status != 'spam'"),
    countLeads: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status != 'spam'"),

    projects: db.prepare('SELECT * FROM projects ORDER BY sort ASC, created_at DESC'),
    project: db.prepare('SELECT * FROM projects WHERE id = ?'),
    projectBySlug: db.prepare('SELECT id FROM projects WHERE slug = ?'),
    projectInsert: db.prepare(`
      INSERT INTO projects (slug, title, category, client, summary, body, link, image, thumb, featured, published, sort, created_at, updated_at)
      VALUES (@slug, @title, @category, @client, @summary, @body, @link, @image, @thumb, @featured, @published, @sort, @now, @now)`),
    projectUpdate: db.prepare(`
      UPDATE projects SET slug=@slug, title=@title, category=@category, client=@client, summary=@summary, body=@body,
        link=@link, image=@image, thumb=@thumb, featured=@featured, published=@published, sort=@sort, updated_at=@now
      WHERE id=@id`),
    projectDelete: db.prepare('DELETE FROM projects WHERE id = ?'),
    countProjects: db.prepare('SELECT COUNT(*) AS n FROM projects'),

    team: db.prepare('SELECT * FROM team ORDER BY sort ASC, id ASC'),
    member: db.prepare('SELECT * FROM team WHERE id = ?'),
    memberInsert: db.prepare(
      'INSERT INTO team (name, role, bio, photo, sort, created_at) VALUES (@name, @role, @bio, @photo, @sort, @now)'
    ),
    memberUpdate: db.prepare('UPDATE team SET name=@name, role=@role, bio=@bio, photo=@photo, sort=@sort WHERE id=@id'),
    memberDelete: db.prepare('DELETE FROM team WHERE id = ?'),
    countTeam: db.prepare('SELECT COUNT(*) AS n FROM team'),
  };

  // ---------- Middleware ----------
  r.use(privatePages);
  r.use(
    session({
      name: 'four_admin',
      secret: config.sessionSecret,
      store,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      unset: 'destroy',
      proxy: config.trustProxy ? true : undefined,
      cookie: { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: base, maxAge: idleMs },
    })
  );
  r.use(sameOrigin);
  r.use(express.urlencoded({ extended: false, limit: '60kb', parameterLimit: 100 }));
  r.use(csrfToken);
  r.use((req, res, next) => {
    if (req.method !== 'POST') return next();
    // Upload forms are checked after the file is parsed (see withUpload). Everything else is checked here.
    if (req.is('multipart/form-data') && MULTIPART_ROUTES.some((re) => re.test(req.path))) return next();
    return verifyCsrf(req, res, next);
  });
  r.use((req, res, next) => {
    res.locals.base = base;
    res.locals.section = '';
    res.locals.admin = null;
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;
    next();
  });

  /** One-time message on the next page. `link` (internal only) adds a "see it on the site" link. */
  const flash = (req, type, text, link = null) => {
    const safe = link && typeof link.href === 'string' && link.href.startsWith('/') && !link.href.startsWith('//');
    req.session.flash = { type, text, link: safe ? link : null };
  };
  const withUpload = (field) => [uploadField(config, field), verifyCsrf];

  function requireAuth(req, res, next) {
    const id = req.session.adminId;
    if (id && Date.now() - (req.session.loginAt || 0) < maxMs) {
      const admin = q.adminById.get(id);
      if (admin) {
        req.admin = admin;
        res.locals.admin = admin;
        res.locals.newLeads = q.countStatus.get('new').n;
        return next();
      }
    }
    if (id) return req.session.destroy(() => res.redirect(303, `${base}/login`));
    return res.redirect(303, `${base}/login`);
  }

  // ---------- Login / logout ----------
  r.get('/login', (req, res) => {
    if (req.session.adminId) return res.redirect(303, base);
    if (setupOpen()) return res.redirect(303, `${base}/setup`);
    res.render('admin/login', { error: '', username: '', noAdmins: q.adminCount.get().n === 0 });
  });

  r.post('/login', limiters.login, async (req, res, next) => {
    try {
      const username = v.line(req.body.username).slice(0, 64);
      const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 200) : '';
      const admin = username ? q.adminByName.get(username) : undefined;
      const render = (status, error) =>
        res.status(status).render('admin/login', { error, username, noAdmins: q.adminCount.get().n === 0 });

      if (admin && admin.locked_until > Date.now()) {
        await dummyVerify(password);
        return render(429, `الحساب مقفل مؤقتاً بسبب محاولات خاطئة. حاول بعد ${config.limits.lockMinutes} دقيقة.`);
      }

      const ok = admin ? await verifyPassword(password, admin.password_hash) : await dummyVerify(password);
      if (!ok) {
        if (admin) {
          const attempts = admin.failed_attempts + 1;
          if (attempts >= config.limits.maxFailedLogins) {
            q.adminLock.run(Date.now() + config.limits.lockMinutes * 60 * 1000, admin.id);
            log.warn(`[admin] account "${admin.username}" locked after ${attempts} failed attempts`);
          } else q.adminFail.run(attempts, admin.id);
        }
        log.warn(`[admin] failed login for "${username}" (ip ${hashIp(config, req.ip)})`);
        return render(401, 'اسم المستخدم أو كلمة المرور غير صحيحة.');
      }

      q.adminOk.run(now(), admin.id);
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.adminId = admin.id;
        req.session.loginAt = Date.now();
        req.session.csrf = crypto.randomBytes(32).toString('base64url');
        req.session.save((err2) => (err2 ? next(err2) : res.redirect(303, base)));
      });
    } catch (err) {
      next(err);
    }
  });

  r.post('/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('four_admin', { path: base });
      res.redirect(303, `${base}/login`);
    });
  });

  // ---------- First account (only while there is no admin at all) ----------
  const setupOpen = () => Boolean(config.setupCodeHash) && q.adminCount.get().n === 0;
  const normalizeCode = (raw) =>
    (typeof raw === 'string' ? raw : '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 32)
      .replace(/(.{4})(?=.)/g, '$1-');

  r.get('/setup', (req, res) => {
    if (!setupOpen()) return res.redirect(303, `${base}/login`);
    res.render('admin/setup', { errors: {}, values: {} });
  });

  r.post('/setup', limiters.login, async (req, res, next) => {
    try {
      if (!setupOpen()) return res.redirect(303, `${base}/login`);
      const username = v.line(req.body.username);
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const confirm = typeof req.body.confirm === 'string' ? req.body.confirm : '';
      const errors = {};
      if (!(await verifyPassword(normalizeCode(req.body.code), config.setupCodeHash))) errors.code = 'رمز الإعداد غير صحيح.';
      if (!USERNAME.test(username)) errors.username = 'اسم المستخدم: 3–32 حرف إنگليزي أو رقم أو . _ -';
      const problems = passwordProblems(password, username);
      if (problems.length) errors.password = problems.join(' ');
      else if (password !== confirm) errors.confirm = 'التأكيد ما يطابق كلمة المرور.';
      if (Object.keys(errors).length) {
        log.warn(`[admin] setup attempt refused (ip ${hashIp(config, req.ip)})`);
        return res.status(422).render('admin/setup', { errors, values: { username } });
      }
      q.adminInsert.run(username, await hashPassword(password), now());
      const admin = q.adminByName.get(username);
      q.adminOk.run(now(), admin.id);
      log.info(`[admin] first account "${username}" created from the setup page`);
      req.session.regenerate((err) => {
        if (err) return next(err);
        req.session.adminId = admin.id;
        req.session.loginAt = Date.now();
        req.session.csrf = crypto.randomBytes(32).toString('base64url');
        req.session.flash = { type: 'ok', text: 'أهلاً بيك! هذا حسابك الأول. ابدأ من «قائمة تجهيز الموقع» تحت.', link: null };
        req.session.save((err2) => (err2 ? next(err2) : res.redirect(303, base)));
      });
    } catch (err) {
      next(err);
    }
  });

  // Everything below needs a logged-in admin.
  r.use(requireAuth);

  // ---------- Dashboard ----------
  const DAY = 24 * 3600 * 1000;
  const BAGHDAD = 3 * 3600 * 1000; // UTC+3, no daylight saving
  const baghdadDay = (ms) => new Date(ms + BAGHDAD).toISOString().slice(0, 10);
  const dq = {
    between: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status != 'spam' AND created_at >= ? AND created_at < ?"),
    perDay: db.prepare(
      "SELECT date(created_at, '+3 hours') AS d, COUNT(*) AS n FROM leads WHERE status != 'spam' AND created_at >= ? GROUP BY d"
    ),
    byStatus: db.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status'),
    servicesSince: db.prepare("SELECT services FROM leads WHERE status != 'spam' AND created_at >= ?"),
    count: (sql) => db.prepare(sql).get().n,
  };

  function leadChart(days = 30) {
    const now = Date.now();
    const counts = new Map(dq.perDay.all(new Date(now - (days + 1) * DAY).toISOString()).map((r) => [r.d, r.n]));
    const items = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = baghdadDay(now - i * DAY);
      items.push({ d, n: counts.get(d) || 0 });
    }
    const max = Math.max(1, ...items.map((x) => x.n));
    const W = 600;
    const H = 150;
    const gap = 4;
    const bw = (W - gap * (days - 1)) / days;
    const bars = items.map((x, i) => {
      const h = x.n ? Math.max(4, (x.n / max) * (H - 18)) : 2;
      return {
        x: +(i * (bw + gap)).toFixed(1),
        y: +(H - h).toFixed(1),
        w: +bw.toFixed(1),
        h: +h.toFixed(1),
        n: x.n,
        label: `${Number(x.d.slice(8, 10))}/${Number(x.d.slice(5, 7))}`,
        tick: i % 5 === 4 || i === days - 1,
      };
    });
    return { bars, max, W, H, total: items.reduce((a, x) => a + x.n, 0) };
  }

  r.get('/', (req, res) => {
    const s = settings.get();
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    const week = dq.between.get(iso(now - 7 * DAY), iso(now + DAY)).n;
    const prevWeek = dq.between.get(iso(now - 14 * DAY), iso(now - 7 * DAY)).n;
    const byStatus = Object.fromEntries(dq.byStatus.all().map((x) => [x.status, x.n]));
    const won = byStatus.won || 0;
    const lost = byStatus.lost || 0;
    const stats = {
      fresh: byStatus.new || 0,
      week,
      trend: week - prevWeek,
      month: dq.between.get(iso(now - 30 * DAY), iso(now + DAY)).n,
      total: q.countLeads.get().n,
      won,
      rate: won + lost ? Math.round((won / (won + lost)) * 100) : null,
    };

    const statusTotal = leadStatuses.reduce((a, [k]) => a + (k === 'spam' ? 0 : byStatus[k] || 0), 0);
    const statuses = leadStatuses
      .filter(([k]) => k !== 'spam')
      .map(([k, label]) => ({ key: k, label, n: byStatus[k] || 0 }))
      .concat(byStatus.spam ? [{ key: 'spam', label: labelOf(leadStatuses, 'spam'), n: byStatus.spam }] : []);

    const svcCount = new Map();
    for (const row of dq.servicesSince.all(iso(now - 90 * DAY))) {
      for (const key of row.services.split(',').filter(Boolean)) svcCount.set(key, (svcCount.get(key) || 0) + 1);
    }
    const topServices = [...svcCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([key, n]) => ({ key, n, label: serviceLabel(key) }));

    const c = (sql) => dq.count(sql);
    const blocks = [
      { key: 'services', icon: 'grid', label: 'الخدمات', main: c('SELECT COUNT(*) AS n FROM services WHERE published = 1'), sub: `${c('SELECT COUNT(*) AS n FROM services')} بالمجموع`, add: '/services/new' },
      { key: 'packages', icon: 'box', label: 'الباقات', main: c('SELECT COUNT(*) AS n FROM packages WHERE published = 1'), sub: 'منشورة', add: '/packages/new' },
      { key: 'offers', icon: 'tag', label: 'العروض', main: content.offers().length, sub: 'ظاهرة بالموقع', add: '/offers/new' },
      { key: 'projects', icon: 'image', label: 'معرض الأعمال', main: c('SELECT COUNT(*) AS n FROM projects WHERE published = 1'), sub: `${c('SELECT COUNT(*) AS n FROM projects WHERE published = 0')} مخفي`, add: '/projects/new' },
      { key: 'posts', icon: 'doc', label: 'المدونة', main: c('SELECT COUNT(*) AS n FROM posts WHERE published = 1'), sub: `${c('SELECT COUNT(*) AS n FROM posts WHERE published = 0')} مسودة`, add: '/posts/new' },
      { key: 'faqs', icon: 'help', label: 'الأسئلة', main: c('SELECT COUNT(*) AS n FROM faqs WHERE published = 1'), sub: 'سؤال ظاهر', add: '/faqs/new' },
      { key: 'testimonials', icon: 'support', label: 'آراء العملاء', main: c('SELECT COUNT(*) AS n FROM testimonials WHERE published = 1'), sub: 'رأي منشور', add: '/testimonials/new' },
      { key: 'team', icon: 'users', label: 'الفريق', main: c('SELECT COUNT(*) AS n FROM team'), sub: 'عضو', add: '/team/new' },
    ];

    const setup = [
      { done: Boolean(s.whatsapp), text: 'أضف رقم الواتساب', href: `${base}/settings` },
      { done: Boolean(s.instagram_tech || s.instagram_studio), text: 'أضف روابط حسابات الإنستغرام', href: `${base}/settings` },
      { done: notifier.enabled, text: 'فعّل إشعارات الطلبات (تيليگرام أو إيميل)', href: `${base}/notifications` },
      { done: q.countTeam.get().n > 0, text: 'أضف الشركاء الأربعة بصفحة الفريق', href: `${base}/team/new` },
      { done: q.countProjects.get().n > 0, text: 'أضف أول مشروع لمعرض الأعمال', href: `${base}/projects/new` },
      { done: q.adminCount.get().n > 1, text: 'سوّي حسابات لباقي الشركاء', href: `${base}/admins` },
    ];

    res.render('admin/dashboard', {
      section: 'dashboard',
      stats,
      chart: leadChart(30),
      statuses,
      statusTotal,
      topServices,
      blocks,
      recent: q.recentLeads.all(),
      setup,
      statusLabel: (k) => labelOf(leadStatuses, k),
      serviceLabel,
    });
  });

  // ---------- Leads ----------
  function leadFilters(query) {
    const status = v.oneOf(query.status, leadStatuses.map(([k]) => k), '');
    const term = v.line(query.q).slice(0, 80);
    const service = v.oneOf(query.service, content.serviceKeys(), '');
    const where = [];
    const params = [];
    if (status) {
      where.push('status = ?');
      params.push(status);
    } else where.push("status != 'spam'");
    if (service) {
      where.push("(',' || services || ',') LIKE ?");
      params.push(`%,${service},%`);
    }
    if (term) {
      const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      const digits = v.toLatinDigits(term).replace(/\D/g, '').replace(/^0+/, '');
      const parts = ["name LIKE ? ESCAPE '\\'", "ref LIKE ? ESCAPE '\\'", "business LIKE ? ESCAPE '\\'", "email LIKE ? ESCAPE '\\'"];
      params.push(like, like, like, like);
      if (digits.length >= 4) {
        parts.push('phone LIKE ?');
        params.push(`%${digits}%`);
      }
      where.push(`(${parts.join(' OR ')})`);
    }
    return { status, term, service, sql: `WHERE ${where.join(' AND ')}`, params };
  }

  r.get('/leads', (req, res) => {
    const f = leadFilters(req.query);
    const total = db.prepare(`SELECT COUNT(*) AS n FROM leads ${f.sql}`).get(...f.params).n;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const pageNum = Math.min(v.intIn(req.query.page, 1, 100000, 1), pages);
    const leads = db
      .prepare(`SELECT * FROM leads ${f.sql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...f.params, PAGE_SIZE, (pageNum - 1) * PAGE_SIZE);
    res.render('admin/leads', {
      section: 'leads',
      leads,
      total,
      pageNum,
      pages,
      status: f.status,
      term: f.term,
      service: f.service,
      statuses: leadStatuses,
      statusLabel: (k) => labelOf(leadStatuses, k),
      serviceLabel,
    });
  });

  r.get('/leads/export.csv', (req, res) => {
    const f = leadFilters(req.query);
    const rows = db.prepare(`SELECT * FROM leads ${f.sql} ORDER BY created_at DESC`).all(...f.params);
    const cell = (val) => {
      let s = String(val ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
      return `"${s.replace(/"/g, '""')}"`;
    };
    const header = ['رقم الطلب', 'التاريخ', 'الاسم', 'الهاتف', 'الإيميل', 'النشاط', 'الخدمات', 'الميزانية', 'الوقت', 'التواصل المفضل', 'الحالة', 'الرسالة', 'ملاحظات'];
    const lines = [header.map(cell).join(',')];
    for (const l of rows) {
      lines.push(
        [
          l.ref,
          l.created_at,
          l.name,
          l.phone,
          l.email,
          l.business,
          l.services.split(',').filter(Boolean).map(serviceLabel).join(' | '),
          labelOf(budgetOptions, l.budget),
          labelOf(timelineOptions, l.timeline),
          labelOf(contactMethods, l.contact_method),
          labelOf(leadStatuses, l.status),
          l.message,
          l.notes,
        ]
          .map(cell)
          .join(',')
      );
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="four-leads-${stamp}.csv"`);
    res.send('\uFEFF' + lines.join('\r\n'));
  });

  r.get('/leads/:id(\\d+)', (req, res, next) => {
    const lead = q.lead.get(Number(req.params.id));
    if (!lead) return next();
    res.render('admin/lead', {
      section: 'leads',
      lead,
      statuses: leadStatuses,
      services: lead.services.split(',').filter(Boolean).map(serviceLabel),
      budget: labelOf(budgetOptions, lead.budget),
      timeline: labelOf(timelineOptions, lead.timeline),
      method: labelOf(contactMethods, lead.contact_method),
    });
  });

  r.post('/leads/:id(\\d+)', (req, res, next) => {
    const lead = q.lead.get(Number(req.params.id));
    if (!lead) return next();
    const status = v.oneOf(req.body.status, leadStatuses.map(([k]) => k), lead.status);
    const notes = v.block(req.body.notes).slice(0, 5000);
    q.leadUpdate.run(status, notes, now(), lead.id);
    flash(req, 'ok', 'تم حفظ التغييرات.');
    res.redirect(303, `${base}/leads/${lead.id}`);
  });

  r.post('/leads/:id(\\d+)/delete', (req, res, next) => {
    const lead = q.lead.get(Number(req.params.id));
    if (!lead) return next();
    q.leadDelete.run(lead.id);
    flash(req, 'ok', `تم حذف الطلب ${lead.ref}.`);
    res.redirect(303, `${base}/leads`);
  });

  // ---------- Projects (portfolio) ----------
  function readProject(body, existing) {
    const values = {
      title: v.line(body.title),
      slug: v.line(body.slug).toLowerCase(),
      category: v.oneOf(body.category, ['tech', 'studio'], ''),
      client: v.line(body.client),
      summary: v.line(body.summary),
      body: v.block(body.body),
      link: v.line(body.link),
      featured: body.featured === 'on' ? 1 : 0,
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
      remove_image: body.remove_image === 'on',
    };
    const errors = {};
    if (values.title.length < 2 || values.title.length > 120) errors.title = 'العنوان مطلوب (حتى 120 حرف).';
    if (!values.category) errors.category = 'اختر القسم.';
    if (values.client.length > 120) errors.client = 'اسم العميل طويل.';
    if (values.summary.length < 10 || values.summary.length > 300) errors.summary = 'اكتب وصفاً مختصراً (10 إلى 300 حرف).';
    if (values.body.length > 6000) errors.body = 'التفاصيل طويلة (الحد 6000 حرف).';
    const link = v.url(values.link);
    if (link === null) errors.link = 'الرابط لازم يبدأ بـ https:// أو http://';
    else values.link = link;

    if (values.slug) {
      if (!v.slug(values.slug)) errors.slug = 'استخدم حروف وأرقام وشرطة بدون مسافات، مثل: cafe-website أو موقع-مطعم';
    } else {
      values.slug = v.slugify(values.title);
      if (values.slug.length < 3) values.slug = `project-${crypto.randomBytes(3).toString('hex')}`;
      let candidate = values.slug;
      for (let i = 2; q.projectBySlug.get(candidate) && q.projectBySlug.get(candidate).id !== existing?.id; i++) {
        candidate = `${values.slug}-${i}`;
      }
      values.slug = candidate;
    }
    const clash = values.slug && q.projectBySlug.get(values.slug);
    if (clash && clash.id !== existing?.id) errors.slug = 'هذا الرابط مستخدم لمشروع ثاني.';
    return { values, errors };
  }

  r.get('/projects', (req, res) => {
    res.render('admin/projects', { section: 'projects', projects: q.projects.all() });
  });

  r.get('/projects/new', (req, res) => {
    res.render('admin/project-form', {
      section: 'projects',
      project: null,
      values: { published: 1, featured: 0, sort: 0, category: '' },
      errors: {},
    });
  });

  async function saveProject(req, res, next, existing) {
    try {
      const { values, errors } = readProject(req.body, existing);
      if (req.uploadError) errors.image = req.uploadError;
      if (Object.keys(errors).length) {
        return res.status(422).render('admin/project-form', { section: 'projects', project: existing, values, errors });
      }
      let image = existing?.image || '';
      let thumb = existing?.thumb || '';
      const old = [];
      if (req.file) {
        try {
          const saved = await saveImage(files, req.file.buffer, { width: 1600, thumbWidth: 800, thumbRatio: 0.75 });
          old.push(image, thumb);
          image = saved.image;
          thumb = saved.thumb;
        } catch (err) {
          if (!(err instanceof ImageError)) throw err;
          return res
            .status(422)
            .render('admin/project-form', { section: 'projects', project: existing, values, errors: { image: err.message } });
        }
      } else if (values.remove_image) {
        old.push(image, thumb);
        image = '';
        thumb = '';
      }
      const row = { ...values, image, thumb, now: now() };
      delete row.remove_image;
      if (existing) q.projectUpdate.run({ ...row, id: existing.id });
      else q.projectInsert.run(row);
      dropImages(...old);
      flash(req, 'ok', existing ? 'تم حفظ المشروع.' : 'تمت إضافة المشروع، وصارت إله صفحة بالموقع.',
        values.published ? { href: `/work/${encodeURIComponent(values.slug)}`, label: 'افتح صفحة المشروع' } : null);
      res.redirect(303, `${base}/projects`);
    } catch (err) {
      next(err);
    }
  }

  r.post('/projects', ...withUpload('image'), (req, res, next) => saveProject(req, res, next, null));

  r.get('/projects/:id(\\d+)', (req, res, next) => {
    const project = q.project.get(Number(req.params.id));
    if (!project) return next();
    res.render('admin/project-form', { section: 'projects', project, values: project, errors: {} });
  });

  r.post('/projects/:id(\\d+)', ...withUpload('image'), (req, res, next) => {
    const project = q.project.get(Number(req.params.id));
    if (!project) return next();
    saveProject(req, res, next, project);
  });

  r.post('/projects/:id(\\d+)/delete', async (req, res, next) => {
    try {
      const project = q.project.get(Number(req.params.id));
      if (!project) return next();
      q.projectDelete.run(project.id);
      dropImages(project.image, project.thumb);
      flash(req, 'ok', 'تم حذف المشروع.');
      res.redirect(303, `${base}/projects`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Team ----------
  function readMember(body) {
    const values = {
      name: v.line(body.name),
      role: v.line(body.role),
      bio: v.line(body.bio),
      sort: v.intIn(body.sort, -9999, 9999, 0),
      remove_photo: body.remove_photo === 'on',
    };
    const errors = {};
    if (values.name.length < 2 || values.name.length > 80) errors.name = 'الاسم مطلوب (حتى 80 حرف).';
    if (values.role.length < 2 || values.role.length > 80) errors.role = 'الدور مطلوب، مثل: مطوّر مواقع.';
    if (values.bio.length > 300) errors.bio = 'النبذة طويلة (الحد 300 حرف).';
    return { values, errors };
  }

  r.get('/team', (req, res) => {
    res.render('admin/team', { section: 'team', team: q.team.all() });
  });

  r.get('/team/new', (req, res) => {
    res.render('admin/member-form', { section: 'team', member: null, values: { sort: 0 }, errors: {} });
  });

  async function saveMember(req, res, next, existing) {
    try {
      const { values, errors } = readMember(req.body);
      if (req.uploadError) errors.photo = req.uploadError;
      const render = (errs) =>
        res.status(422).render('admin/member-form', { section: 'team', member: existing, values, errors: errs });
      if (Object.keys(errors).length) return render(errors);
      let photo = existing?.photo || '';
      const old = [];
      if (req.file) {
        try {
          const saved = await saveImage(files, req.file.buffer, { width: 480, height: 480 });
          old.push(photo);
          photo = saved.image;
        } catch (err) {
          if (!(err instanceof ImageError)) throw err;
          return render({ photo: err.message });
        }
      } else if (values.remove_photo) {
        old.push(photo);
        photo = '';
      }
      const row = { name: values.name, role: values.role, bio: values.bio, sort: values.sort, photo, now: now() };
      if (existing) q.memberUpdate.run({ ...row, id: existing.id });
      else q.memberInsert.run(row);
      dropImages(...old);
      flash(req, 'ok', existing ? 'تم حفظ البيانات.' : 'تمت إضافة العضو.', { href: '/about#team', label: 'شوفه بصفحة من نحن' });
      res.redirect(303, `${base}/team`);
    } catch (err) {
      next(err);
    }
  }

  r.post('/team', ...withUpload('photo'), (req, res, next) => saveMember(req, res, next, null));

  r.get('/team/:id(\\d+)', (req, res, next) => {
    const member = q.member.get(Number(req.params.id));
    if (!member) return next();
    res.render('admin/member-form', { section: 'team', member, values: member, errors: {} });
  });

  r.post('/team/:id(\\d+)', ...withUpload('photo'), (req, res, next) => {
    const member = q.member.get(Number(req.params.id));
    if (!member) return next();
    saveMember(req, res, next, member);
  });

  r.post('/team/:id(\\d+)/delete', async (req, res, next) => {
    try {
      const member = q.member.get(Number(req.params.id));
      if (!member) return next();
      q.memberDelete.run(member.id);
      dropImages(member.photo);
      flash(req, 'ok', 'تم الحذف.');
      res.redirect(303, `${base}/team`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Settings ----------
  r.get('/settings', (req, res) => {
    res.render('admin/settings', { section: 'settings', schema: generalSchema, values: settings.get(), errors: {} });
  });

  r.post('/settings', (req, res) => {
    const { values, errors } = settings.validate(req.body, generalKeys);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/settings', {
        section: 'settings',
        schema: generalSchema,
        values: { ...settings.get(), ...Object.fromEntries(generalSchema.map((f) => [f.key, v.line(req.body[f.key])])) },
        errors,
      });
    }
    settings.save(values);
    flash(req, 'ok', 'تم حفظ الإعدادات، وتحدّث الموقع مباشرة.', { href: '/', label: 'افتح الموقع' });
    res.redirect(303, `${base}/settings`);
  });

  // ---------- Notifications (Telegram / email) ----------
  const notifyPage = (res, status, values, errors) =>
    res.status(status).render('admin/notifications', {
      section: 'notifications',
      schema: notifySchema,
      values,
      errors,
      channels: notifier.status(),
    });

  r.get('/notifications', (req, res) => notifyPage(res, 200, settings.get(), {}));

  r.post('/notifications', (req, res) => {
    const typed = typeof req.body.telegram_token === 'string' ? req.body.telegram_token.trim() : '';
    const { values, errors } = settings.validate(req.body, notifyKeys);
    if (typed && !TELEGRAM_TOKEN.test(typed)) errors.telegram_token = 'شكل التوكن غير صحيح. انسخه كامل من @BotFather (مثل 123456:ABC…).';
    if (values.smtp_host && !values.smtp_user) errors.smtp_user = 'اكتب إيميل الإرسال.';
    if (values.smtp_host && !values.smtp_pass) errors.smtp_pass = 'اكتب كلمة مرور الإرسال.';
    if (Object.keys(errors).length) {
      const shown = Object.fromEntries(
        notifySchema.filter((f) => f.type !== 'secret').map((f) => [f.key, v.line(req.body[f.key])])
      );
      return notifyPage(res, 422, { ...settings.get(), ...shown }, errors);
    }
    settings.save(values);
    flash(req, 'ok', 'تم حفظ إعدادات الإشعارات. جرّبها بزر «إرسال رسالة تجربة».');
    res.redirect(303, `${base}/notifications`);
  });

  r.post('/notifications/telegram', async (req, res, next) => {
    try {
      const typed = typeof req.body.telegram_token === 'string' ? req.body.telegram_token.trim() : '';
      if (typed && !TELEGRAM_TOKEN.test(typed)) {
        flash(req, 'error', 'شكل التوكن غير صحيح. انسخه كامل من @BotFather (مثل 123456:ABC…).');
        return res.redirect(303, `${base}/notifications`);
      }
      const token = typed || settings.get().telegram_token;
      try {
        const { chatId, name } = await notifier.detectTelegramChat(token);
        settings.save({ ...(typed ? { telegram_token: typed } : {}), telegram_chat_id: chatId });
        flash(req, 'ok', `تم ربط تيليگرام${name ? ` بمحادثة «${name}»` : ''}. هسه اضغط «إرسال رسالة تجربة».`);
      } catch (err) {
        if (typed) settings.save({ telegram_token: typed });
        flash(req, 'error', err.message || 'تعذر الاتصال بتيليگرام.');
      }
      res.redirect(303, `${base}/notifications`);
    } catch (err) {
      next(err);
    }
  });

  r.post('/notifications/test', async (req, res, next) => {
    try {
      const results = await notifier.test(`${config.siteUrl}${base}`);
      if (!results.length) flash(req, 'error', 'ما كو طريقة إشعار مفعّلة بعد. أضف تيليگرام أو الإيميل أولاً.');
      else {
        const names = { telegram: 'تيليگرام', email: 'الإيميل' };
        const failed = results.filter((x) => !x.ok);
        if (!failed.length) flash(req, 'ok', `تم إرسال رسالة التجربة عبر ${results.map((x) => names[x.channel]).join(' و')}. شيك عليها.`);
        else flash(req, 'error', failed.map((x) => `${names[x.channel]} ما اشتغل: ${x.error}`).join(' — '));
      }
      res.redirect(303, `${base}/notifications`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Backup ----------
  r.get('/backup', (req, res) => {
    const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    res.render('admin/backup', {
      section: 'backup',
      counts: [
        ['الطلبات', count('leads')],
        ['الخدمات', count('services')],
        ['الباقات', count('packages')],
        ['العروض', count('offers')],
        ['المشاريع', count('projects')],
        ['المقالات', count('posts')],
        ['الأسئلة', count('faqs')],
        ['آراء العملاء', count('testimonials')],
        ['شعارات العملاء', count('clients')],
        ['الفريق', count('team')],
      ],
    });
  });

  r.get('/backup/download', (req, res) => {
    // A copy of the whole database without login sessions.
    const copy = new Database(snapshot(db));
    try {
      copy.prepare('DELETE FROM sessions').run();
      copy.exec('VACUUM');
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/vnd.sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="four-backup-${stamp}.db"`);
      res.setHeader('Cache-Control', 'no-store');
      res.end(copy.serialize());
      log.info(`[admin] "${req.admin.username}" downloaded a backup`);
    } finally {
      copy.close();
    }
  });

  // ---------- Admin accounts ----------
  r.get('/admins', (req, res) => {
    res.render('admin/admins', { section: 'admins', admins: q.admins.all(), values: {}, errors: {} });
  });

  r.post('/admins', async (req, res, next) => {
    try {
      const username = v.line(req.body.username);
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const errors = {};
      if (!USERNAME.test(username)) errors.username = 'اسم المستخدم: 3–32 حرف إنگليزي أو رقم أو . _ -';
      else if (q.adminByName.get(username)) errors.username = 'اسم المستخدم موجود.';
      const problems = passwordProblems(password, username);
      if (problems.length) errors.password = problems.join(' ');
      if (Object.keys(errors).length) {
        return res.status(422).render('admin/admins', { section: 'admins', admins: q.admins.all(), values: { username }, errors });
      }
      q.adminInsert.run(username, await hashPassword(password), now());
      log.info(`[admin] "${req.admin.username}" created admin "${username}"`);
      flash(req, 'ok', `تمت إضافة الحساب ${username}.`);
      res.redirect(303, `${base}/admins`);
    } catch (err) {
      next(err);
    }
  });

  r.post('/admins/:id(\\d+)/delete', (req, res, next) => {
    const target = q.adminById.get(Number(req.params.id));
    if (!target) return next();
    if (target.id === req.admin.id) {
      flash(req, 'error', 'ما تگدر تحذف حسابك وانت داخل بيه.');
      return res.redirect(303, `${base}/admins`);
    }
    q.adminDelete.run(target.id);
    db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.adminId') = ?").run(target.id);
    log.info(`[admin] "${req.admin.username}" deleted admin "${target.username}"`);
    flash(req, 'ok', `تم حذف الحساب ${target.username}.`);
    res.redirect(303, `${base}/admins`);
  });

  // ---------- My account ----------
  r.get('/account', (req, res) => {
    res.render('admin/account', { section: 'account', errors: {} });
  });

  r.post('/account/password', async (req, res, next) => {
    try {
      const current = typeof req.body.current === 'string' ? req.body.current : '';
      const next1 = typeof req.body.password === 'string' ? req.body.password : '';
      const next2 = typeof req.body.confirm === 'string' ? req.body.confirm : '';
      const errors = {};
      if (!(await verifyPassword(current, req.admin.password_hash))) errors.current = 'كلمة المرور الحالية غير صحيحة.';
      const problems = passwordProblems(next1, req.admin.username);
      if (problems.length) errors.password = problems.join(' ');
      else if (next1 !== next2) errors.confirm = 'التأكيد ما يطابق كلمة المرور الجديدة.';
      if (Object.keys(errors).length) return res.status(422).render('admin/account', { section: 'account', errors });

      q.adminSetPass.run(await hashPassword(next1), req.admin.id);
      q.killSessions.run(req.sessionID, req.admin.id); // sign out every other device
      req.session.csrf = crypto.randomBytes(32).toString('base64url');
      flash(req, 'ok', 'تم تغيير كلمة المرور، وتم تسجيل الخروج من الأجهزة الأخرى.');
      res.redirect(303, `${base}/account`);
    } catch (err) {
      next(err);
    }
  });

  r.post('/account/sessions', (req, res) => {
    q.killSessions.run(req.sessionID, req.admin.id);
    flash(req, 'ok', 'تم تسجيل الخروج من كل الأجهزة الأخرى.');
    res.redirect(303, `${base}/account`);
  });

  // ---------- Testimonials ----------
  const tq = {
    all: db.prepare('SELECT * FROM testimonials ORDER BY sort ASC, id DESC'),
    one: db.prepare('SELECT * FROM testimonials WHERE id = ?'),
    insert: db.prepare(`INSERT INTO testimonials (name, role, quote, rating, photo, published, sort, created_at)
      VALUES (@name, @role, @quote, @rating, @photo, @published, @sort, @now)`),
    update: db.prepare(`UPDATE testimonials SET name=@name, role=@role, quote=@quote, rating=@rating, photo=@photo,
      published=@published, sort=@sort WHERE id=@id`),
    remove: db.prepare('DELETE FROM testimonials WHERE id = ?'),
  };

  function readTestimonial(body) {
    const values = {
      name: v.line(body.name),
      role: v.line(body.role),
      quote: v.block(body.quote),
      rating: v.intIn(body.rating, 1, 5, 5),
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
      remove_photo: body.remove_photo === 'on',
    };
    const errors = {};
    if (values.name.length < 2 || values.name.length > 80) errors.name = 'اسم العميل مطلوب (حتى 80 حرف).';
    if (values.role.length > 80) errors.role = 'طويل (الحد 80 حرف).';
    if (values.quote.length < 10 || values.quote.length > 600) errors.quote = 'اكتب رأي العميل (10 إلى 600 حرف).';
    return { values, errors };
  }

  async function saveWithImage(req, res, next, { existing, read, view, section, imageField, imageOpts, current, write, done, link }) {
    try {
      const { values, errors } = read(req.body, existing);
      if (req.uploadError) errors[imageField] = req.uploadError;
      const render = (errs) => res.status(422).render(view, { section, item: existing, values, errors: errs });
      if (Object.keys(errors).length) return render(errors);
      let { image, thumb } = current(existing);
      const old = [];
      if (req.file) {
        try {
          const saved = await saveImage(files, req.file.buffer, imageOpts);
          old.push(image, thumb);
          image = saved.image;
          thumb = saved.thumb;
        } catch (err) {
          if (!(err instanceof ImageError)) throw err;
          return render({ [imageField]: err.message });
        }
      } else if (values[`remove_${imageField}`]) {
        old.push(image, thumb);
        image = '';
        thumb = '';
      }
      const written = write(values, { image, thumb }, existing);
      dropImages(...old);
      flash(req, 'ok', existing ? 'تم الحفظ.' : 'تمت الإضافة.', typeof link === 'function' ? link(values, written) : null);
      res.redirect(303, done);
    } catch (err) {
      next(err);
    }
  }

  const testimonialSave = (existing) => ({
    existing,
    read: readTestimonial,
    view: 'admin/testimonial-form',
    section: 'testimonials',
    imageField: 'photo',
    imageOpts: { width: 240, height: 240 },
    current: (e) => ({ image: e?.photo || '', thumb: '' }),
    write: (val, img, e) => {
      const row = { name: val.name, role: val.role, quote: val.quote, rating: val.rating, photo: img.image,
        published: val.published, sort: val.sort, now: now() };
      if (e) tq.update.run({ ...row, id: e.id });
      else tq.insert.run(row);
    },
    done: `${base}/testimonials`,
    link: (val) => (val.published ? { href: '/#testimonials', label: 'شوفه بالرئيسية' } : null),
  });

  r.get('/testimonials', (req, res) => {
    res.render('admin/testimonials', { section: 'testimonials', items: tq.all.all() });
  });
  r.get('/testimonials/new', (req, res) => {
    res.render('admin/testimonial-form', { section: 'testimonials', item: null, values: { rating: 5, published: 1, sort: 0 }, errors: {} });
  });
  r.post('/testimonials', ...withUpload('photo'), (req, res, next) => saveWithImage(req, res, next, testimonialSave(null)));
  r.get('/testimonials/:id(\\d+)', (req, res, next) => {
    const item = tq.one.get(Number(req.params.id));
    if (!item) return next();
    res.render('admin/testimonial-form', { section: 'testimonials', item, values: item, errors: {} });
  });
  r.post('/testimonials/:id(\\d+)', ...withUpload('photo'), (req, res, next) => {
    const item = tq.one.get(Number(req.params.id));
    if (!item) return next();
    saveWithImage(req, res, next, testimonialSave(item));
  });
  r.post('/testimonials/:id(\\d+)/delete', async (req, res, next) => {
    try {
      const item = tq.one.get(Number(req.params.id));
      if (!item) return next();
      tq.remove.run(item.id);
      dropImages(item.photo);
      flash(req, 'ok', 'تم الحذف.');
      res.redirect(303, `${base}/testimonials`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Client logos ----------
  const cq = {
    all: db.prepare('SELECT * FROM clients ORDER BY sort ASC, id ASC'),
    one: db.prepare('SELECT * FROM clients WHERE id = ?'),
    insert: db.prepare('INSERT INTO clients (name, logo, url, sort, created_at) VALUES (@name, @logo, @url, @sort, @now)'),
    update: db.prepare('UPDATE clients SET name=@name, logo=@logo, url=@url, sort=@sort WHERE id=@id'),
    remove: db.prepare('DELETE FROM clients WHERE id = ?'),
  };

  function readClient(body) {
    const values = {
      name: v.line(body.name),
      url: v.line(body.url),
      sort: v.intIn(body.sort, -9999, 9999, 0),
      remove_logo: body.remove_logo === 'on',
    };
    const errors = {};
    if (values.name.length < 2 || values.name.length > 80) errors.name = 'اسم العميل مطلوب (حتى 80 حرف).';
    const u = v.url(values.url);
    if (u === null) errors.url = 'الرابط لازم يبدأ بـ https://';
    else values.url = u;
    return { values, errors };
  }

  const clientSave = (existing) => ({
    existing,
    read: readClient,
    view: 'admin/client-form',
    section: 'clients',
    imageField: 'logo',
    imageOpts: { width: 400 },
    current: (e) => ({ image: e?.logo || '', thumb: '' }),
    write: (val, img, e) => {
      const row = { name: val.name, url: val.url, sort: val.sort, logo: img.image, now: now() };
      if (e) cq.update.run({ ...row, id: e.id });
      else cq.insert.run(row);
    },
    done: `${base}/clients`,
    link: () => ({ href: '/#clients', label: 'شوفه بالرئيسية' }),
  });

  r.get('/clients', (req, res) => {
    res.render('admin/clients', { section: 'clients', items: cq.all.all() });
  });
  r.get('/clients/new', (req, res) => {
    res.render('admin/client-form', { section: 'clients', item: null, values: { sort: 0 }, errors: {} });
  });
  r.post('/clients', ...withUpload('logo'), (req, res, next) => saveWithImage(req, res, next, clientSave(null)));
  r.get('/clients/:id(\\d+)', (req, res, next) => {
    const item = cq.one.get(Number(req.params.id));
    if (!item) return next();
    res.render('admin/client-form', { section: 'clients', item, values: item, errors: {} });
  });
  r.post('/clients/:id(\\d+)', ...withUpload('logo'), (req, res, next) => {
    const item = cq.one.get(Number(req.params.id));
    if (!item) return next();
    saveWithImage(req, res, next, clientSave(item));
  });
  r.post('/clients/:id(\\d+)/delete', async (req, res, next) => {
    try {
      const item = cq.one.get(Number(req.params.id));
      if (!item) return next();
      cq.remove.run(item.id);
      dropImages(item.logo);
      flash(req, 'ok', 'تم الحذف.');
      res.redirect(303, `${base}/clients`);
    } catch (err) {
      next(err);
    }
  });

  // ---------- Blog posts ----------
  const pq = {
    all: db.prepare('SELECT * FROM posts ORDER BY published ASC, COALESCE(NULLIF(published_at, \'\'), created_at) DESC'),
    one: db.prepare('SELECT * FROM posts WHERE id = ?'),
    bySlug: db.prepare('SELECT id FROM posts WHERE slug = ?'),
    insert: db.prepare(`INSERT INTO posts (slug, title, category, excerpt, body, cover, thumb, published, published_at, created_at, updated_at)
      VALUES (@slug, @title, @category, @excerpt, @body, @cover, @thumb, @published, @published_at, @now, @now)`),
    update: db.prepare(`UPDATE posts SET slug=@slug, title=@title, category=@category, excerpt=@excerpt, body=@body,
      cover=@cover, thumb=@thumb, published=@published, published_at=@published_at, updated_at=@now WHERE id=@id`),
    remove: db.prepare('DELETE FROM posts WHERE id = ?'),
  };

  function readPost(body, existing) {
    const values = {
      title: v.line(body.title),
      slug: v.line(body.slug).toLowerCase(),
      category: v.oneOf(body.category, ['general', 'tech', 'studio'], 'general'),
      excerpt: v.line(body.excerpt),
      body: v.block(body.body),
      published: body.published === 'on' ? 1 : 0,
      remove_cover: body.remove_cover === 'on',
    };
    const errors = {};
    if (values.title.length < 5 || values.title.length > 150) errors.title = 'العنوان مطلوب (5 إلى 150 حرف).';
    if (values.excerpt.length > 300) errors.excerpt = 'المقدمة طويلة (الحد 300 حرف).';
    if (values.body.length < 50) errors.body = 'المقال قصير جداً (50 حرف على الأقل).';
    else if (values.body.length > 30000) errors.body = 'المقال طويل جداً.';
    if (values.slug) {
      if (!v.slug(values.slug)) errors.slug = 'استخدم حروف وأرقام وشرطة بدون مسافات.';
    } else {
      values.slug = v.slugify(values.title) || `post-${crypto.randomBytes(3).toString('hex')}`;
      let candidate = values.slug;
      for (let i = 2; pq.bySlug.get(candidate) && pq.bySlug.get(candidate).id !== existing?.id; i++) candidate = `${values.slug}-${i}`;
      values.slug = candidate;
    }
    const clash = values.slug && pq.bySlug.get(values.slug);
    if (clash && clash.id !== existing?.id) errors.slug = 'هذا الرابط مستخدم لمقال ثاني.';
    return { values, errors };
  }

  const postSave = (existing) => ({
    existing,
    read: readPost,
    view: 'admin/post-form',
    section: 'posts',
    imageField: 'cover',
    imageOpts: { width: 1600, thumbWidth: 800, thumbRatio: 0.5625 },
    current: (e) => ({ image: e?.cover || '', thumb: e?.thumb || '' }),
    write: (val, img, e) => {
      const publishedAt = val.published ? e?.published_at || now() : e?.published_at || '';
      const row = { slug: val.slug, title: val.title, category: val.category, excerpt: val.excerpt, body: val.body,
        cover: img.image, thumb: img.thumb, published: val.published, published_at: publishedAt, now: now() };
      if (e) pq.update.run({ ...row, id: e.id });
      else pq.insert.run(row);
    },
    done: `${base}/posts`,
    link: (val) => (val.published ? { href: `/blog/${encodeURIComponent(val.slug)}`, label: 'افتح صفحة المقال' } : null),
  });

  r.get('/posts', (req, res) => {
    res.render('admin/posts', { section: 'posts', items: pq.all.all() });
  });
  r.get('/posts/new', (req, res) => {
    res.render('admin/post-form', { section: 'posts', item: null, values: { category: 'general', published: 0 }, errors: {} });
  });
  r.post('/posts', ...withUpload('cover'), (req, res, next) => saveWithImage(req, res, next, postSave(null)));
  r.get('/posts/:id(\\d+)', (req, res, next) => {
    const item = pq.one.get(Number(req.params.id));
    if (!item) return next();
    res.render('admin/post-form', { section: 'posts', item, values: item, errors: {} });
  });
  r.post('/posts/:id(\\d+)', ...withUpload('cover'), (req, res, next) => {
    const item = pq.one.get(Number(req.params.id));
    if (!item) return next();
    saveWithImage(req, res, next, postSave(item));
  });
  r.post('/posts/:id(\\d+)/delete', async (req, res, next) => {
    try {
      const item = pq.one.get(Number(req.params.id));
      if (!item) return next();
      pq.remove.run(item.id);
      dropImages(item.cover, item.thumb);
      flash(req, 'ok', 'تم حذف المقال.');
      res.redirect(303, `${base}/posts`);
    } catch (err) {
      next(err);
    }
  });

  registerContentRoutes(r, ctx, { base, flash });

  // Unknown admin URL
  r.use((req, res) => {
    res.status(404).render('admin/not-found', { section: '' });
  });

  return r;
}
