// Services, packages, offers and FAQ — stored in the database and edited from the admin panel.
// The public pages read them through this module, in the same shape the templates always used.
import { otherService, faqGroupList } from '../content/site.js';

/** Textarea with one item per line → list. */
export const lines = (text) =>
  String(text || '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

const PLACEHOLDER = /(\{(?:price|offer)\})/;

export function createContent(db) {
  const q = {
    services: db.prepare('SELECT * FROM services ORDER BY sort ASC, id ASC'),
    packages: db.prepare('SELECT * FROM packages ORDER BY sort ASC, id ASC'),
    offers: db.prepare('SELECT * FROM offers ORDER BY sort ASC, id ASC'),
    faqs: db.prepare('SELECT * FROM faqs ORDER BY sort ASC, id ASC'),
  };
  let cache = null;

  const toService = (r) => ({
    id: r.id,
    key: r.key,
    branch: r.branch,
    label: r.label || r.title,
    title: r.title,
    icon: r.icon,
    summary: r.summary,
    includes: lines(r.includes),
    idealFor: r.ideal_for,
    note: r.note,
    from: r.price_from,
    published: Boolean(r.published),
    sort: r.sort,
    updated_at: r.updated_at,
  });

  const toPackage = (r) => ({
    id: r.id,
    key: r.key,
    name: r.name,
    audience: r.audience,
    period: r.period,
    accent: r.accent,
    price: r.price,
    offer: r.offer_price,
    includes: lines(r.includes),
    recommended: Boolean(r.recommended),
    published: Boolean(r.published),
    sort: r.sort,
  });

  function load() {
    const services = q.services.all().map(toService);
    const packages = q.packages.all().map(toPackage);
    const byKey = new Map(packages.map((p) => [p.key, p]));
    const offers = q.offers.all().map((r) => {
      const pkg = r.package ? byKey.get(r.package) : null;
      // An offer that shows prices needs its package (and, for {offer}, the package's offer price).
      let visible = Boolean(r.published);
      if (PLACEHOLDER.test(r.text) && !(pkg && pkg.published && pkg.price)) visible = false;
      if (r.text.includes('{offer}') && !(pkg && pkg.offer)) visible = false;
      const parts = r.text
        .split(PLACEHOLDER)
        .filter(Boolean)
        .map((part) =>
          part === '{price}' ? { price: pkg?.price || '' } : part === '{offer}' ? { price: pkg?.offer || '' } : { text: part }
        );
      return {
        id: r.id,
        title: r.title,
        text: r.text,
        icon: r.icon,
        cta: r.cta,
        service: r.service,
        package: r.package,
        published: Boolean(r.published),
        visible,
        sort: r.sort,
        parts,
      };
    });
    const faqs = q.faqs.all().map((r) => ({
      id: r.id,
      group: r.grp,
      q: r.question,
      a: r.answer,
      published: Boolean(r.published),
      sort: r.sort,
    }));
    return { services, packages, offers, faqs };
  }

  const data = () => (cache ??= load());

  const services = ({ branch = '', all = false } = {}) =>
    data().services.filter((s) => (all || s.published) && (!branch || s.branch === branch));
  const service = (key, { all = false } = {}) => data().services.find((s) => s.key === key && (all || s.published)) || null;
  const packages = ({ all = false } = {}) => data().packages.filter((p) => all || p.published);
  const pkg = (key, { all = false } = {}) => data().packages.find((p) => p.key === key && (all || p.published)) || null;
  const offers = ({ all = false } = {}) => data().offers.filter((o) => (all ? true : o.visible));
  const faq = (group) => data().faqs.filter((f) => f.published && f.group === group);

  return {
    /** Call after any change to these tables. */
    invalidate() {
      cache = null;
    },
    services,
    service,
    packages,
    package: pkg,
    offers,
    faq,
    allFaqs: () => data().faqs,
    faqGroups: () =>
      faqGroupList.map(([key, title]) => ({ key, title, items: faq(key) })).filter((g) => g.items.length),

    /** Choices in the request form (published items only). */
    serviceOptions: () => ({
      tech: services({ branch: 'tech' }).map((s) => [s.key, s.label]),
      studio: services({ branch: 'studio' }).map((s) => [s.key, s.label]),
      packages: [...packages().map((p) => [p.key, p.name]), otherService],
    }),

    /** Every key a request may contain (hidden items included, so an open form never fails). */
    serviceKeys: () => [...data().services.map((s) => s.key), ...data().packages.map((p) => p.key), otherService[0]],

    /** Readable name for a key stored on a request. Deleted items fall back to the key itself. */
    serviceLabel: (key) => {
      if (key === otherService[0]) return otherService[1];
      const s = data().services.find((x) => x.key === key);
      if (s) return s.label;
      const p = data().packages.find((x) => x.key === key);
      return p ? p.name : key;
    },

    /** A few services for the footer: the first three of each branch. */
    footerServices: () => [...services({ branch: 'tech' }).slice(0, 3), ...services({ branch: 'studio' }).slice(0, 3)],
  };
}
