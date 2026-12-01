// Builds the Express application. Used by server.js and by the tests.
import express from 'express';
import compression from 'compression';
import ejs from 'ejs';
import { openDb } from './db.js';
import { brand, nav } from './content/site.js';
import { securityHeaders, makeLimiters } from './lib/security.js';
import { createFormTokens } from './lib/form-token.js';
import { createSettings } from './lib/settings.js';
import { createContent } from './lib/content.js';
import { createNotifier } from './lib/notify.js';
import { diskFiles, SAFE_NAME } from './lib/files.js';
import * as helpers from './lib/view-helpers.js';
import { publicRouter } from './routes/public.js';
import { adminRouter } from './routes/admin.js';
import { seoRouter } from './routes/seo.js';

const QUIET = /^\/(css|js|fonts|img|uploads)\/|^\/(favicon\.(ico|svg)|site\.webmanifest|healthz)$/;

/**
 * @param options.files       where uploaded images live (default: config.uploadsDir on disk)
 * @param options.dbBuffer    open an in-memory copy of a saved database instead of the file (Netlify)
 * @param options.afterCommit runs work once the request's database changes are safely stored.
 *                            Default: right away, in the background.
 * @param options.keep        object that keeps the rate limits and used form tokens when the app is
 *                            rebuilt in the same process (Netlify rebuilds it when the data changes).
 */
export function createApp(config, { log = console, files, dbBuffer, afterCommit, keep = {} } = {}) {
  const db = openDb(config, dbBuffer !== undefined ? { buffer: dbBuffer } : {});
  const closers = [];
  keep.formTokens ??= createFormTokens({
    secret: config.formSecret,
    minSeconds: config.limits.formMinSeconds,
    maxHours: config.limits.formMaxHours,
  });
  keep.limiters ??= makeLimiters(config);
  const ctx = {
    config,
    db,
    log,
    files: files || diskFiles(config.uploadsDir),
    afterCommit:
      afterCommit ||
      ((fn) => {
        Promise.resolve()
          .then(fn)
          .catch((err) => log.error('[after-commit]', err));
      }),
    settings: createSettings(db),
    content: createContent(db),
    formTokens: keep.formTokens,
    limiters: keep.limiters,
    notifier: createNotifier(config, log, () => ctx.settings.get()),
    onClose: (fn) => closers.push(fn),
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('views', config.viewsDir);
  app.set('view engine', 'ejs');
  app.engine('ejs', ejs.__express);
  if (config.isProd) app.set('view cache', true);

  Object.assign(app.locals, {
    brand,
    nav,
    siteUrl: config.siteUrl,
    staticMode: config.staticMode,
    thanksPath: config.thanksPath,
    adminPath: config.adminPath,
    asset: helpers.assetVersioner(config.publicDir),
    h: helpers,
    year: new Date().getFullYear(),
  });

  // Request log (one line per page request; static files are skipped).
  if (config.logRequests) {
    app.use((req, res, next) => {
      if (QUIET.test(req.path)) return next();
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        log.info(`${req.method} ${req.path} ${res.statusCode} ${ms.toFixed(0)}ms`);
      });
      next();
    });
  }

  app.use(securityHeaders(config, () => ctx.settings.get()));
  app.use(compression());

  // Values every page needs (set early so even error pages can render).
  const hasPosts = db.prepare('SELECT 1 FROM posts WHERE published = 1 LIMIT 1');
  app.use((req, res, next) => {
    res.locals.settings = ctx.settings.get();
    res.locals.footerServices = ctx.content.footerServices();
    res.locals.currentPath = req.path;
    res.locals.hasPosts = Boolean(hasPosts.get());
    next();
  });

  // Static files. CSS/JS are referenced with ?v=<hash>, so they can be cached for a year.
  const year = 365 * 24 * 3600;
  app.use(
    express.static(config.publicDir, {
      index: false,
      dotfiles: 'ignore',
      setHeaders(res, filePath) {
        if (/[\\/](css|js|fonts)[\\/]/.test(filePath)) res.setHeader('Cache-Control', `public, max-age=${year}, immutable`);
        else if (/[\\/]img[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
        else res.setHeader('Cache-Control', 'public, max-age=86400');
      },
    })
  );
  // Uploaded images have random, never-reused names, so they can be cached for a year.
  if (ctx.files.kind === 'disk') {
    app.use(
      '/uploads',
      express.static(config.uploadsDir, {
        index: false,
        dotfiles: 'deny',
        setHeaders(res) {
          res.setHeader('Cache-Control', `public, max-age=${year}, immutable`);
        },
      })
    );
  } else {
    app.get('/uploads/:name', async (req, res, next) => {
      try {
        const name = req.params.name;
        const body = SAFE_NAME.test(name) ? await ctx.files.get(name) : null;
        if (!body) return next();
        res.setHeader('Content-Type', 'image/webp');
        res.setHeader('Cache-Control', `public, max-age=${year}, immutable`);
        res.end(body);
      } catch (err) {
        next(err);
      }
    });
  }

  app.get('/healthz', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.use(ctx.limiters.global);

  app.use(seoRouter(ctx));
  app.use(config.adminPath, adminRouter(ctx));
  app.use(publicRouter(ctx));

  // 404
  app.use((req, res) => {
    res.status(404).render('pages/error', {
      page: { title: 'الصفحة غير موجودة', description: '', path: req.path, noindex: true },
      code: 404,
      heading: 'هذي الصفحة مو موجودة',
      message: 'يمكن الرابط تغيّر أو انكتب غلط. ارجع للرئيسية أو تصفّح خدماتنا.',
    });
  });

  // Errors
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) log.error('[error]', err);
    if (res.headersSent) return;
    const tooLarge = err.type === 'entity.too.large' || status === 413;
    res.status(tooLarge ? 413 : status >= 400 && status < 600 ? status : 500).render('pages/error', {
      page: { title: 'حدث خطأ', description: '', path: req.path, noindex: true },
      code: tooLarge ? 413 : status,
      heading: tooLarge ? 'البيانات المرسلة كبيرة جداً' : status < 500 ? 'الطلب غير صالح' : 'صار خطأ غير متوقع',
      message:
        status < 500 || tooLarge
          ? 'راجع البيانات وحاول مرة ثانية.'
          : 'نعتذر، صار خطأ عندنا. حاول بعد شوي، وإذا استمر راسلنا.',
    });
  });

  return {
    app,
    db,
    ctx,
    close() {
      for (const fn of closers) fn();
      db.close();
    },
  };
}
