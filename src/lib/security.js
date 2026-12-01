// Security middleware: HTTP headers, rate limits, CSRF protection and origin checks.
import crypto from 'node:crypto';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

// Extra sources needed only when Google Analytics or the Meta Pixel are switched on (Admin → Settings).
const GA = {
  script: ['https://www.googletagmanager.com'],
  connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://*.googletagmanager.com'],
  img: ['https://*.google-analytics.com', 'https://*.googletagmanager.com'],
};
const META = {
  script: ['https://connect.facebook.net'],
  connect: ['https://www.facebook.com', 'https://connect.facebook.net'],
  img: ['https://www.facebook.com'],
};

export function securityHeaders(config, getSettings = () => ({})) {
  const extra = (kind) => () => {
    const s = getSettings();
    return [...(s.ga_id ? GA[kind] : []), ...(s.meta_pixel_id ? META[kind] : [])].join(' ');
  };
  const csp = {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      connectSrc: ["'self'", extra('connect')],
      fontSrc: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      frameSrc: ["'none'"],
      imgSrc: ["'self'", 'data:', 'blob:', extra('img')],
      manifestSrc: ["'self'"],
      mediaSrc: ["'self'"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'", extra('script')],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'"],
      workerSrc: ["'self'"],
    },
  };
  if (config.isProd) csp.directives.upgradeInsecureRequests = [];

  const helmetMw = helmet({
    contentSecurityPolicy: csp,
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    xFrameOptions: { action: 'deny' },
  });

  return [
    helmetMw,
    (req, res, next) => {
      res.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()'
      );
      next();
    },
  ];
}

function limitHandler(message) {
  return (req, res) => {
    res.status(429).render('pages/error', {
      page: { title: 'طلبات كثيرة', description: '', path: req.path, noindex: true },
      code: 429,
      heading: 'طلبات كثيرة خلال وقت قصير',
      message,
    });
  };
}

export function makeLimiters(config) {
  const base = { standardHeaders: 'draft-8', legacyHeaders: false };
  return {
    global: rateLimit({
      ...base,
      windowMs: 5 * 60 * 1000,
      limit: config.limits.globalPer5Min,
      handler: limitHandler('وصلتنا طلبات كثيرة من جهازك. انتظر دقائق قليلة وحاول مرة ثانية.'),
    }),
    form: rateLimit({
      ...base,
      windowMs: 15 * 60 * 1000,
      limit: config.limits.formPer15Min,
      handler: limitHandler('أرسلت طلبات كثيرة. انتظر ربع ساعة وحاول مرة ثانية.'),
    }),
    login: rateLimit({
      ...base,
      windowMs: 15 * 60 * 1000,
      limit: config.limits.loginPer15Min,
      handler: limitHandler('محاولات دخول كثيرة. انتظر ربع ساعة وحاول مرة ثانية.'),
    }),
  };
}

/** Admin pages must never be indexed or cached. */
export function privatePages(req, res, next) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Cache-Control', 'no-store');
  next();
}

/** Rejects state-changing requests that come from another site. */
export function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const source = req.get('origin') || req.get('referer');
  if (!source) return next(); // the CSRF token is still required below
  try {
    if (new URL(source).host === req.get('host')) return next();
  } catch {
    /* fall through */
  }
  return forbidden(res);
}

function forbidden(res) {
  res.status(403).render('pages/error', {
    page: { title: 'غير مسموح', description: '', path: '', noindex: true },
    code: 403,
    heading: 'انتهت صلاحية الصفحة',
    message: 'حدّث الصفحة وحاول مرة ثانية.',
  });
}

/** Session-bound CSRF token: put it on every admin form, check it on every POST. */
export function csrfToken(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(32).toString('base64url');
  res.locals.csrfToken = req.session.csrf;
  next();
}

export function verifyCsrf(req, res, next) {
  const sent = typeof req.body?._csrf === 'string' ? Buffer.from(req.body._csrf) : Buffer.alloc(0);
  const expected = Buffer.from(req.session?.csrf || '');
  if (expected.length > 0 && sent.length === expected.length && crypto.timingSafeEqual(sent, expected)) {
    return next();
  }
  return forbidden(res);
}

/** Pseudonymous IP fingerprint (HMAC) so abuse can be spotted without storing raw IPs. */
export function hashIp(config, ip) {
  return crypto.createHmac('sha256', config.ipSecret).update(String(ip || '')).digest('hex').slice(0, 24);
}
