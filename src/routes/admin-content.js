// Admin pages for services, packages, offers and FAQ.
// Every change shows on the public site straight away; a new service gets its own page at /services/<key>.
import crypto from 'node:crypto';
import { contentIcons } from '../lib/icons.js';
import { faqGroupList, packageAccents, otherService } from '../content/site.js';
import { lines } from '../lib/content.js';
import * as v from '../lib/validate.js';
import { now } from '../db.js';

const RESERVED_KEYS = new Set([otherService[0], 'new', 'admin']);
const ID = '/:id(\\d+)';

export function registerContentRoutes(r, ctx, { base, flash }) {
  const { db, content } = ctx;
  const changed = () => content.invalidate();
  const branchName = (b) => (b === 'tech' ? 'Four Tech' : 'Four Studio');

  // Services and packages share one set of keys (the request form uses both).
  const keyUse = db.prepare(
    "SELECT 'service' AS kind, id FROM services WHERE key = ? UNION ALL SELECT 'package' AS kind, id FROM packages WHERE key = ?"
  );
  const keyFree = (key) => !RESERVED_KEYS.has(key) && !keyUse.get(key, key);

  /** Checks or creates the page key. Returns { key } or { error }. */
  function makeKey(wanted, title, prefix) {
    if (wanted) {
      const k = v.slug(wanted);
      if (!k || k.length < 3 || k.length > 60) return { error: 'استخدم حروف وأرقام وشرطة بدون مسافات (3 إلى 60)، مثل: video-ads' };
      if (!keyFree(k)) return { error: 'هذا الرابط مستخدم. اختر غيره.' };
      return { key: k };
    }
    let k = v.slugify(title).slice(0, 50).replace(/-+$/, '');
    if (k.length < 3) k = `${prefix}-${crypto.randomBytes(3).toString('hex')}`;
    let candidate = k;
    for (let i = 2; !keyFree(candidate); i++) candidate = `${k}-${i}`;
    return { key: candidate };
  }

  /** One item per line, with limits. */
  function readList(raw, { min = 1, max = 20, maxLen = 200 } = {}) {
    const items = lines(v.block(raw));
    if (items.length < min) return { items, error: min === 1 ? 'اكتب بند واحد على الأقل (كل بند بسطر).' : `اكتب ${min} بنود على الأقل.` };
    if (items.length > max) return { items, error: `الحد ${max} بند.` };
    if (items.some((x) => x.length > maxLen)) return { items, error: `كل بند لازم يكون أقصر من ${maxLen} حرف.` };
    return { items };
  }

  const lenErr = (value, min, max, msg) => (value.length < min || value.length > max ? msg : '');
  const leadsUsing = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status != 'spam' AND (',' || services || ',') LIKE ?");
  const countLeadsFor = (key) => leadsUsing.get(`%,${key},%`).n;

  // =====================================================================
  // Services
  // =====================================================================
  const sq = {
    all: db.prepare('SELECT * FROM services ORDER BY branch ASC, sort ASC, id ASC'),
    one: db.prepare('SELECT * FROM services WHERE id = ?'),
    insert: db.prepare(`INSERT INTO services
      (key, branch, label, title, icon, summary, includes, ideal_for, note, price_from, published, sort, created_at, updated_at)
      VALUES (@key, @branch, @label, @title, @icon, @summary, @includes, @ideal_for, @note, @price_from, @published, @sort, @now, @now)`),
    update: db.prepare(`UPDATE services SET branch=@branch, label=@label, title=@title, icon=@icon, summary=@summary,
      includes=@includes, ideal_for=@ideal_for, note=@note, price_from=@price_from, published=@published, sort=@sort,
      updated_at=@now WHERE id=@id`),
    remove: db.prepare('DELETE FROM services WHERE id = ?'),
  };

  function readService(body, existing) {
    const values = {
      branch: v.oneOf(body.branch, ['tech', 'studio'], ''),
      title: v.line(body.title),
      label: v.line(body.label),
      key: existing ? existing.key : v.line(body.key).toLowerCase(),
      icon: v.oneOf(body.icon, contentIcons, 'grid'),
      summary: v.line(body.summary),
      includes: v.block(body.includes),
      ideal_for: v.line(body.ideal_for),
      note: v.line(body.note),
      price_from: v.line(body.price_from),
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
    };
    const errors = {};
    if (!values.branch) errors.branch = 'اختر القسم.';
    const t = lenErr(values.title, 2, 120, 'اسم الخدمة مطلوب (2 إلى 120 حرف).');
    if (t) errors.title = t;
    if (values.label.length > 60) errors.label = 'الاسم المختصر طويل (الحد 60 حرف).';
    if (!values.label) values.label = values.title.slice(0, 60);
    const s = lenErr(values.summary, 10, 300, 'اكتب وصف مختصر (10 إلى 300 حرف).');
    if (s) errors.summary = s;
    const list = readList(values.includes);
    if (list.error) errors.includes = list.error;
    values.includes = list.items.join('\n');
    if (values.ideal_for.length > 300) errors.ideal_for = 'طويل (الحد 300 حرف).';
    if (values.note.length > 300) errors.note = 'طويلة (الحد 300 حرف).';
    if (values.price_from.length > 30) errors.price_from = 'السعر قصير لو سمحت، مثل: 450$ أو 250$ شهرياً';
    if (!existing && !errors.title) {
      const k = makeKey(values.key, values.title, 'service');
      if (k.error) errors.key = k.error;
      else values.key = k.key;
    }
    return { values, errors };
  }

  const serviceForm = (res, status, service, values, errors) =>
    res.status(status).render('admin/service-form', {
      section: 'services',
      service,
      values,
      errors,
      icons: contentIcons,
      leadCount: service ? countLeadsFor(service.key) : 0,
    });

  r.get('/services', (req, res) => {
    const all = sq.all.all();
    res.render('admin/services', {
      section: 'services',
      groups: [
        { branch: 'tech', title: 'Four Tech', items: all.filter((s) => s.branch === 'tech') },
        { branch: 'studio', title: 'Four Studio', items: all.filter((s) => s.branch === 'studio') },
      ],
    });
  });

  r.get('/services/new', (req, res) => {
    const branch = v.oneOf(req.query.branch, ['tech', 'studio'], '');
    serviceForm(res, 200, null, { branch, icon: branch === 'studio' ? 'camera' : 'globe', published: 1, sort: 0 }, {});
  });

  r.post('/services', (req, res) => {
    const { values, errors } = readService(req.body, null);
    if (Object.keys(errors).length) return serviceForm(res, 422, null, values, errors);
    sq.insert.run({ ...values, now: now() });
    changed();
    flash(req, 'ok', `تمت إضافة «${values.title}»${values.published ? '، وصارت إلها صفحة بالموقع' : ''}.`,
      values.published ? { href: `/services/${encodeURIComponent(values.key)}`, label: 'افتح صفحة الخدمة' } : null);
    res.redirect(303, `${base}/services`);
  });

  r.get(`/services${ID}`, (req, res, next) => {
    const service = sq.one.get(Number(req.params.id));
    if (!service) return next();
    serviceForm(res, 200, service, service, {});
  });

  r.post(`/services${ID}`, (req, res, next) => {
    const service = sq.one.get(Number(req.params.id));
    if (!service) return next();
    const { values, errors } = readService(req.body, service);
    if (Object.keys(errors).length) return serviceForm(res, 422, service, { ...values, key: service.key }, errors);
    sq.update.run({ ...values, id: service.id, now: now() });
    changed();
    flash(req, 'ok', 'تم حفظ الخدمة.', values.published ? { href: `/services/${encodeURIComponent(service.key)}`, label: 'افتح صفحة الخدمة' } : null);
    res.redirect(303, `${base}/services/${service.id}`);
  });

  r.post(`/services${ID}/delete`, (req, res, next) => {
    const service = sq.one.get(Number(req.params.id));
    if (!service) return next();
    sq.remove.run(service.id);
    db.prepare('UPDATE offers SET service = ? WHERE service = ?').run('', service.key);
    changed();
    flash(req, 'ok', `تم حذف «${service.title}». الطلبات القديمة تبقى محفوظة.`);
    res.redirect(303, `${base}/services`);
  });

  // =====================================================================
  // Packages
  // =====================================================================
  const kq = {
    all: db.prepare('SELECT * FROM packages ORDER BY sort ASC, id ASC'),
    one: db.prepare('SELECT * FROM packages WHERE id = ?'),
    insert: db.prepare(`INSERT INTO packages
      (key, name, audience, period, accent, price, offer_price, includes, recommended, published, sort, created_at, updated_at)
      VALUES (@key, @name, @audience, @period, @accent, @price, @offer_price, @includes, @recommended, @published, @sort, @now, @now)`),
    update: db.prepare(`UPDATE packages SET name=@name, audience=@audience, period=@period, accent=@accent, price=@price,
      offer_price=@offer_price, includes=@includes, recommended=@recommended, published=@published, sort=@sort, updated_at=@now
      WHERE id=@id`),
    remove: db.prepare('DELETE FROM packages WHERE id = ?'),
  };
  const accentKeys = packageAccents.map(([k]) => k);

  function readPackage(body, existing) {
    const values = {
      name: v.line(body.name),
      key: existing ? existing.key : v.line(body.key).toLowerCase(),
      audience: v.line(body.audience),
      period: v.line(body.period),
      accent: v.oneOf(body.accent, accentKeys, 'teal'),
      price: v.line(body.price),
      offer_price: v.line(body.offer_price),
      includes: v.block(body.includes),
      recommended: body.recommended === 'on' ? 1 : 0,
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
    };
    const errors = {};
    const n = lenErr(values.name, 2, 80, 'اسم الباقة مطلوب (2 إلى 80 حرف).');
    if (n) errors.name = n;
    if (values.audience.length > 120) errors.audience = 'طويل (الحد 120 حرف).';
    if (values.period.length > 40) errors.period = 'قصير لو سمحت، مثل: شهرياً أو دفعة واحدة';
    if (values.price.length > 30) errors.price = 'السعر قصير لو سمحت، مثل: 390$';
    if (values.offer_price.length > 30) errors.offer_price = 'السعر قصير لو سمحت، مثل: 300$';
    if (values.offer_price && !values.price) errors.offer_price = 'اكتب السعر الأصلي أولاً، حتى ينعرض مشطوب جنب سعر العرض.';
    const list = readList(values.includes);
    if (list.error) errors.includes = list.error;
    values.includes = list.items.join('\n');
    if (!existing && !errors.name) {
      const k = makeKey(values.key, values.name, 'package');
      if (k.error) errors.key = k.error;
      else values.key = k.key;
    }
    return { values, errors };
  }

  const packageForm = (res, status, item, values, errors) =>
    res.status(status).render('admin/package-form', {
      section: 'packages',
      item,
      values,
      errors,
      accents: packageAccents,
      leadCount: item ? countLeadsFor(item.key) : 0,
    });

  r.get('/packages', (req, res) => {
    res.render('admin/packages', { section: 'packages', items: kq.all.all() });
  });

  r.get('/packages/new', (req, res) => {
    packageForm(res, 200, null, { accent: 'teal', published: 1, sort: 0, period: 'شهرياً' }, {});
  });

  r.post('/packages', (req, res) => {
    const { values, errors } = readPackage(req.body, null);
    if (Object.keys(errors).length) return packageForm(res, 422, null, values, errors);
    kq.insert.run({ ...values, now: now() });
    changed();
    flash(req, 'ok', `تمت إضافة «${values.name}».`,
      values.published ? { href: `/packages#${encodeURIComponent(values.key)}`, label: 'شوفها بصفحة الباقات' } : null);
    res.redirect(303, `${base}/packages`);
  });

  r.get(`/packages${ID}`, (req, res, next) => {
    const item = kq.one.get(Number(req.params.id));
    if (!item) return next();
    packageForm(res, 200, item, item, {});
  });

  r.post(`/packages${ID}`, (req, res, next) => {
    const item = kq.one.get(Number(req.params.id));
    if (!item) return next();
    const { values, errors } = readPackage(req.body, item);
    if (Object.keys(errors).length) return packageForm(res, 422, item, { ...values, key: item.key }, errors);
    kq.update.run({ ...values, id: item.id, now: now() });
    changed();
    flash(req, 'ok', 'تم حفظ الباقة.', values.published ? { href: `/packages#${encodeURIComponent(item.key)}`, label: 'شوفها بصفحة الباقات' } : null);
    res.redirect(303, `${base}/packages/${item.id}`);
  });

  r.post(`/packages${ID}/delete`, (req, res, next) => {
    const item = kq.one.get(Number(req.params.id));
    if (!item) return next();
    kq.remove.run(item.id);
    db.prepare('UPDATE offers SET package = ? WHERE package = ?').run('', item.key);
    db.prepare('UPDATE offers SET service = ? WHERE service = ?').run('', item.key);
    changed();
    flash(req, 'ok', `تم حذف «${item.name}». الطلبات القديمة تبقى محفوظة.`);
    res.redirect(303, `${base}/packages`);
  });

  // =====================================================================
  // Offers
  // =====================================================================
  const oq = {
    all: db.prepare('SELECT * FROM offers ORDER BY sort ASC, id ASC'),
    one: db.prepare('SELECT * FROM offers WHERE id = ?'),
    insert: db.prepare(`INSERT INTO offers (title, text, icon, cta, service, package, published, sort, created_at, updated_at)
      VALUES (@title, @text, @icon, @cta, @service, @package, @published, @sort, @now, @now)`),
    update: db.prepare(`UPDATE offers SET title=@title, text=@text, icon=@icon, cta=@cta, service=@service, package=@package,
      published=@published, sort=@sort, updated_at=@now WHERE id=@id`),
    remove: db.prepare('DELETE FROM offers WHERE id = ?'),
  };

  function readOffer(body) {
    const packageKeys = content.packages({ all: true }).map((p) => p.key);
    const values = {
      title: v.line(body.title),
      text: v.line(body.text),
      icon: v.oneOf(body.icon, contentIcons, 'bolt'),
      cta: v.line(body.cta) || 'اطلب العرض',
      service: v.oneOf(body.service, content.serviceKeys(), ''),
      package: v.oneOf(body.package, packageKeys, ''),
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
    };
    const errors = {};
    const t = lenErr(values.title, 3, 100, 'عنوان العرض مطلوب (3 إلى 100 حرف).');
    if (t) errors.title = t;
    const x = lenErr(values.text, 10, 400, 'اكتب تفاصيل العرض (10 إلى 400 حرف).');
    if (x) errors.text = x;
    if (/\{[^}]*\}/.test(values.text.replace(/\{(price|offer)\}/g, ''))) errors.text = 'الكلمات بين {} المسموحة بس: {price} و {offer}.';
    else if (/\{(price|offer)\}/.test(values.text) && !values.package) errors.package = 'اختر الباقة حتى ينكتب سعرها مكان {price} أو {offer}.';
    if (values.cta.length > 40) errors.cta = 'نص الزر قصير لو سمحت (الحد 40 حرف).';
    return { values, errors };
  }

  function offerChoices() {
    const opts = content.serviceOptions();
    return {
      services: [
        ...content.services({ all: true }).map((s) => [s.key, `${branchName(s.branch)}: ${s.label}`]),
        ...content.packages({ all: true }).map((p) => [p.key, `باقة: ${p.name}`]),
        otherService,
      ],
      packages: content.packages({ all: true }).map((p) => [p.key, p.name, p.price, p.offer]),
      opts,
    };
  }

  const offerForm = (res, status, item, values, errors) =>
    res.status(status).render('admin/offer-form', {
      section: 'offers',
      item,
      values,
      errors,
      icons: contentIcons,
      choices: offerChoices(),
      visible: item ? (content.offers({ all: true }).find((o) => o.id === item.id) || {}).visible : true,
    });

  r.get('/offers', (req, res) => {
    const resolved = new Map(content.offers({ all: true }).map((o) => [o.id, o]));
    res.render('admin/offers', {
      section: 'offers',
      items: oq.all.all().map((o) => ({ ...o, visible: resolved.get(o.id)?.visible })),
      serviceLabel: content.serviceLabel,
    });
  });

  r.get('/offers/new', (req, res) => {
    offerForm(res, 200, null, { icon: 'bolt', cta: 'اطلب العرض', published: 1, sort: 0 }, {});
  });

  r.post('/offers', (req, res) => {
    const { values, errors } = readOffer(req.body);
    if (Object.keys(errors).length) return offerForm(res, 422, null, values, errors);
    oq.insert.run({ ...values, now: now() });
    changed();
    flash(req, 'ok', `تمت إضافة العرض «${values.title}».`, values.published ? { href: '/packages#offers', label: 'شوفه بالموقع' } : null);
    res.redirect(303, `${base}/offers`);
  });

  r.get(`/offers${ID}`, (req, res, next) => {
    const item = oq.one.get(Number(req.params.id));
    if (!item) return next();
    offerForm(res, 200, item, item, {});
  });

  r.post(`/offers${ID}`, (req, res, next) => {
    const item = oq.one.get(Number(req.params.id));
    if (!item) return next();
    const { values, errors } = readOffer(req.body);
    if (Object.keys(errors).length) return offerForm(res, 422, item, values, errors);
    oq.update.run({ ...values, id: item.id, now: now() });
    changed();
    flash(req, 'ok', 'تم حفظ العرض.', values.published ? { href: '/packages#offers', label: 'شوفه بالموقع' } : null);
    res.redirect(303, `${base}/offers/${item.id}`);
  });

  r.post(`/offers${ID}/delete`, (req, res, next) => {
    const item = oq.one.get(Number(req.params.id));
    if (!item) return next();
    oq.remove.run(item.id);
    changed();
    flash(req, 'ok', 'تم حذف العرض.');
    res.redirect(303, `${base}/offers`);
  });

  // =====================================================================
  // FAQ
  // =====================================================================
  const fq = {
    all: db.prepare('SELECT * FROM faqs ORDER BY sort ASC, id ASC'),
    one: db.prepare('SELECT * FROM faqs WHERE id = ?'),
    insert: db.prepare(`INSERT INTO faqs (grp, question, answer, published, sort, created_at, updated_at)
      VALUES (@grp, @question, @answer, @published, @sort, @now, @now)`),
    update: db.prepare('UPDATE faqs SET grp=@grp, question=@question, answer=@answer, published=@published, sort=@sort, updated_at=@now WHERE id=@id'),
    remove: db.prepare('DELETE FROM faqs WHERE id = ?'),
  };
  const groupKeys = faqGroupList.map(([k]) => k);
  // Where each group shows on the site.
  const groupPages = { general: ['/faq', '/'], tech: ['/faq', '/tech'], studio: ['/faq', '/studio'], packages: ['/faq', '/packages'] };

  function readFaq(body) {
    const values = {
      grp: v.oneOf(body.grp, groupKeys, ''),
      question: v.line(body.question),
      answer: v.block(body.answer),
      published: body.published === 'on' ? 1 : 0,
      sort: v.intIn(body.sort, -9999, 9999, 0),
    };
    const errors = {};
    if (!values.grp) errors.grp = 'اختر القسم.';
    const q = lenErr(values.question, 5, 200, 'اكتب السؤال (5 إلى 200 حرف).');
    if (q) errors.question = q;
    const a = lenErr(values.answer, 5, 1500, 'اكتب الجواب (5 إلى 1500 حرف).');
    if (a) errors.answer = a;
    return { values, errors };
  }

  const faqForm = (res, status, item, values, errors) =>
    res.status(status).render('admin/faq-form', { section: 'faqs', item, values, errors, groups: faqGroupList, groupPages });

  r.get('/faqs', (req, res) => {
    const all = fq.all.all();
    res.render('admin/faqs', {
      section: 'faqs',
      groups: faqGroupList.map(([key, title]) => ({ key, title, items: all.filter((f) => f.grp === key), pages: groupPages[key] })),
    });
  });

  r.get('/faqs/new', (req, res) => {
    faqForm(res, 200, null, { grp: v.oneOf(req.query.grp, groupKeys, ''), published: 1, sort: 0 }, {});
  });

  r.post('/faqs', (req, res) => {
    const { values, errors } = readFaq(req.body);
    if (Object.keys(errors).length) return faqForm(res, 422, null, values, errors);
    fq.insert.run({ ...values, now: now() });
    changed();
    flash(req, 'ok', 'تمت إضافة السؤال.', values.published ? { href: '/faq', label: 'شوفه بصفحة الأسئلة' } : null);
    res.redirect(303, `${base}/faqs`);
  });

  r.get(`/faqs${ID}`, (req, res, next) => {
    const item = fq.one.get(Number(req.params.id));
    if (!item) return next();
    faqForm(res, 200, item, item, {});
  });

  r.post(`/faqs${ID}`, (req, res, next) => {
    const item = fq.one.get(Number(req.params.id));
    if (!item) return next();
    const { values, errors } = readFaq(req.body);
    if (Object.keys(errors).length) return faqForm(res, 422, item, values, errors);
    fq.update.run({ ...values, id: item.id, now: now() });
    changed();
    flash(req, 'ok', 'تم حفظ السؤال.', values.published ? { href: '/faq', label: 'شوفه بصفحة الأسئلة' } : null);
    res.redirect(303, `${base}/faqs`);
  });

  r.post(`/faqs${ID}/delete`, (req, res, next) => {
    const item = fq.one.get(Number(req.params.id));
    if (!item) return next();
    fq.remove.run(item.id);
    changed();
    flash(req, 'ok', 'تم حذف السؤال.');
    res.redirect(303, `${base}/faqs`);
  });
}
