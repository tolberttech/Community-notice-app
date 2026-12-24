import crypto from 'node:crypto';
import { DAY } from '../constants.js';
import { isStaff, normalizePhone, sha256 } from '../auth.js';
import { Problem, id, line, notFound } from '../app.js';
import { recount } from './posts.js';
import * as view from '../views/mod.js';

export default async function modRoutes(app) {
  const { db, notifier } = app;
  const staff = { config: { access: 'staff' } };
  const log = (req, action, target, note = '') => db.run('INSERT INTO mod_log (actor_id, action, target, note, created_at) VALUES (?, ?, ?, ?, ?)', req.ctx.user.id, action, target, note, Date.now());
  const stats = (userId) => db.get("SELECT count(*) posts, coalesce(sum(status = 'removed'), 0) removed FROM posts WHERE user_id = ?", userId);

  app.get('/mod', staff, (req, reply) => {
    const pending = db.all(`SELECT p.*, u.name author FROM posts p JOIN users u ON u.id = p.user_id WHERE p.status = 'pending'
      ORDER BY p.category = 'emergency' DESC, p.id LIMIT 100`);
    const reportedPosts = db.all(`SELECT p.*, u.name author, count(*) n FROM reports r JOIN posts p ON p.id = r.post_id JOIN users u ON u.id = p.user_id
      WHERE r.open = 1 GROUP BY p.id ORDER BY n DESC LIMIT 100`);
    const reportedComments = db.all(`SELECT c.*, u.name author, count(*) n FROM reports r JOIN comments c ON c.id = r.comment_id JOIN users u ON u.id = c.user_id
      WHERE r.open = 1 GROUP BY c.id ORDER BY n DESC LIMIT 100`);
    return reply.page((ctx) => view.queuePage(ctx, { pending, reportedPosts, reportedComments }));
  });

  function load(kind, value) {
    const item = kind === 'post'
      ? db.get('SELECT * FROM posts WHERE id = ?', id(value))
      : db.get('SELECT c.*, p.title post_title FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?', id(value));
    if (!item) throw notFound();
    return item;
  }

  for (const kind of ['post', 'comment']) {
    const table = `${kind}s`;
    app.get(`/mod/${kind}/:id`, staff, (req, reply) => {
      const item = load(kind, req.params.id);
      const author = { ...db.get('SELECT * FROM users WHERE id = ?', item.user_id), ...stats(item.user_id) };
      const reports = db.all(`SELECT r.*, u.name reporter FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.${kind}_id = ? ORDER BY r.open DESC, r.id DESC`, item.id);
      return reply.page((ctx) => view.reviewPage(ctx, { kind, item, author, reports }));
    });

    app.post(`/mod/${kind}/:id`, staff, (req, reply) => {
      const item = load(kind, req.params.id);
      if (item.status === 'deleted') throw notFound();
      const url = kind === 'post' ? `/n/${item.id}` : `/n/${item.post_id}`;
      const label = kind === 'post' ? `“${item.title}”` : 'Your comment';
      const now = Date.now();
      if (req.body.do === 'approve') {
        const first = kind === 'post' && !item.published_at;
        db.tx(() => {
          if (kind === 'post') {
            // Time spent waiting for a moderator does not count against the notice.
            const extra = first && !item.on_date ? now - item.created_at : 0;
            db.run("UPDATE posts SET status = 'published', cleared = 1, mod_note = '', published_at = coalesce(published_at, ?), expires_at = expires_at + ? WHERE id = ?", now, extra, item.id);
            db.run('UPDATE users SET trusted = 1 WHERE id = ?', item.user_id);
          } else {
            db.run("UPDATE comments SET status = 'visible', cleared = 1 WHERE id = ?", item.id);
          }
          db.run(`UPDATE reports SET open = 0 WHERE ${kind}_id = ?`, item.id);
          log(req, 'approved', `${kind}/${item.id}`);
        });
        if (first) notifier.published(load(kind, req.params.id));
        if (kind === 'post' && item.status !== 'published') notifier.user(item.user_id, { kind: 'moderation', text: `${label} is now on the board.`, url });
      } else if (req.body.do === 'remove') {
        const note = line(req.body.note, 300);
        if (!note) throw new Problem(422, 'Give a reason', 'Go back and write why it is being taken down.');
        db.tx(() => {
          if (kind === 'post') {
            db.run("UPDATE posts SET status = 'removed', mod_note = ? WHERE id = ?", note, item.id);
            db.run('UPDATE users SET trusted = 0 WHERE id = ?', item.user_id);
            // Do not leave a false alarm sitting in people's alert lists.
            db.run('DELETE FROM notifications WHERE url = ? AND user_id <> ?', url, item.user_id);
          } else {
            db.run("UPDATE comments SET status = 'removed' WHERE id = ?", item.id);
          }
          db.run(`UPDATE reports SET open = 0 WHERE ${kind}_id = ?`, item.id);
          log(req, 'took down', `${kind}/${item.id}`, note);
        });
        notifier.user(item.user_id, { kind: 'moderation', text: `${label} was taken down: ${note}`, url });
      } else throw notFound();
      if (table === 'comments') recount(db, item.post_id);
      return reply.done('/mod', 'done');
    });
  }

  // ---- people ----

  app.get('/mod/users', staff, (req, reply) => {
    const q = line(req.query.q, 60);
    const phone = normalizePhone(q);
    const users = q
      ? db.all("SELECT * FROM users WHERE status <> 'deleted' AND (phone = ? OR instr(lower(name), lower(?)) OR instr(lower(org_name), lower(?))) ORDER BY id DESC LIMIT 50", phone, q, q)
      : db.all("SELECT * FROM users WHERE status <> 'deleted' ORDER BY id DESC LIMIT 50");
    return reply.page((ctx) => view.usersPage(ctx, { q, users }));
  });

  const loadUser = (req) => {
    const u = db.get("SELECT * FROM users WHERE id = ? AND status <> 'deleted'", id(req.params.id));
    if (!u) throw notFound();
    return u;
  };
  const showUser = (reply, u, code) => reply.page((ctx) => view.userPage(ctx, { u, stats: stats(u.id), code }));

  app.get('/mod/users/:id', staff, (req, reply) => showUser(reply, loadUser(req)));

  app.post('/mod/users/:id', staff, (req, reply) => {
    const u = loadUser(req);
    const me = req.ctx.user;
    const target = `users/${u.id}`;
    // Moderators manage members; only admins manage other staff. Nobody manages themselves.
    if (u.id === me.id || (isStaff(u) && me.role !== 'admin')) throw new Problem(403, 'Not allowed', 'Only another admin can change this account.');
    switch (req.body.do) {
      case 'verify': {
        const org = line(req.body.org_name, 70);
        if (!org) throw new Problem(422, 'Name is missing', 'Go back and write the name of the organization.');
        db.run('UPDATE users SET verified = 1, trusted = 1, org_name = ? WHERE id = ?', org, u.id);
        log(req, 'verified', target, org);
        notifier.user(u.id, { kind: 'moderation', text: `Your account is now verified as ${org}.`, url: `/u/${u.id}` });
        break;
      }
      case 'unverify':
        db.run("UPDATE users SET verified = 0, org_name = '' WHERE id = ?", u.id);
        log(req, 'removed verification from', target);
        break;
      case 'suspend': {
        const note = line(req.body.note, 300);
        db.tx(() => {
          const posts = db.all('SELECT DISTINCT post_id FROM comments WHERE user_id = ?', u.id);
          db.run("UPDATE users SET status = 'suspended', trusted = 0 WHERE id = ?", u.id);
          db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
          db.run('DELETE FROM push_subs WHERE user_id = ?', u.id);
          db.run("UPDATE posts SET status = 'removed', mod_note = 'Account suspended' WHERE user_id = ? AND status IN ('pending','published','hidden')", u.id);
          db.run("UPDATE comments SET status = 'removed' WHERE user_id = ? AND status IN ('visible','hidden')", u.id);
          db.run('UPDATE reports SET open = 0 WHERE post_id IN (SELECT id FROM posts WHERE user_id = ?) OR comment_id IN (SELECT id FROM comments WHERE user_id = ?)', u.id, u.id);
          for (const p of posts) recount(db, p.post_id);
          log(req, 'suspended', target, note);
        });
        break;
      }
      case 'restore':
        db.run("UPDATE users SET status = 'active' WHERE id = ?", u.id);
        log(req, 'restored', target);
        break;
      case 'reset': {
        // 8 characters without look-alikes, easy to read out on a call.
        const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
        const code = Array.from({ length: 8 }, () => letters[crypto.randomInt(letters.length)]).join('');
        db.run('UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?', sha256(code), Date.now() + DAY, u.id);
        log(req, 'made a reset code for', target);
        return showUser(reply, u, `${code.slice(0, 4)}-${code.slice(4)}`);
      }
      case 'role':
        if (me.role !== 'admin' || !['member', 'moderator', 'admin'].includes(req.body.role)) throw notFound();
        db.run('UPDATE users SET role = ? WHERE id = ?', req.body.role, u.id);
        log(req, `changed role to ${req.body.role} for`, target);
        break;
      default: throw notFound();
    }
    return reply.done(`/mod/${target}`, 'done');
  });

  app.get('/mod/log', staff, (req, reply) => {
    const rows = db.all('SELECT l.*, u.name actor FROM mod_log l JOIN users u ON u.id = l.actor_id ORDER BY l.id DESC LIMIT 200');
    return reply.page((ctx) => view.logPage(ctx, rows));
  });
}
