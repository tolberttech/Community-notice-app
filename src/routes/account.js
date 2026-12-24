import { CATEGORY, COUNTIES } from '../constants.js';
import { SESSION_MS, checkPassword, createSession, hashPassword, normalizePhone, sha256 } from '../auth.js';
import { deletePhoto } from '../images.js';
import { validEndpoint } from '../notify.js';
import { line, safeNext, slowDown, str } from '../app.js';
import { recount } from './posts.js';
import * as view from '../views/account.js';

const password = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
const checkNew = (p) => (p.length < 8 ? 'Use at least 8 letters or numbers.' : /^(.)\1+$|^12345678|^password/i.test(p) ? 'This password is too easy to guess.' : null);

export default async function accountRoutes(app) {
  const { db, config, limiter, notifier } = app;
  const cookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: config.secureCookies };
  const signIn = (reply, userId) => reply.setCookie('sid', createSession(db, userId), { ...cookie, maxAge: SESSION_MS / 1000 });

  const readProfile = (body) => {
    const errors = {};
    const v = { name: line(body.name, 50), county: COUNTIES.includes(body.county) ? body.county : '', community: line(body.community, 60) };
    if (v.name.length < 2) errors.name = 'Write your name.';
    if (!v.county) errors.county = 'Choose your county.';
    return { v, errors };
  };

  app.get('/join', (req, reply) => (req.ctx.user ? reply.redirect('/') : reply.page((ctx) => view.joinPage(ctx, { values: { next: req.query.next && safeNext(req.query.next) } }))));

  app.post('/join', async (req, reply) => {
    const { v, errors } = readProfile(req.body);
    v.phone = line(req.body.phone, 30);
    v.next = safeNext(req.body.next);
    const phone = normalizePhone(v.phone);
    const pass = password(req.body.password);
    if (!phone) errors.phone = 'Check this phone number.';
    else if (db.get('SELECT 1 FROM users WHERE phone = ?', phone)) errors.phone = 'This number already has an account. Sign in instead.';
    if (checkNew(pass)) errors.password = checkNew(pass);
    const bad = () => reply.page((ctx) => view.joinPage(ctx, { values: v, errors }), 422);
    if (Object.keys(errors).length) return bad();
    if (!limiter.take(`join:${req.ip}`, 40, 60)) throw slowDown();
    const hash = await hashPassword(pass);
    const { changes, lastInsertRowid } = db.run(
      'INSERT OR IGNORE INTO users (phone, name, password_hash, county, community, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      phone, v.name, hash, v.county, v.community, Date.now(),
    );
    if (!changes) {
      errors.phone = 'This number already has an account. Sign in instead.';
      return bad();
    }
    signIn(reply, Number(lastInsertRowid));
    return reply.done(v.next, 'welcome');
  });

  app.get('/login', (req, reply) => {
    const next = safeNext(req.query.next);
    return req.ctx.user ? reply.redirect(next) : reply.page((ctx) => view.loginPage(ctx, { values: { next: req.query.next && next } }));
  });

  app.post('/login', async (req, reply) => {
    const v = { phone: line(req.body.phone, 30), next: safeNext(req.body.next) };
    const fail = (form, status = 422) => reply.page((ctx) => view.loginPage(ctx, { values: v, errors: { form } }), status);
    const phone = normalizePhone(v.phone);
    if (!phone) return fail('Check the phone number.');
    const pair = `login:${phone}:${req.ip}`;
    const wait = 'Too many tries. Wait 15 minutes, then try again.';
    // Counted before the slow password check, so parallel guesses are counted too.
    if (!limiter.take(pair, 8, 15) || !limiter.take(`login:${phone}`, 40, 15) || !limiter.take(`login:${req.ip}`, 300, 15)) return fail(wait, 429);
    const user = db.get("SELECT * FROM users WHERE phone = ? AND status <> 'deleted'", phone);
    if (!(await checkPassword(password(req.body.password), user?.password_hash))) return fail('The phone number or password is not right.');
    if (user.status === 'suspended') return fail('This account is suspended for breaking the community rules.', 403);
    limiter.clear(pair);
    signIn(reply, user.id);
    return reply.done(v.next);
  });

  app.post('/logout', { config: { access: 'user' } }, (req, reply) => {
    db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(req.cookies.sid));
    // app.js adds the endpoint so a shared phone stops getting this person's alerts.
    db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', str(req.body.endpoint, 1000), req.ctx.user.id);
    reply.clearCookie('sid', cookie);
    return reply.done('/');
  });

  app.get('/reset', (req, reply) => reply.page((ctx) => view.resetPage(ctx, {})));
  app.post('/reset', async (req, reply) => {
    const v = { phone: line(req.body.phone, 30) };
    const phone = normalizePhone(v.phone);
    const pass = password(req.body.password);
    const errors = {};
    if (!phone) errors.phone = 'Check this phone number.';
    if (checkNew(pass)) errors.password = checkNew(pass);
    const bad = () => reply.page((ctx) => view.resetPage(ctx, { values: v, errors }), 422);
    if (Object.keys(errors).length) return bad();
    if (!limiter.take(`reset:${phone}`, 8, 60) || !limiter.take(`reset:${req.ip}`, 60, 60)) throw slowDown();
    const code = sha256(line(req.body.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const hash = await hashPassword(pass);
    const done = db.tx(() => {
      const user = db.get("SELECT id FROM users WHERE phone = ? AND reset_hash = ? AND reset_expires > ? AND status <> 'deleted'", phone, code, Date.now());
      if (!user) return false;
      db.run('UPDATE users SET password_hash = ?, reset_hash = NULL, reset_expires = NULL WHERE id = ?', hash, user.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
      return true;
    });
    if (!done) {
      errors.code = 'This code is wrong or too old. Ask for a new one.';
      return bad();
    }
    return reply.done('/login', 'password');
  });

  // ---- my account ----

  app.get('/me', { config: { access: 'user' } }, (req, reply) => {
    const posts = db.all("SELECT * FROM posts WHERE user_id = ? AND status <> 'deleted' ORDER BY id DESC LIMIT 100", req.ctx.user.id);
    return reply.page((ctx) => view.mePage(ctx, { posts }));
  });

  const settings = (req, reply, extra = {}, status = 200) => {
    const follows = db.all('SELECT category FROM follows WHERE user_id = ?', req.ctx.user.id).map((r) => r.category);
    return reply.page((ctx) => view.settingsPage(ctx, { values: ctx.user, follows, ...extra }), status);
  };
  app.get('/me/settings', { config: { access: 'user' } }, (req, reply) => settings(req, reply));

  app.post('/me/settings', { config: { access: 'user' } }, (req, reply) => {
    const { user } = req.ctx;
    const { v, errors } = readProfile(req.body);
    const follows = [req.body.follow].flat().filter((c) => CATEGORY[c] && c !== 'emergency');
    v.notify_emergency = req.body.notify_emergency ? 1 : 0;
    v.notify_comments = req.body.notify_comments ? 1 : 0;
    if (Object.keys(errors).length) return settings(req, reply, { values: v, errors, follows }, 422);
    db.tx(() => {
      db.run('UPDATE users SET name = ?, county = ?, community = ?, notify_emergency = ?, notify_comments = ? WHERE id = ?', v.name, v.county, v.community, v.notify_emergency, v.notify_comments, user.id);
      db.run('DELETE FROM follows WHERE user_id = ?', user.id);
      for (const c of new Set(follows)) db.run('INSERT INTO follows (user_id, category) VALUES (?, ?)', user.id, c);
    });
    if (v.county !== user.county) reply.clearCookie('county', { path: '/' });
    return reply.done('/me/settings', 'saved');
  });

  async function confirmPassword(req) {
    const { user } = req.ctx;
    if (!limiter.take(`confirm:${user.id}`, 8, 15)) throw slowDown();
    return checkPassword(password(req.body.current), user.password_hash);
  }

  app.post('/me/password', { config: { access: 'user' } }, async (req, reply) => {
    const { user } = req.ctx;
    const fresh = password(req.body.password);
    const fail = (errors) => settings(req, reply, { errors, section: 'password' }, 422);
    if (checkNew(fresh)) return fail({ password: checkNew(fresh) });
    if (!(await confirmPassword(req))) return fail({ form: 'Your password now is not right.' });
    const hash = await hashPassword(fresh);
    db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
    db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    signIn(reply, user.id);
    return reply.done('/me/settings', 'saved');
  });

  app.post('/me/delete', { config: { access: 'user' } }, async (req, reply) => {
    const { user } = req.ctx;
    const fail = (form) => settings(req, reply, { errors: { form }, section: 'delete' }, 422);
    if (!(await confirmPassword(req))) return fail('The password is not right.');
    if (user.role === 'admin' && db.get("SELECT count(*) n FROM users WHERE role = 'admin' AND status = 'active'").n < 2) return fail('You are the only admin. Make somebody else an admin first.');
    const images = db.all('SELECT image FROM posts WHERE user_id = ? AND image IS NOT NULL', user.id);
    db.tx(() => {
      const liked = db.all('SELECT post_id FROM likes WHERE user_id = ?', user.id);
      const commented = db.all('SELECT DISTINCT post_id FROM comments WHERE user_id = ?', user.id);
      db.run("UPDATE posts SET status = 'deleted', title = '', body = '', community = '', contact_phone = NULL, image = NULL WHERE user_id = ?", user.id);
      db.run("UPDATE comments SET status = 'deleted', body = '' WHERE user_id = ?", user.id);
      db.run('UPDATE reports SET open = 0 WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?) OR comment_id IN (SELECT id FROM comments WHERE user_id = ?)', user.id, user.id);
      for (const t of ['likes', 'follows', 'notifications', 'push_subs', 'sessions']) db.run(`DELETE FROM ${t} WHERE user_id = ?`, user.id);
      for (const l of liked) db.run('UPDATE posts SET like_count = (SELECT count(*) FROM likes WHERE post_id = ?) WHERE id = ?', l.post_id, l.post_id);
      for (const c of commented) recount(db, c.post_id);
      db.run(`UPDATE users SET status = 'deleted', phone = ?, name = 'Deleted account', password_hash = '', role = 'member', verified = 0, org_name = '',
        community = '', reset_hash = NULL WHERE id = ?`, `deleted:${user.id}`, user.id);
    });
    for (const { image } of images) await deletePhoto(config.dataDir, image);
    reply.clearCookie('sid', cookie);
    return reply.done('/', 'bye');
  });

  // ---- alerts ----

  app.get('/alerts', { config: { access: 'user' } }, (req, reply) => {
    const { user } = req.ctx;
    const items = db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', user.id);
    db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', Date.now(), user.id);
    return reply.page((ctx) => view.alertsPage(ctx, { items, vapid: notifier.publicKey }));
  });

  app.post('/push/subscribe', { config: { access: 'user' } }, (req, reply) => {
    const endpoint = str(req.body.endpoint, 1000);
    const p256dh = str(req.body.p256dh, 200);
    const auth = str(req.body.auth, 100);
    if (!validEndpoint(endpoint) || !/^[\w-]{80,100}=*$/.test(p256dh) || !/^[\w-]{16,40}=*$/.test(auth)) {
      return reply.code(422).send({ errors: { form: 'This phone cannot get alerts.' } });
    }
    // One phone, one person: the last to sign in and ask gets the alerts.
    db.run('INSERT OR REPLACE INTO push_subs (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)', endpoint, req.ctx.user.id, p256dh, auth);
    return reply.send({ ok: true });
  });
  app.post('/push/unsubscribe', { config: { access: 'user' } }, (req, reply) => {
    db.run('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?', str(req.body.endpoint, 1000), req.ctx.user.id);
    return reply.send({ ok: true });
  });
}
