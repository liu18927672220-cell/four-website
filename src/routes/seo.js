// robots.txt, sitemap.xml and security.txt
import express from 'express';

const STATIC_PAGES = [
  ['/', '1.0', 'weekly'],
  ['/tech', '0.9', 'monthly'],
  ['/studio', '0.9', 'monthly'],
  ['/packages', '0.8', 'monthly'],
  ['/work', '0.8', 'weekly'],
  ['/about', '0.6', 'yearly'],
  ['/faq', '0.6', 'monthly'],
  ['/contact', '0.8', 'yearly'],
  ['/privacy', '0.2', 'yearly'],
  ['/terms', '0.2', 'yearly'],
];

const xmlEscape = (s) =>
  String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

export function seoRouter({ config, db, settings, content }) {
  const r = express.Router();
  const projects = db.prepare('SELECT slug, updated_at FROM projects WHERE published = 1 ORDER BY sort, created_at DESC');
  const posts = db.prepare('SELECT slug, updated_at FROM posts WHERE published = 1 ORDER BY published_at DESC');

  r.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(
      ['User-agent: *', 'Allow: /', `Disallow: ${config.thanksPath}`, '', `Sitemap: ${config.siteUrl}/sitemap.xml`, ''].join('\n')
    );
  });

  r.get('/sitemap.xml', (req, res) => {
    const urls = STATIC_PAGES.map(
      ([p, priority, freq]) =>
        `  <url><loc>${xmlEscape(config.siteUrl + p)}</loc><changefreq>${freq}</changefreq><priority>${priority}</priority></url>`
    );
    for (const svc of content.services()) {
      urls.push(`  <url><loc>${xmlEscape(`${config.siteUrl}/services/${encodeURIComponent(svc.key)}`)}</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>`);
    }
    const postRows = posts.all();
    if (postRows.length) urls.push(`  <url><loc>${xmlEscape(`${config.siteUrl}/blog`)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`);
    for (const p of postRows) {
      urls.push(
        `  <url><loc>${xmlEscape(`${config.siteUrl}/blog/${encodeURIComponent(p.slug)}`)}</loc><lastmod>${xmlEscape(p.updated_at.slice(0, 10))}</lastmod><priority>0.6</priority></url>`
      );
    }
    for (const p of projects.all()) {
      urls.push(
        `  <url><loc>${xmlEscape(`${config.siteUrl}/work/${encodeURIComponent(p.slug)}`)}</loc><lastmod>${xmlEscape(p.updated_at.slice(0, 10))}</lastmod><priority>0.6</priority></url>`
      );
    }
    res
      .type('application/xml')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
  });

  r.get('/.well-known/security.txt', (req, res, next) => {
    const contact = config.securityContact || settings.get().email;
    if (!contact) return next();
    const expires = new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString();
    res.type('text/plain').send(
      [
        `Contact: ${contact.includes(':') ? contact : `mailto:${contact}`}`,
        `Expires: ${expires}`,
        'Preferred-Languages: ar, en',
        `Canonical: ${config.siteUrl}/.well-known/security.txt`,
        '',
      ].join('\n')
    );
  });

  return r;
}
