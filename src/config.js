// Central configuration. Values come from environment variables (or a .env file).
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Load .env if present (Node 20.12+). Real environment variables always win.
try {
  process.loadEnvFile(path.join(defaultRoot, '.env'));
} catch {
  /* no .env file: fine */
}

function bool(v, fallback = false) {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

function int(v, fallback) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function trustProxy(v, isProd) {
  if (v === undefined || v === '') return isProd ? 1 : false;
  if (/^\d+$/.test(v)) return Number(v);
  if (['true', 'false'].includes(v)) return v === 'true';
  return v; // e.g. "loopback" or a list of addresses
}

function adminPath(v) {
  let p = (v || '/admin').trim();
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/+$/, '');
  if (!/^\/[A-Za-z0-9_-]{3,64}$/.test(p)) {
    throw new Error('ADMIN_PATH must look like /admin or /my-secret-panel (letters, digits, - and _ only).');
  }
  return p;
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  // FOUR_ROOT is set on Netlify, where the code is bundled into one file and the templates sit elsewhere.
  const root = env.FOUR_ROOT || defaultRoot;
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';
  const port = int(env.PORT, 3000);

  let sessionSecret = env.SESSION_SECRET || '';
  if (sessionSecret.length < 32) {
    if (isProd) {
      throw new Error(
        'SESSION_SECRET is missing or too short. Generate one with:\n' +
          '  node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
      );
    }
    sessionSecret = crypto.randomBytes(48).toString('hex');
    if (!isTest) console.warn('[config] SESSION_SECRET not set: using a temporary random secret (development only).');
  }

  const dataDir = path.resolve(root, env.DATA_DIR || 'data');

  return Object.freeze({
    root,
    nodeEnv,
    isProd,
    isTest,
    port,
    host: env.HOST || '0.0.0.0',
    siteUrl: (env.SITE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
    // 'netlify' renders pages for the static Netlify build (Netlify Forms instead of the server form handler).
    staticMode: env.STATIC_MODE === 'netlify' ? 'netlify' : '',
    thanksPath: env.STATIC_MODE === 'netlify' ? '/thanks' : '/contact/thanks',
    sessionSecret,
    // A separate key for signing public form tokens and hashing IPs, derived from the main secret.
    formSecret: crypto.createHmac('sha256', sessionSecret).update('four:form-token').digest(),
    ipSecret: crypto.createHmac('sha256', sessionSecret).update('four:ip-hash').digest(),
    adminPath: adminPath(env.ADMIN_PATH),
    trustProxy: trustProxy(env.TRUST_PROXY, isProd),
    cookieSecure: bool(env.COOKIE_SECURE, isProd),
    dataDir,
    uploadsDir: path.join(dataDir, 'uploads'),
    dbFile: path.join(dataDir, 'four.db'),
    viewsDir: path.join(root, 'src', 'views'),
    publicDir: path.join(root, 'public'),
    limits: {
      // Requests per IP per window. Can be tuned with env vars.
      globalPer5Min: int(env.RATE_GLOBAL_PER_5MIN, 600),
      formPer15Min: int(env.RATE_FORM_PER_15MIN, 5),
      loginPer15Min: int(env.RATE_LOGIN_PER_15MIN, 10),
      formMinSeconds: int(env.FORM_MIN_SECONDS, 3),
      formMaxHours: int(env.FORM_MAX_HOURS, 6),
      uploadMaxMb: int(env.UPLOAD_MAX_MB, 8),
      maxFailedLogins: int(env.MAX_FAILED_LOGINS, 5),
      lockMinutes: int(env.LOCK_MINUTES, 15),
      sessionIdleMinutes: int(env.SESSION_IDLE_MINUTES, 120),
      sessionMaxHours: int(env.SESSION_MAX_HOURS, 12),
    },
    telegram: {
      token: env.TELEGRAM_BOT_TOKEN || '',
      chatId: env.TELEGRAM_CHAT_ID || '',
    },
    smtp: {
      host: env.SMTP_HOST || '',
      port: int(env.SMTP_PORT, 587),
      secure: bool(env.SMTP_SECURE, int(env.SMTP_PORT, 587) === 465),
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.SMTP_FROM || '',
      to: env.NOTIFY_EMAIL_TO || '',
    },
    securityContact: env.SECURITY_CONTACT || '',
    // Lets the first admin account be created from the browser (/admin/setup) with a one-time code.
    // Only the scrypt hash of the code is stored. Used on Netlify, where there is no terminal.
    setupCodeHash: env.ADMIN_SETUP_CODE_HASH || '',
    logRequests: bool(env.LOG_REQUESTS, !isTest),
  });
}
