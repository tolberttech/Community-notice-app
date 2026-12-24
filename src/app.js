import crypto from 'node:crypto';
import zlib from 'node:zlib';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import multipart from '@fastify/multipart';
import { openDb } from './db.js';
import { createLimiter, isStaff, randomToken, readSession, sha256 } from './auth.js';
import { createNotifier } from './notify.js';
import { assetFile, serviceWorker } from './assets.js';
import { message } from './views/layout.js';
import { DAY } from './constants.js';
import postRoutes from './routes/posts.js';
import accountRoutes from './routes/account.js';
import modRoutes from './routes/mod.js';
import infoRoutes from './routes/info.js';

export const MAX_UPLOAD = 8 * 1024 * 1024;

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'geolocation=(), microphone=(), camera=()',
};

export class Problem extends Error {
  constructor(status, title, text) {
    super(text);
    this.statusCode = status;
    this.title = title;
  }
}
export const notFound = () => new Problem(404, 'Not found', 'This notice or page is not here. It may have been taken down.');
export const slowDown = () => new Problem(429, 'Please wait a little', 'You are doing that too often. Try again in a few minutes.');

export async function buildApp(config, { logger = false, sendPush } = {}) {
  const app = Fastify({ logger, trustProxy: config.trustProxy, bodyLimit: 64 * 1024, requestTimeout: 120_000 });
  const db = openDb(config.dataDir);
  const limiter = createLimiter();
  const notifier = createNotifier({ db, config, log: app.log, sendPush });
  const csrfSecret = db.setting('csrf_secret', () => randomToken(32));

  app.decorate('db', db);
  app.decorate('config', config);
  app.decorate('limiter', limiter);
  app.decorate('notifier', notifier);
  app.decorateRequest('ctx', null);

  await app.register(cookie);
  await app.register(formbody);
  await app.register(multipart, {
    attachFieldsToBody: 'keyValues',
    limits: { fileSize: MAX_UPLOAD, files: 1, fields: 25, fieldSize: 20_000 },
  });

  const wantsJson = (req) => req.headers['x-requested-with'] === 'fetch';

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(SECURITY_HEADERS);
    if (config.secureCookies) reply.header('strict-transport-security', 'max-age=31536000');
    const token = req.cookies.sid;
    const user = readSession(db, token);
    const base = config.publicUrl || `${req.protocol}://${req.host}`;
    req.ctx = {
      user, config, base,
      path: req.url.split('?')[0],
      csrf: user ? crypto.createHmac('sha256', csrfSecret).update(token).digest('base64url') : '',
      saver: req.cookies.saver ? req.cookies.saver === '1' : req.headers['save-data'] === 'on',
      flash: req.cookies.flash,
      json: wantsJson(req),
      uid: () => randomToken(12),
    };

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const from = req.headers.origin || req.headers.referer;
      let same = !from;
      try { same ||= [new URL(base).host, req.host].includes(new URL(from).host); } catch { /* stays false */ }
      if (!same) throw new Problem(403, 'Not allowed', 'That request came from another website.');
      if (!user && /multipart/i.test(req.headers['content-type'] || '')) throw new Problem(401, 'Please sign in', 'Sign in and try again.');
    }

    // Route access is decided here, before any upload is read.
    const { access } = req.routeOptions.config;
    if (access && !user) {
      if (req.ctx.json) return reply.code(401).send({ login: true, errors: { form: 'Please sign in again.' } });
      const back = req.method === 'GET' ? req.url : safeNext(refererPath(req));
      return reply.redirect(`/login?next=${encodeURIComponent(back)}`, 303);
    }
    if ((access === 'staff' && !isStaff(user)) || (access === 'admin' && user.role !== 'admin')) throw notFound();
  });

  app.addHook('preHandler', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    req.body ||= {};
    if (!req.ctx.user) return;
    const given = Buffer.from(String(req.body._csrf || ''));
    const want = Buffer.from(req.ctx.csrf);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
      throw new Problem(403, 'Page is too old', 'Go back, refresh the page and try again.');
    }
  });

  // reply.page(view): counts for the menu are read last, so they are fresh.
  app.decorateReply('page', function (view, status = 200) {
    const { ctx } = this.request;
    const { user } = ctx;
    ctx.unread = user ? db.get('SELECT count(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id).n : 0;
    if (isStaff(user)) {
      ctx.queue = db.get(`SELECT (SELECT count(*) FROM posts WHERE status = 'pending')
        + (SELECT count(DISTINCT post_id) + count(DISTINCT comment_id) FROM reports WHERE open = 1) n`).n;
    }
    if (ctx.flash) {
      this.clearCookie('flash', { path: '/' });
      this.header('x-no-save', '1');
    }
    return sendHtml(this.request, this.code(status), view(ctx).toString());
  });

  // reply.done(url, flash): after a successful form, for browsers and for fetch.
  app.decorateReply('done', function (url, flash) {
    if (flash) this.setCookie('flash', flash, { path: '/', maxAge: 60, sameSite: 'lax', httpOnly: true, secure: config.secureCookies });
    return this.request.ctx.json ? this.send({ ok: true, url }) : this.redirect(url, 303);
  });

  app.decorateReply('invalid', function (errors, view) {
    return this.request.ctx.json ? this.code(422).send({ errors }) : this.page(view, 422);
  });

  app.setErrorHandler((err, req, reply) => {
    let status = err.statusCode || 500;
    let { title } = err;
    let text = err.message;
    if (status === 413) {
      title = 'Photo is too big';
      text = 'Choose a photo smaller than 8 MB.';
    } else if (!(err instanceof Problem)) {
      if (status >= 500) { status = 500; req.log.error(err); }
      title = status === 500 ? 'Something went wrong' : 'We could not read that';
      text = status === 500 ? 'It is our fault, not yours. Try again in a little while.' : 'Go back and try again.';
    }
    if (!req.ctx || req.ctx.json) return reply.code(status).send({ errors: { form: text } });
    return reply.page((ctx) => message(ctx, title, text), status);
  });
  app.setNotFoundHandler((req, reply) => reply.page((ctx) => message(ctx, 'Not found', 'There is no page at this address.'), 404));

  app.get('/assets/:file', (req, reply) => {
    const file = assetFile(req.ctx.path);
    if (!file) throw notFound();
    reply.type(file.type).header('cache-control', file.immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=604800');
    const enc = file.br && pickEncoding(req);
    reply.header('vary', 'accept-encoding');
    if (enc) return reply.header('content-encoding', enc).send(file[enc]);
    return reply.send(file.body);
  });
  app.get('/sw.js', (req, reply) => reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-cache').send(serviceWorker));
  app.get('/healthz', () => ({ ok: Boolean(db.get('SELECT 1 AS n')) }));

  await app.register(infoRoutes);
  await app.register(accountRoutes);
  await app.register(postRoutes);
  await app.register(modRoutes);

  const tidy = () => {
    const now = Date.now();
    db.run('DELETE FROM sessions WHERE expires_at < ?', now);
    db.run('DELETE FROM notifications WHERE created_at < ?', now - 60 * DAY);
  };
  tidy();
  const timer = setInterval(tidy, 6 * 3_600_000);
  timer.unref();
  app.addHook('onClose', async () => {
    clearInterval(timer);
    limiter.stop();
    db.close();
  });
  return app;
}

function pickEncoding(req) {
  const accept = String(req.headers['accept-encoding'] || '');
  return /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
}

function sendHtml(req, reply, body) {
  const etag = `W/"${sha256(body).slice(0, 20)}"`;
  reply.type('text/html; charset=utf-8').header('cache-control', 'private, no-cache').header('vary', 'cookie, accept-encoding, save-data').header('etag', etag);
  // An unchanged page costs a slow phone a few hundred bytes, not a full download.
  if (reply.statusCode === 200 && req.headers['if-none-match'] === etag) return reply.code(304).send();
  const enc = pickEncoding(req);
  if (enc === 'br') return reply.header('content-encoding', 'br').send(zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }));
  if (enc === 'gzip') return reply.header('content-encoding', 'gzip').send(zlib.gzipSync(body));
  return reply.send(body);
}

function refererPath(req) {
  try {
    const u = new URL(req.headers.referer);
    return u.pathname + u.search;
  } catch {
    return '/';
  }
}

// Only ever redirect to a path on this site.
export function safeNext(next) {
  return typeof next === 'string' && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : '/';
}

// Form values may arrive missing, repeated or as an uploaded file.
export const str = (v, max = 200) => (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max);
export const line = (v, max) => str(v, max * 2).replace(/\s+/g, ' ').slice(0, max);
export const id = (v) => (/^\d{1,15}$/.test(v) ? Number(v) : 0);
