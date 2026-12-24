import * as webpush from 'web-push';
import { CATEGORY } from './constants.js';

// Subscriptions come from browsers, so only post to the real push services.
// Otherwise a fake subscription could make this server call any address.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/;
export function validEndpoint(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.test(u.hostname) && url.length < 1000;
  } catch {
    return false;
  }
}

export function createNotifier({ db, config, log, sendPush }) {
  const keys = JSON.parse(db.setting('vapid', () => JSON.stringify(webpush.generateVAPIDKeys())));
  const subject = config.pushContact || (config.secureCookies ? config.publicUrl : 'mailto:admin@example.org');
  const send = sendPush || ((sub, payload, urgent) => webpush.sendNotification(sub, payload, {
    vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
    TTL: urgent ? 86_400 : 43_200,
    urgency: urgent ? 'high' : 'normal',
    timeout: 15_000,
  }));

  const queue = [];
  let running = 0;
  let idle = [];
  function pump() {
    while (running < 20 && queue.length) {
      const { sub, payload, urgent } = queue.shift();
      running++;
      Promise.resolve()
        .then(() => send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, urgent))
        .catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) db.run('DELETE FROM push_subs WHERE endpoint = ?', sub.endpoint);
          else log.warn({ status: err.statusCode, msg: err.message }, 'push failed');
        })
        .finally(() => { running--; pump(); });
    }
    if (!running && !queue.length) { idle.forEach((r) => r()); idle = []; }
  }
  function push(subs, { title, body, url, tag, urgent = false }) {
    const payload = JSON.stringify({ title, body, url, tag, urgent });
    // Emergency alerts go ahead of everything already waiting.
    const items = subs.map((sub) => ({ sub, payload, urgent }));
    if (urgent) queue.unshift(...items); else queue.push(...items);
    pump();
  }

  const notifier = {
    publicKey: keys.publicKey,
    drained: () => (running || queue.length ? new Promise((r) => idle.push(r)) : Promise.resolve()),

    user(userId, { kind, text, url, title = config.appName }) {
      db.run('INSERT INTO notifications (user_id, kind, text, url, created_at) VALUES (?, ?, ?, ?, ?)', userId, kind, text, url, Date.now());
      push(db.all('SELECT * FROM push_subs WHERE user_id = ?', userId), { title, body: text, url, tag: url });
    },

    staff(message) {
      for (const u of db.all("SELECT id FROM users WHERE role IN ('moderator','admin') AND status = 'active'")) notifier.user(u.id, message);
    },

    // Called once, the first time a notice goes public.
    published(post) {
      const urgent = post.category === 'emergency';
      const who = urgent
        ? 'u.notify_emergency = 1'
        : 'EXISTS (SELECT 1 FROM follows f WHERE f.user_id = u.id AND f.category = :category)';
      const where = `u.status = 'active' AND u.id <> :author AND (:county IS NULL OR u.county = :county) AND ${who}`;
      const params = { author: post.user_id, county: post.county, ...(urgent ? {} : { category: post.category }) };
      const url = `/n/${post.id}`;
      db.run(
        `INSERT INTO notifications (user_id, kind, text, url, created_at)
         SELECT u.id, :kind, :text, :url, :now FROM users u WHERE ${where}`,
        { ...params, kind: post.category, text: post.title, url, now: Date.now() },
      );
      const place = [post.community, post.county || 'All Liberia'].filter(Boolean).join(', ');
      push(db.all(`SELECT p.* FROM push_subs p JOIN users u ON u.id = p.user_id WHERE ${where}`, params), {
        title: urgent ? `EMERGENCY: ${place}` : `${CATEGORY[post.category].name}: ${place}`,
        body: post.title, url, tag: url, urgent,
      });
    },
  };
  return notifier;
}
