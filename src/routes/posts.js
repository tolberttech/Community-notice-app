import fs from 'node:fs/promises';
import path from 'node:path';
import { CATEGORY, COUNTIES, DAY, PAGE_SIZE, REPORTS_TO_HIDE, REPORT_REASONS } from '../constants.js';
import { displayPhone, isOfficial, isStaff, normalizePhone } from '../auth.js';
import { deletePhoto, savePhoto } from '../images.js';
import { id, line, notFound, slowDown, str } from '../app.js';
import { today } from '../html.js';
import * as view from '../views/posts.js';

const WITH_AUTHOR = 'SELECT p.*, u.name author, u.org_name, u.verified FROM posts p JOIN users u ON u.id = p.user_id';
const LIVE = "p.status = 'published' AND p.ended_at IS NULL AND p.expires_at > :now";
const UTC_DATE = /^\d{4}-\d{2}-\d{2}$/;

function realDate(d) {
  const t = Date.parse(`${d}T00:00:00Z`);
  return UTC_DATE.test(d) && !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}

export default async function postRoutes(app) {
  const { db, config, limiter, notifier } = app;
  const author = (req) => req.ctx.user;

  function chosenCounty(req) {
    const asked = req.query.county;
    if (asked === 'all' || COUNTIES.includes(asked)) return asked;
    const saved = req.cookies.county;
    if (saved === 'all' || COUNTIES.includes(saved)) return saved;
    return author(req)?.county || 'all';
  }

  function findPosts({ county, cat, before, match, userId, skipEmergency, limit, offset = 0 }) {
    const where = [LIVE];
    const params = { now: Date.now(), limit, offset };
    if (county && county !== 'all') { where.push('(p.county = :county OR p.county IS NULL)'); params.county = county; }
    if (cat) { where.push('p.category = :cat'); params.cat = cat; }
    if (skipEmergency) where.push("p.category <> 'emergency'");
    if (userId) { where.push('p.user_id = :userId'); params.userId = userId; }
    if (before) { where.push('(p.published_at, p.id) < (:at, :bid)'); [params.at, params.bid] = before; }
    if (match) { where.push('p.id IN (SELECT rowid FROM posts_fts WHERE posts_fts MATCH :match)'); params.match = match; }
    return db.all(`${WITH_AUTHOR} WHERE ${where.join(' AND ')} ORDER BY p.published_at DESC, p.id DESC LIMIT :limit OFFSET :offset`, params);
  }

  app.get('/', (req, reply) => {
    const county = chosenCounty(req);
    const cat = CATEGORY[req.query.cat] ? req.query.cat : '';
    const m = /^(\d{1,15})-(\d{1,15})$/.exec(req.query.before || '');
    const before = m && [Number(m[1]), Number(m[2])];
    const posts = findPosts({ county, cat, before, skipEmergency: !cat, limit: PAGE_SIZE + 1 });
    const more = posts.length > PAGE_SIZE;
    if (more) posts.pop();
    const last = posts.at(-1);
    const alerts = !cat && !before ? findPosts({ county, cat: 'emergency', limit: 5 }) : [];
    if (req.query.county === county && req.cookies.county !== county) {
      reply.setCookie('county', county, { path: '/', maxAge: 31_536_000, sameSite: 'lax', httpOnly: true, secure: config.secureCookies });
    }
    return reply.page((ctx) => view.feedPage(ctx, { county, cat, alerts, posts, older: Boolean(before), next: more && `${last.published_at}-${last.id}` }));
  });

  app.get('/search', (req, reply) => {
    const q = line(req.query.q, 80);
    const county = req.query.county === 'all' || COUNTIES.includes(req.query.county) ? req.query.county : 'all';
    const cat = CATEGORY[req.query.cat] ? req.query.cat : '';
    const pageNo = Math.min(Math.max(id(req.query.page), 1), 50);
    const words = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 8);
    let posts = q ? [] : null;
    if (words) {
      const match = words.map((w) => `"${w}"*`).join(' ');
      posts = findPosts({ county, cat, match, limit: PAGE_SIZE + 1, offset: (pageNo - 1) * PAGE_SIZE });
    }
    const more = posts?.length > PAGE_SIZE;
    if (more) posts.pop();
    return reply.page((ctx) => view.searchPage(ctx, { q, county, cat, posts, more, pageNo }));
  });

  const getPost = (value) => db.get(`${WITH_AUTHOR} WHERE p.id = ?`, id(value));
  const canSee = (p, user) => p && p.status !== 'deleted' && (p.status === 'published' || isStaff(user) || p.user_id === user?.id);
  const mine = (req) => {
    const p = getPost(req.params.id);
    if (!p || p.status === 'deleted' || p.user_id !== author(req).id) throw notFound();
    return p;
  };

  app.get('/n/:id', (req, reply) => {
    const p = getPost(req.params.id);
    const { user } = req.ctx;
    if (!canSee(p, user)) throw notFound();
    const comments = db.all(`SELECT c.*, u.name author, u.org_name, u.verified FROM comments c JOIN users u ON u.id = c.user_id
      WHERE c.post_id = ? AND c.status = 'visible' ORDER BY c.id DESC LIMIT 200`, p.id).reverse();
    const liked = Boolean(user && db.get('SELECT 1 FROM likes WHERE post_id = ? AND user_id = ?', p.id, user.id));
    return reply.page((ctx) => view.postPage(ctx, p, { comments, liked, mine: user?.id === p.user_id }));
  });

  app.get('/u/:id', (req, reply) => {
    const u = db.get("SELECT * FROM users WHERE id = ? AND status = 'active'", id(req.params.id));
    if (!u) throw notFound();
    const posts = findPosts({ userId: u.id, limit: 50 });
    return reply.page((ctx) => view.profilePage(ctx, u, posts));
  });

  app.get('/img/:file', async (req, reply) => {
    const m = /^([\w-]{16})(\.t)?\.webp$/.exec(req.params.file);
    const p = m && db.get("SELECT status, user_id FROM posts WHERE image = ?", m[1]);
    if (!canSee(p, req.ctx.user)) throw notFound();
    const data = await fs.readFile(path.join(config.dataDir, 'uploads', m[0])).catch(() => null);
    if (!data) throw notFound();
    return reply.type('image/webp').header('cache-control', p.status === 'published' ? 'public, max-age=604800' : 'private, no-store').send(data);
  });

  // ---- writing notices ----

  function readPost(body, user, old) {
    const errors = {};
    const v = {
      category: CATEGORY[body.category] ? body.category : '',
      title: line(body.title, 90),
      body: str(body.body, 3000).replace(/\n{3,}/g, '\n\n'),
      county: body.county === 'all' || COUNTIES.includes(body.county) ? body.county : '',
      community: line(body.community, 60),
      on_date: line(body.on_date, 10),
      on_time: line(body.on_time, 5),
      contact_phone: line(body.contact_phone, 30),
    };
    if (!v.category) errors.category = 'Choose the kind of notice.';
    if (v.title.length < 4) errors.title = 'Write a short title.';
    if (v.body.length < 10) errors.body = 'Write a little more so people understand.';
    if (!v.county) errors.county = 'Choose the county.';
    else if (v.county === 'all' && !isOfficial(user)) errors.county = 'Only verified organizations can post to all Liberia. Choose one county.';
    // An emergency or news item has no date of its own; the form hides those boxes.
    if (['emergency', 'news'].includes(v.category)) v.on_date = v.on_time = '';
    if (v.on_date && !realDate(v.on_date)) errors.on_date = 'Write the date like 2026-07-26.';
    else if (v.on_date && v.on_date < today() && v.on_date !== old?.on_date) errors.on_date = 'This date has passed.';
    else if (v.on_date && Date.parse(v.on_date) > Date.now() + 366 * DAY) errors.on_date = 'Choose a date within one year.';
    if (v.category === 'event' && !v.on_date) errors.on_date = 'When is it? Choose the date.';
    if (!v.on_date) v.on_time = '';
    if (v.on_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.on_time)) errors.on_time = 'Write the time like 14:30.';
    const phone = v.contact_phone && normalizePhone(v.contact_phone);
    if (v.contact_phone && !phone) errors.contact_phone = 'Check this phone number.';
    return { v, errors, phone: phone || null };
  }

  const expiry = (v) => (v.on_date ? Date.parse(v.on_date) + DAY : Date.now() + CATEGORY[v.category].days * DAY);

  function firstStatus(user, category) {
    if (isOfficial(user)) return 'published';
    return category !== 'emergency' && user.trusted ? 'published' : 'pending';
  }

  async function readPhoto(req, errors) {
    const file = req.body.photo;
    if (!Buffer.isBuffer(file) || !file.length || Object.keys(errors).length) return null;
    const saved = await savePhoto(config.dataDir, file);
    if (!saved) errors.photo = 'We could not open this photo. Try another one.';
    return saved;
  }

  function tellStaff(post) {
    if (post.category !== 'emergency') return;
    notifier.staff({ kind: 'moderation', title: 'Emergency to check', text: `Check this emergency: ${post.title}`, url: `/mod/post/${post.id}` });
  }

  app.get('/new', { config: { access: 'user' } }, (req, reply) => {
    const { user } = req.ctx;
    const values = { category: CATEGORY[req.query.cat] ? req.query.cat : '', county: user.county, community: user.community };
    return reply.page((ctx) => view.postForm(ctx, { values }));
  });

  app.post('/new', { config: { access: 'user' } }, async (req, reply) => {
    const { user } = req.ctx;
    const clientId = line(req.body.client_id, 40) || null;
    // The same notice sent twice (double tap, or a retry on a bad network) is one notice.
    const again = () => clientId && db.get('SELECT id, status FROM posts WHERE user_id = ? AND client_id = ?', user.id, clientId);
    const sent = (p) => reply.done(`/n/${p.id}`, p.status === 'pending' ? 'pending' : 'posted');
    let dup = again();
    if (dup) return sent(dup);

    const { v, errors, phone } = readPost(req.body, user);
    const bad = () => reply.invalid(errors, (ctx) => view.postForm(ctx, { values: v, errors }));
    if (Object.keys(errors).length) return bad();
    if (!limiter.take(`post:${user.id}`, isOfficial(user) ? 30 : 6, 60)) throw slowDown();
    const photo = await readPhoto(req, errors);
    if (errors.photo) return bad();
    dup = again();
    if (dup) {
      await deletePhoto(config.dataDir, photo?.name);
      return sent(dup);
    }

    const now = Date.now();
    const status = firstStatus(user, v.category);
    const { lastInsertRowid } = db.run(
      `INSERT INTO posts (user_id, client_id, category, title, body, county, community, on_date, on_time, contact_phone,
         image, image_w, image_h, image_bytes, status, created_at, published_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      user.id, clientId, v.category, v.title, v.body, v.county === 'all' ? null : v.county, v.community, v.on_date || null, v.on_time || null, phone,
      photo?.name ?? null, photo?.w ?? null, photo?.h ?? null, photo?.bytes ?? null, status, now, status === 'published' ? now : null, expiry(v),
    );
    const post = getPost(String(lastInsertRowid));
    if (status === 'published') notifier.published(post); else tellStaff(post);
    return sent(post);
  });

  app.get('/n/:id/edit', { config: { access: 'user' } }, (req, reply) => {
    const p = mine(req);
    if (p.status === 'hidden') throw notFound();
    const values = { ...p, county: p.county || 'all', contact_phone: displayPhone(p.contact_phone) };
    return reply.page((ctx) => view.postForm(ctx, { values, edit: p }));
  });

  app.post('/n/:id/edit', { config: { access: 'user' } }, async (req, reply) => {
    const { user } = req.ctx;
    const p = mine(req);
    if (p.status === 'hidden') throw notFound();
    const { v, errors, phone } = readPost(req.body, user, p);
    const bad = () => reply.invalid(errors, (ctx) => view.postForm(ctx, { values: v, errors, edit: p }));
    if (Object.keys(errors).length) return bad();
    if (!limiter.take(`edit:${user.id}`, 20, 60)) throw slowDown();
    const photo = await readPhoto(req, errors);
    if (errors.photo) return bad();

    // Editing cannot be used to get around moderation: the same check runs
    // again, and a notice that was taken down always goes back to a moderator.
    const status = p.status === 'removed' && !isOfficial(user) ? 'pending' : firstStatus(user, v.category);
    const now = Date.now();
    const image = photo || (req.body.remove_photo ? {} : { name: p.image, w: p.image_w, h: p.image_h, bytes: p.image_bytes });
    const fresh = db.get('SELECT status FROM posts WHERE id = ?', p.id);
    if (fresh.status !== p.status) { // a moderator acted while the photo was uploading
      if (photo) await deletePhoto(config.dataDir, photo.name);
      throw notFound();
    }
    db.run(
      `UPDATE posts SET category = ?, title = ?, body = ?, county = ?, community = ?, on_date = ?, on_time = ?, contact_phone = ?,
         image = ?, image_w = ?, image_h = ?, image_bytes = ?, status = ?, mod_note = '', cleared = 0, edited_at = ?, published_at = ?, expires_at = ?
       WHERE id = ?`,
      v.category, v.title, v.body, v.county === 'all' ? null : v.county, v.community, v.on_date || null, v.on_time || null, phone,
      image.name ?? null, image.w ?? null, image.h ?? null, image.bytes ?? null, status, now,
      p.published_at ?? (status === 'published' ? now : null), expiry(v), p.id,
    );
    if (p.image && p.image !== image.name) await deletePhoto(config.dataDir, p.image);
    const post = getPost(String(p.id));
    if (status === 'pending') tellStaff(post);
    else if (!p.published_at) notifier.published(post);
    return reply.done(`/n/${p.id}`, status === 'pending' ? 'pending' : 'saved');
  });

  app.post('/n/:id/end', { config: { access: 'user' } }, (req, reply) => {
    const p = mine(req);
    db.run('UPDATE posts SET ended_at = ? WHERE id = ? AND ended_at IS NULL', Date.now(), p.id);
    return reply.done(`/n/${p.id}`, 'ended');
  });

  app.post('/n/:id/delete', { config: { access: 'user' } }, async (req, reply) => {
    const p = mine(req);
    db.tx(() => {
      db.run("UPDATE posts SET status = 'deleted', image = NULL WHERE id = ?", p.id);
      db.run('UPDATE reports SET open = 0 WHERE post_id = ? OR comment_id IN (SELECT id FROM comments WHERE post_id = ?)', p.id, p.id);
      db.run('DELETE FROM notifications WHERE url = ?', `/n/${p.id}`);
    });
    await deletePhoto(config.dataDir, p.image);
    return reply.done('/me', 'deleted');
  });

  // ---- likes, comments, reports ----

  const livePost = (req) => {
    const p = getPost(req.params.id);
    if (!p || p.status !== 'published') throw notFound();
    return p;
  };

  app.post('/n/:id/like', { config: { access: 'user' } }, (req, reply) => {
    const p = livePost(req);
    const { user } = req.ctx;
    if (!limiter.take(`like:${user.id}`, 60, 5)) throw slowDown();
    const on = req.body.on !== '0';
    const count = db.tx(() => {
      if (on) db.run('INSERT OR IGNORE INTO likes (user_id, post_id) VALUES (?, ?)', user.id, p.id);
      else db.run('DELETE FROM likes WHERE user_id = ? AND post_id = ?', user.id, p.id);
      const { n } = db.get('SELECT count(*) n FROM likes WHERE post_id = ?', p.id);
      db.run('UPDATE posts SET like_count = ? WHERE id = ?', n, p.id);
      return n;
    });
    return req.ctx.json ? reply.send({ ok: true, on, count }) : reply.redirect(`/n/${p.id}`, 303);
  });

  app.post('/n/:id/comment', { config: { access: 'user' } }, (req, reply) => {
    const p = livePost(req);
    const { user } = req.ctx;
    const clientId = line(req.body.client_id, 40) || null;
    const dup = clientId && db.get('SELECT id FROM comments WHERE user_id = ? AND client_id = ?', user.id, clientId);
    if (dup) return reply.done(`/n/${p.id}#c${dup.id}`);
    const body = str(req.body.body, 600).replace(/\n{3,}/g, '\n\n');
    if (body.length < 2) {
      if (req.ctx.json) return reply.code(422).send({ errors: { body: 'Write your comment first.' } });
      return reply.redirect(`/n/${p.id}#comments`, 303);
    }
    if (!limiter.take(`comment:${user.id}`, 15, 10)) throw slowDown();
    const { lastInsertRowid: cid } = db.run('INSERT INTO comments (post_id, user_id, client_id, body, created_at) VALUES (?, ?, ?, ?, ?)', p.id, user.id, clientId, body, Date.now());
    recount(db, p.id);
    const owner = db.get("SELECT id FROM users WHERE id = ? AND notify_comments = 1 AND status = 'active'", p.user_id);
    if (owner && owner.id !== user.id) {
      notifier.user(owner.id, { kind: 'comment', text: `${user.name} commented on “${p.title}”`, url: `/n/${p.id}#c${cid}` });
    }
    return reply.done(`/n/${p.id}#c${cid}`);
  });

  app.post('/c/:id/delete', { config: { access: 'user' } }, (req, reply) => {
    const c = db.get("SELECT * FROM comments WHERE id = ? AND user_id = ? AND status <> 'deleted'", id(req.params.id), req.ctx.user.id);
    if (!c) throw notFound();
    db.run("UPDATE comments SET status = 'deleted' WHERE id = ?", c.id);
    db.run('UPDATE reports SET open = 0 WHERE comment_id = ?', c.id);
    recount(db, c.post_id);
    return reply.done(`/n/${c.post_id}#comments`, 'deleted');
  });

  function reportTarget(src) {
    if (src.comment) {
      const c = db.get(`SELECT c.*, u.verified FROM comments c JOIN users u ON u.id = c.user_id JOIN posts p ON p.id = c.post_id
        WHERE c.id = ? AND c.status = 'visible' AND p.status = 'published'`, id(src.comment));
      if (c) return { target: { comment: c.id }, excerpt: c.body.slice(0, 200), back: `/n/${c.post_id}`, item: c, table: 'comments', column: 'comment_id' };
    } else {
      const p = getPost(src.post);
      if (p?.status === 'published') return { target: { post: p.id }, excerpt: p.title, back: `/n/${p.id}`, item: p, table: 'posts', column: 'post_id' };
    }
    throw notFound();
  }

  app.get('/report', { config: { access: 'user' } }, (req, reply) => {
    const t = reportTarget(req.query);
    return reply.page((ctx) => view.reportPage(ctx, t));
  });

  app.post('/report', { config: { access: 'user' } }, (req, reply) => {
    const { user } = req.ctx;
    const t = reportTarget(req.body);
    if (!Object.hasOwn(REPORT_REASONS, req.body.reason)) return reply.page((ctx) => view.reportPage(ctx, { ...t, error: 'Choose a reason.' }), 422);
    if (!limiter.take(`report:${user.id}`, 20, 1440)) throw slowDown();
    // table and column come from reportTarget, never from the request.
    db.run(`INSERT OR IGNORE INTO reports (reporter_id, ${t.column}, reason, note, created_at) VALUES (?, ?, ?, ?, ?)`, user.id, t.item.id, req.body.reason, str(req.body.note, 400), Date.now());
    const { n } = db.get(`SELECT count(*) n FROM reports WHERE ${t.column} = ? AND open = 1`, t.item.id);
    // Not for verified organizations: a group must not be able to silence a clinic.
    if (n >= REPORTS_TO_HIDE && !t.item.cleared && !t.item.verified) {
      db.run(`UPDATE ${t.table} SET status = 'hidden' WHERE id = ?`, t.item.id);
      if (t.table === 'comments') recount(db, t.item.post_id);
      return reply.done(t.table === 'posts' ? '/' : t.back, 'reported');
    }
    return reply.done(t.back, 'reported');
  });
}

export function recount(db, postId) {
  db.run("UPDATE posts SET comment_count = (SELECT count(*) FROM comments WHERE post_id = ? AND status = 'visible') WHERE id = ?", postId, postId);
}
