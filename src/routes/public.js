// Public pages and the request (quote) form.
import express from 'express';
import crypto from 'node:crypto';
import { brand, budgetOptions, timelineOptions, contactMethods, labelOf } from '../content/site.js';
import { techStandards, techDeliverables, studioDay, studioDeliverables } from '../content/services.js';
import { packageNotes } from '../content/packages.js';
import { renderPost, plainText, readingMinutes } from '../lib/markdown.js';
import { whyFour, processSteps, values } from '../content/home.js';
import { hashIp } from '../lib/security.js';
import { now } from '../db.js';
import * as v from '../lib/validate.js';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REF_PATTERN = /^F4-[A-HJ-NP-Z2-9]{6}$/;

function newRef() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (const b of bytes) s += REF_ALPHABET[b % REF_ALPHABET.length];
  return `F4-${s}`;
}

const page = (path, title, description, extra = {}) => ({ path, title, description, ...extra });

function statsFrom(settings) {
  return [1, 2, 3, 4]
    .map((i) => ({ value: settings[`stat${i}_value`], label: settings[`stat${i}_label`] }))
    .filter((st) => st.value && st.label);
}

/** "450$" or "2,500$ شهرياً" → 450 / 2500 (for structured data); null if there is no number. */
function priceNumber(text) {
  const m = String(text || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

const POSTS_PER_PAGE = 9;
const CATEGORY_LABELS = { general: 'عام', tech: 'Four Tech', studio: 'Four Studio' };

export function publicRouter(ctx) {
  const { config, db, content, formTokens, limiters, notifier, log } = ctx;
  const r = express.Router();

  const q = {
    featured: db.prepare(
      'SELECT * FROM projects WHERE published = 1 ORDER BY featured DESC, sort ASC, created_at DESC LIMIT 6'
    ),
    projects: db.prepare('SELECT * FROM projects WHERE published = 1 ORDER BY sort ASC, created_at DESC'),
    projectsByCat: db.prepare(
      'SELECT * FROM projects WHERE published = 1 AND category = ? ORDER BY sort ASC, created_at DESC'
    ),
    project: db.prepare('SELECT * FROM projects WHERE published = 1 AND slug = ?'),
    related: db.prepare(
      'SELECT * FROM projects WHERE published = 1 AND category = ? AND id != ? ORDER BY sort ASC, created_at DESC LIMIT 3'
    ),
    team: db.prepare('SELECT * FROM team ORDER BY sort ASC, id ASC'),
    clients: db.prepare('SELECT * FROM clients ORDER BY sort ASC, id ASC'),
    testimonials: db.prepare('SELECT * FROM testimonials WHERE published = 1 ORDER BY sort ASC, id DESC LIMIT 9'),
    latestPosts: db.prepare('SELECT * FROM posts WHERE published = 1 ORDER BY published_at DESC LIMIT ?'),
    postsPage: db.prepare('SELECT * FROM posts WHERE published = 1 ORDER BY published_at DESC LIMIT ? OFFSET ?'),
    postsCount: db.prepare('SELECT COUNT(*) AS n FROM posts WHERE published = 1'),
    postsByCat: db.prepare('SELECT * FROM posts WHERE published = 1 AND category = ? ORDER BY published_at DESC LIMIT ? OFFSET ?'),
    postsByCatCount: db.prepare('SELECT COUNT(*) AS n FROM posts WHERE published = 1 AND category = ?'),
    post: db.prepare('SELECT * FROM posts WHERE published = 1 AND slug = ?'),
    relatedPosts: db.prepare('SELECT * FROM posts WHERE published = 1 AND id != ? ORDER BY (category = ?) DESC, published_at DESC LIMIT 3'),
    refExists: db.prepare('SELECT 1 FROM leads WHERE ref = ?'),
    recentSamePhone: db.prepare('SELECT ref FROM leads WHERE phone = ? AND created_at > ? ORDER BY id DESC LIMIT 1'),
    insertLead: db.prepare(`
      INSERT INTO leads (ref, name, phone, email, business, services, budget, timeline, contact_method, message,
                         status, ip_hash, created_at, updated_at)
      VALUES (@ref, @name, @phone, @email, @business, @services, @budget, @timeline, @contact_method, @message,
              'new', @ip_hash, @created_at, @created_at)`),
  };

  r.get('/', (req, res) => {
    res.render('pages/home', {
      page: page('/', '', brand.description),
      featured: q.featured.all(),
      clients: q.clients.all(),
      testimonials: q.testimonials.all(),
      posts: q.latestPosts.all(3),
      stats: statsFrom(res.locals.settings),
      packages: content.packages(),
      faq: content.faq('general'),
      whyFour,
      processSteps,
      techServices: content.services({ branch: 'tech' }),
      studioServices: content.services({ branch: 'studio' }),
    });
  });

  r.get('/tech', (req, res) => {
    res.render('pages/tech', {
      page: page(
        '/tech',
        'Four Tech — مواقع ومتاجر وتطبيقات وأنظمة',
        'Four Tech: تصميم وبرمجة مواقع الشركات والمتاجر الإلكترونية وتطبيقات الموبايل والأنظمة الخاصة، مع استضافة وحماية ودعم في العراق.'
      ),
      services: content.services({ branch: 'tech' }),
      standards: techStandards,
      deliverables: techDeliverables,
      faq: content.faq('tech'),
      work: q.projectsByCat.all('tech').slice(0, 3),
    });
  });

  r.get('/studio', (req, res) => {
    res.render('pages/studio', {
      page: page(
        '/studio',
        'Four Studio — تصوير ومونتاج وترويج',
        'Four Studio: تصوير منتجات وأماكن، فيديوهات ريلز وإعلانات، مونتاج وموشن گرافك، إدارة حسابات السوشيال ميديا وحملات ممولة في بغداد والعراق.'
      ),
      services: content.services({ branch: 'studio' }),
      day: studioDay,
      deliverables: studioDeliverables,
      faq: content.faq('studio'),
      work: q.projectsByCat.all('studio').slice(0, 3),
    });
  });

  r.get('/packages', (req, res) => {
    res.render('pages/packages', {
      page: page(
        '/packages',
        'الباقات',
        'باقات Four المتكاملة: موقع ومحتوى وترويج بفريق واحد. اختر باقة الانطلاق أو النمو أو الاحتراف، أو اطلب باقة على مقاسك.'
      ),
      packages: content.packages(),
      notes: packageNotes,
      offers: content.offers(),
      techServices: content.services({ branch: 'tech' }),
      studioServices: content.services({ branch: 'studio' }),
      faq: content.faq('packages'),
    });
  });

  r.get('/work', (req, res) => {
    const category = v.oneOf(req.query.category, ['tech', 'studio'], '');
    const all = q.projects.all();
    res.render('pages/work', {
      page: page('/work', 'أعمالنا', 'نماذج من مشاريع Four Tech و Four Studio: مواقع، متاجر، تطبيقات، تصوير وفيديو وحملات.'),
      category,
      anyProjects: all.length > 0,
      projects: category ? all.filter((p) => p.category === category) : all,
    });
  });

  r.get('/work/:slug', (req, res, next) => {
    const slug = v.slug(req.params.slug);
    const project = slug ? q.project.get(slug) : null;
    if (!project) return next();
    res.render('pages/project', {
      page: page(`/work/${encodeURIComponent(project.slug)}`, project.title, project.summary, {
        ogImage: project.image ? `/uploads/${project.image}` : '',
        ogType: 'article',
      }),
      project,
      related: q.related.all(project.category, project.id),
    });
  });

  r.get('/about', (req, res) => {
    res.render('pages/about', {
      page: page('/about', 'من نحن', 'Four شركة عراقية يقودها أربعة شركاء، تجمع البرمجة والمحتوى والترويج تحت سقف واحد.'),
      team: q.team.all(),
      values,
      processSteps,
    });
  });

  r.get('/faq', (req, res) => {
    res.render('pages/faq', {
      page: page('/faq', 'الأسئلة الشائعة', 'إجابات عن أكثر الأسئلة شيوعاً حول خدمات Four Tech و Four Studio والأسعار والمدة والدفع.'),
      groups: content.faqGroups(),
    });
  });

  r.get('/privacy', (req, res) => {
    res.render('pages/privacy', { page: page('/privacy', 'سياسة الخصوصية', 'كيف تجمع Four بياناتك وتستخدمها وتحميها.') });
  });

  r.get('/terms', (req, res) => {
    res.render('pages/terms', { page: page('/terms', 'الشروط والأحكام', 'شروط استخدام موقع Four وخدماتها.') });
  });

  // ---------- One page per service ----------
  r.get('/services/:key', (req, res, next) => {
    const service = content.service(String(req.params.key));
    if (!service) return next();
    const isTech = service.branch === 'tech';
    const from = service.from;
    const branchName = isTech ? 'Four Tech' : 'Four Studio';
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Service',
      name: service.title,
      description: service.summary,
      serviceType: service.title,
      provider: { '@type': 'Organization', name: 'Four', url: config.siteUrl + '/' },
      areaServed: { '@type': 'Country', name: 'Iraq' },
      url: `${config.siteUrl}/services/${service.key}`,
    };
    const n = priceNumber(from);
    if (n) jsonLd.offers = { '@type': 'Offer', price: n, priceCurrency: 'USD' };
    res.render('pages/service', {
      page: page(`/services/${service.key}`, `${service.title} في العراق — ${branchName}`, `${service.summary} ${service.idealFor}`.slice(0, 300)),
      extraJsonLd: jsonLd,
      service,
      isTech,
      from,
      related: content.services({ branch: service.branch }).filter((x) => x.key !== service.key),
      steps: isTech ? processSteps : studioDay,
      faq: content.faq(service.branch),
    });
  });

  // ---------- Blog ----------
  r.get('/blog', (req, res, next) => {
    const category = v.oneOf(req.query.category, ['general', 'tech', 'studio'], '');
    if (!q.postsCount.get().n) return next(); // no posts yet: the blog stays hidden
    const total = category ? q.postsByCatCount.get(category).n : q.postsCount.get().n;
    const pages = Math.max(1, Math.ceil(total / POSTS_PER_PAGE));
    const pageNum = Math.min(v.intIn(req.query.page, 1, 10000, 1), pages);
    const offset = (pageNum - 1) * POSTS_PER_PAGE;
    const posts = category ? q.postsByCat.all(category, POSTS_PER_PAGE, offset) : q.postsPage.all(POSTS_PER_PAGE, offset);
    res.render('pages/blog', {
      page: page('/blog', 'المدونة', 'مقالات ونصائح عن المواقع والمتاجر والتطبيقات والتصوير والتسويق للمشاريع العراقية.', {
        noindex: pageNum > 1 || Boolean(category),
      }),
      posts: posts.map((p) => ({ ...p, minutes: readingMinutes(p.body) })),
      category,
      categories: CATEGORY_LABELS,
      pageNum,
      pages,
    });
  });

  r.get('/blog/feed.xml', (req, res) => {
    const x = (t) => String(t).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
    const items = q.latestPosts.all(30).map((p) => {
      const link = `${config.siteUrl}/blog/${encodeURIComponent(p.slug)}`;
      return `    <item>
      <title>${x(p.title)}</title>
      <link>${x(link)}</link>
      <guid isPermaLink="true">${x(link)}</guid>
      <pubDate>${new Date(p.published_at).toUTCString()}</pubDate>
      <description>${x(p.excerpt || plainText(p.body).slice(0, 280))}</description>
    </item>`;
    });
    res.type('application/rss+xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>مدونة Four</title>
    <link>${x(config.siteUrl + '/blog')}</link>
    <description>مقالات Four Tech و Four Studio</description>
    <language>ar</language>
${items.join('\n')}
  </channel>
</rss>
`);
  });

  r.get('/blog/:slug', (req, res, next) => {
    const slug = v.slug(req.params.slug);
    const post = slug ? q.post.get(slug) : null;
    if (!post) return next();
    const url = `${config.siteUrl}/blog/${encodeURIComponent(post.slug)}`;
    const description = (post.excerpt || plainText(post.body)).slice(0, 300);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: post.title,
      description,
      datePublished: post.published_at,
      dateModified: post.updated_at,
      mainEntityOfPage: url,
      inLanguage: 'ar',
      author: { '@type': 'Organization', name: 'Four', url: config.siteUrl + '/' },
      publisher: { '@type': 'Organization', name: 'Four', logo: { '@type': 'ImageObject', url: config.siteUrl + '/img/icon-512.png' } },
    };
    if (post.cover) jsonLd.image = `${config.siteUrl}/uploads/${post.cover}`;
    const shareText = `${post.title} — ${url}`;
    res.render('pages/post', {
      page: page(`/blog/${encodeURIComponent(post.slug)}`, post.title, description, {
        ogType: 'article',
        ogImage: post.cover ? `/uploads/${post.cover}` : '',
      }),
      extraJsonLd: jsonLd,
      post,
      html: renderPost(post.body),
      minutes: readingMinutes(post.body),
      categoryLabel: CATEGORY_LABELS[post.category],
      related: q.relatedPosts.all(post.id, post.category),
      share: {
        whatsapp: `https://wa.me/?text=${encodeURIComponent(shareText)}`,
        facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
        x: `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(post.title)}`,
        telegram: `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(post.title)}`,
      },
    });
  });

  // ---------- Request form ----------
  const formOptions = () => ({ serviceOptions: content.serviceOptions(), budgetOptions, timelineOptions, contactMethods });
  const contactPage = page(
    '/contact',
    'اطلب عرض سعر',
    'احجز استشارتك المجانية مع Four. أخبرنا عن مشروعك ونتواصل معك عبر واتساب أو الهاتف أو البريد.'
  );

  function renderForm(res, status, values, errors) {
    res.status(status).render('pages/contact', {
      page: contactPage,
      token: formTokens.issue(),
      values,
      errors,
      ...formOptions(),
    });
  }

  r.get('/contact', (req, res) => {
    const preset = v.manyOf(req.query.service, content.serviceKeys());
    renderForm(res, 200, { services: preset, contact_method: 'whatsapp' }, {});
  });

  r.post(
    '/contact',
    limiters.form,
    express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 60 }),
    (req, res) => {
      const body = req.body || {};

      // Honeypot: a hidden field real visitors never fill. Pretend success so bots learn nothing.
      if (v.line(body.website)) {
        log.warn('[form] honeypot triggered');
        return res.redirect(303, config.thanksPath);
      }

      const values = {
        name: v.line(body.name),
        phone: v.line(body.phone),
        email: v.line(body.email),
        business: v.line(body.business),
        services: v.manyOf(body.services, content.serviceKeys()),
        budget: v.oneOf(body.budget, budgetOptions.map(([k]) => k), ''),
        timeline: v.oneOf(body.timeline, timelineOptions.map(([k]) => k), ''),
        contact_method: v.oneOf(body.contact_method, contactMethods.map(([k]) => k), 'whatsapp'),
        message: v.block(body.message),
        consent: body.consent === 'on',
      };
      const errors = {};

      const tokenState = formTokens.check(body.token);
      if (tokenState === 'too_fast') errors._form = 'تأكد من بياناتك واضغط «أرسل الطلب» مرة ثانية.';
      else if (tokenState !== 'ok') errors._form = 'انتهت صلاحية الصفحة. راجع بياناتك واضغط «أرسل الطلب» مرة ثانية.';

      if (values.name.length < 2) errors.name = 'اكتب اسمك.';
      else if (values.name.length > 80) errors.name = 'الاسم طويل جداً.';

      const phone = v.phone(values.phone);
      if (!values.phone) errors.phone = 'اكتب رقم هاتفك.';
      else if (!phone) errors.phone = 'رقم الهاتف غير صحيح. مثال: 07701234567';

      const email = v.email(values.email);
      if (email === null) errors.email = 'البريد الإلكتروني غير صحيح.';
      else if (values.contact_method === 'email' && !email) errors.email = 'اكتب بريدك الإلكتروني حتى نراسلك عليه.';

      if (values.business.length > 100) errors.business = 'اسم النشاط طويل جداً.';
      if (values.services.length === 0) errors.services = 'اختر خدمة واحدة على الأقل.';
      if (values.message.length > 2000) errors.message = 'الرسالة طويلة (الحد 2000 حرف).';
      if (!values.consent) errors.consent = 'لازم توافق على سياسة الخصوصية حتى نستلم طلبك.';

      if (Object.keys(errors).length) return renderForm(res, 422, values, errors);

      // Same phone within 10 minutes: treat as a duplicate (double click, refresh, etc.).
      const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const dup = q.recentSamePhone.get(phone, tenMinAgo);
      if (dup) return res.redirect(303, `${config.thanksPath}?ref=${dup.ref}`);

      let ref = newRef();
      while (q.refExists.get(ref)) ref = newRef();

      const lead = {
        ref,
        name: values.name,
        phone,
        email: email || '',
        business: values.business,
        services: values.services.join(','),
        budget: values.budget,
        timeline: values.timeline,
        contact_method: values.contact_method,
        message: values.message,
        ip_hash: hashIp(config, req.ip),
        created_at: now(),
      };
      q.insertLead.run(lead);

      // Sent once the request is safely stored (on Netlify, right after the database is saved).
      const labels = {
        services: values.services.map(content.serviceLabel).join('، '),
        budget: values.budget ? labelOf(budgetOptions, values.budget) : '',
        timeline: values.timeline ? labelOf(timelineOptions, values.timeline) : '',
        contactMethod: labelOf(contactMethods, values.contact_method),
      };
      const leadUrl = `${config.siteUrl}${config.adminPath}/leads`;
      ctx.afterCommit(() => notifier.newLead(lead, labels, leadUrl));

      res.redirect(303, `${config.thanksPath}?ref=${ref}`);
    }
  );

  r.get(config.thanksPath, (req, res) => {
    const ref = typeof req.query.ref === 'string' && REF_PATTERN.test(req.query.ref) ? req.query.ref : '';
    res.render('pages/thanks', {
      page: page(config.thanksPath, 'وصلنا طلبك', '', { noindex: true }),
      ref,
      pageEvent: ref ? 'lead' : '',
    });
  });

  return r;
}
