import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { normalizePhone } from '../src/auth.js';
import { validEndpoint } from '../src/notify.js';
import { safeNext } from '../src/app.js';
import { Person, join, notice, publish, staff, start } from './helpers.js';

let env, app, db;
before(async () => { env = await start(); ({ app, db } = env); });
after(() => env.stop());
const status = (id) => db.get('SELECT status FROM posts WHERE id = ?', id).status;
const newest = () => db.get('SELECT * FROM posts ORDER BY id DESC LIMIT 1');

test('phone numbers are understood however they are written', () => {
  for (const n of ['0886123456', '886 123 456', '+231 88 612 3456', '00231886123456', '231886123456', '+2310886123456']) assert.equal(normalizePhone(n), '+231886123456', n);
  assert.equal(normalizePhone('+1 (215) 555-0100'), '+12155550100');
  for (const n of ['', '12', 'abc', '+', '08861234567890']) assert.equal(normalizePhone(n), null, n);
});

test('redirects stay on this site and push goes only to real push services', () => {
  assert.equal(safeNext('/n/3?x=1'), '/n/3?x=1');
  for (const n of ['//evil.com', '/\\evil.com', 'https://evil.com', undefined, '/\t/evil.com']) assert.equal(safeNext(n), '/');
  assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  for (const u of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/', 'https://fcm.googleapis.com.evil.com/', 'https://evilpush.apple.com/', 'https://fcm.googleapis.com:8443/']) assert.ok(!validEndpoint(u), u);
});

test('every public page opens, and private pages ask to sign in', async () => {
  const guest = new Person(app);
  for (const url of ['/', '/?county=Nimba&cat=jobs', '/search', '/search?q=road', '/login', '/join', '/reset', '/rules', '/privacy', '/offline', '/sw.js', '/manifest.webmanifest', '/robots.txt', '/healthz']) assert.equal((await guest.get(url)).statusCode, 200, url);
  for (const url of ['/new', '/me', '/me/settings', '/alerts', '/mod', '/mod/users', '/mod/log', '/report?post=1']) {
    const res = await guest.get(url);
    assert.equal(res.statusCode, 303, url);
    assert.match(res.headers.location, /^\/login/);
  }
  assert.equal((await guest.get('/n/99999')).statusCode, 404);
  assert.equal((await guest.get('/img/..%2F..%2Fnotice.db')).statusCode, 404);
});

test('members and moderators cannot reach what is above them', async () => {
  const member = await join(app);
  const mod = await staff(app, 'moderator');
  const admin = await staff(app, 'admin');
  assert.equal((await member.get('/mod')).statusCode, 404);
  assert.equal((await member.post(`/mod/users/${member.id}`, { do: 'role', role: 'admin' })).statusCode, 404);
  assert.equal((await mod.post(`/mod/users/${member.id}`, { do: 'role', role: 'admin' })).statusCode, 404);
  assert.equal((await mod.post(`/mod/users/${admin.id}`, { do: 'reset' })).statusCode, 403);
  assert.equal((await mod.post(`/mod/users/${mod.id}`, { do: 'role', role: 'admin' })).statusCode, 403);
  assert.equal((await admin.post(`/mod/users/${member.id}`, { do: 'role', role: 'moderator' })).statusCode, 303);
  assert.equal((await member.get('/mod')).statusCode, 200);
});

test('requests from other sites, or without the page token, are refused', async () => {
  const p = await join(app);
  assert.equal((await p.post('/new', notice(), { origin: 'https://evil.example' })).statusCode, 403);
  assert.equal((await p.post('/new', notice(), { origin: 'null' })).statusCode, 403);
  assert.equal((await p.post('/new', notice({ _csrf: 'wrong' }))).statusCode, 403);
});

test('sign in, wrong password, too many tries, sign out', async () => {
  const p = await join(app);
  const other = new Person(app);
  assert.match((await other.post('/login', { phone: p.phone, password: 'nope-nope' })).body, /not right/);
  assert.equal((await other.post('/login', { phone: `+231${p.phone.slice(1)}`, password: 'good-pass-9', next: '//evil.com' })).headers.location, '/');
  await other.get('/');
  const { sid } = other.cookies;
  await other.post('/logout');
  other.cookies.sid = sid;
  assert.equal((await other.get('/me')).statusCode, 303, 'old session is dead');
  let last;
  for (let i = 0; i < 9; i++) last = await new Person(app).post('/login', { phone: p.phone, password: `bad-guess-${i}` });
  assert.equal(last.statusCode, 429);
});

test('a first notice waits for a moderator; later ones do not', async () => {
  const p = await join(app);
  const guest = new Person(app);
  const mod = await staff(app, 'moderator');
  await p.post('/new', notice({ title: 'My very first notice' }));
  const post = newest();
  assert.equal(post.status, 'pending');
  assert.equal((await guest.get(`/n/${post.id}`)).statusCode, 404);
  assert.equal((await p.get(`/n/${post.id}`)).statusCode, 200);
  assert.doesNotMatch((await guest.get('/')).body, /My very first notice/);
  await mod.post(`/mod/post/${post.id}`, { do: 'approve' });
  assert.match((await guest.get('/')).body, /My very first notice/);
  await p.post('/new', notice({ title: 'My second notice' }));
  assert.equal(newest().status, 'published');
  assert.match((await p.get('/alerts')).body, /now on the board/);
});

test('emergencies are checked before anybody is alerted, then reach only that county', async () => {
  const poster = await join(app);
  db.run('UPDATE users SET trusted = 1 WHERE id = ?', poster.id);
  const near = await join(app, { county: 'Lofa' });
  const far = await join(app, { county: 'Sinoe' });
  const off = await join(app, { county: 'Lofa' });
  await off.post('/me/settings', { name: 'Off', county: 'Lofa' });
  const sub = (p, name) => p.post('/push/subscribe', { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) });
  assert.equal((await sub(near, 'near')).statusCode, 200);
  await sub(far, 'far');
  await sub(off, 'off');
  const mod = await staff(app, 'moderator');
  await poster.post('/new', notice({ category: 'emergency', title: 'Fire near the market', county: 'Lofa' }));
  const post = newest();
  assert.equal(post.status, 'pending');
  await app.notifier.drained();
  assert.equal(env.pushes.length, 0);
  assert.match((await mod.get('/alerts')).body, /Check this emergency/);
  await mod.post(`/mod/post/${post.id}`, { do: 'approve' });
  await app.notifier.drained();
  assert.deepEqual(env.pushes.map((x) => x.endpoint.split('/').pop()), ['near']);
  assert.ok(env.pushes[0].urgent);
  assert.match((await near.get('/alerts')).body, /Fire near the market/);
  assert.doesNotMatch((await far.get('/alerts')).body, /Fire near the market/);
  // approving again must not alert again
  await mod.post(`/mod/post/${post.id}`, { do: 'approve' });
  await app.notifier.drained();
  assert.equal(env.pushes.length, 1);
  // a false alarm disappears from people's lists
  await mod.post(`/mod/post/${post.id}`, { do: 'remove', note: 'Not true' });
  assert.doesNotMatch((await near.get('/alerts')).body, /Fire near the market/);
});

test('verified organizations post at once and to all Liberia; members cannot', async () => {
  const org = await join(app);
  const admin = await staff(app);
  await admin.post(`/mod/users/${org.id}`, { do: 'verify', org_name: 'Test Clinic' });
  await org.post('/new', notice({ category: 'emergency', title: 'Clean water notice', county: 'all' }));
  assert.equal(newest().status, 'published');
  assert.equal(newest().county, null);
  assert.match((await new Person(app).get('/?county=Sinoe')).body, /Clean water notice/);
  assert.equal((await (await join(app)).post('/new', notice({ county: 'all' }))).statusCode, 422);
});

test('editing cannot get around moderation', async () => {
  const p = await join(app);
  const id = await publish(p);
  await p.post(`/n/${id}/edit`, notice({ category: 'emergency' }));
  assert.equal(status(id), 'pending');
  const id2 = await publish(p, { title: 'Another notice' });
  const mod = await staff(app, 'moderator');
  await mod.post(`/mod/post/${id2}`, { do: 'remove', note: 'Rumor' });
  db.run('UPDATE users SET trusted = 1 WHERE id = ?', p.id);
  assert.match((await p.get(`/n/${id2}`)).body, /Rumor/);
  await p.post(`/n/${id2}/edit`, notice());
  assert.equal(status(id2), 'pending');
  assert.equal((await (await join(app)).post(`/n/${id}/edit`, notice())).statusCode, 404);
});

test('three reports hide a notice, until a moderator clears it', async () => {
  const id = await publish(await join(app));
  const people = [];
  for (let i = 0; i < 4; i++) people.push(await join(app));
  const report = (p) => p.post('/report', { post: id, reason: 'false' });
  await report(people[0]);
  await report(people[0]);
  await report(people[1]);
  assert.equal(status(id), 'published', 'one person counts once');
  await report(people[2]);
  assert.equal(status(id), 'hidden');
  const mod = await staff(app, 'moderator');
  assert.match((await mod.get('/mod')).body, /3 reports/);
  await mod.post(`/mod/post/${id}`, { do: 'approve' });
  assert.equal(status(id), 'published');
  await report(people[3]);
  assert.equal(status(id), 'published');
});

test('comments, likes and notifications', async () => {
  const owner = await join(app);
  const p = await join(app);
  const id = await publish(owner);
  const res = await p.post(`/n/${id}/like`, { on: '1' }, { 'x-requested-with': 'fetch' });
  assert.deepEqual(res.json(), { ok: true, on: true, count: 1 });
  await p.post(`/n/${id}/like`, { on: '1' });
  assert.equal(db.get('SELECT like_count n FROM posts WHERE id = ?', id).n, 1);
  await p.post(`/n/${id}/comment`, { body: '<script>alert(1)</script>', client_id: 'abc' });
  await p.post(`/n/${id}/comment`, { body: 'sent twice', client_id: 'abc' });
  const { body } = await owner.get(`/n/${id}`);
  assert.match(body, /&lt;script&gt;alert/);
  assert.doesNotMatch(body, /<script>alert|sent twice/);
  assert.match((await owner.get('/alerts')).body, /commented on/);
  const c = db.get('SELECT id FROM comments WHERE post_id = ?', id);
  assert.equal((await owner.post(`/c/${c.id}/delete`)).statusCode, 404);
  await p.post(`/c/${c.id}/delete`);
  assert.equal(db.get('SELECT comment_count n FROM posts WHERE id = ?', id).n, 0);
});

test('a notice sent twice on a bad network appears once', async () => {
  const p = await join(app);
  const count = () => db.get('SELECT count(*) n FROM posts WHERE user_id = ?', p.id).n;
  const a = await p.post('/new', notice({ client_id: 'same' }));
  const b = await p.post('/new', notice({ client_id: 'same' }));
  assert.equal(a.headers.location, b.headers.location);
  assert.equal(count(), 1);
});

test('bad input is explained and odd input does not break search', async () => {
  const p = await join(app);
  const res = await p.post('/new', { category: 'event', title: 'Hi', body: '', county: 'Mars', contact_phone: 'x' }, { 'x-requested-with': 'fetch' });
  assert.equal(res.statusCode, 422);
  assert.deepEqual(Object.keys(res.json().errors).sort(), ['body', 'contact_phone', 'county', 'on_date', 'title']);
  assert.equal((await p.post('/new', notice({ category: 'event', on_date: '2026-02-31' }))).statusCode, 422);
  await publish(p, { title: 'Cassava prices in Ganta' });
  assert.match((await p.get('/search?q=cassav')).body, /Cassava prices/);
  assert.match((await p.get('/search?q=ganta+price')).body, /Cassava prices/);
  for (const q of ['"', '*', 'a" OR "b', 'NEAR(', '-', '%00', "'; drop table posts"]) assert.equal((await p.get(`/search?q=${encodeURIComponent(q)}`)).statusCode, 200, q);
});

test('photos are made small, lose their location, and follow the notice', async () => {
  const p = await join(app);
  const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#486' } })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 18/1 0/1' } }).jpeg().toBuffer();
  assert.ok((await sharp(big).metadata()).exif, 'the test photo does carry a location');
  await p.upload('/new', notice({ title: 'With a photo' }), big);
  const post = newest();
  const url = `/img/${post.image}.webp`;
  const guest = new Person(app);
  assert.equal((await guest.get(url)).statusCode, 404, 'not public while waiting');
  const own = await p.get(url);
  const meta = await sharp(own.rawPayload).metadata();
  assert.equal(meta.width, 960);
  assert.equal(meta.exif, undefined);
  db.run("UPDATE posts SET status = 'published', published_at = 1 WHERE id = ?", post.id);
  assert.equal((await guest.get(url)).statusCode, 200);
  await p.post(`/n/${post.id}/delete`);
  assert.equal((await guest.get(url)).statusCode, 404);
  assert.ok(!fs.existsSync(path.join(env.dataDir, 'uploads', `${post.image}.webp`)));
  const bad = await p.upload('/new', notice(), Buffer.from('<svg onload=alert(1)>'));
  assert.equal(bad.statusCode, 422);
  assert.equal((await p.upload('/new', notice(), Buffer.alloc(9 * 1024 * 1024))).statusCode, 413);
});

test('reset code works once; suspended people are out', async () => {
  const p = await join(app);
  const id = await publish(p);
  const mod = await staff(app, 'moderator');
  const page = await mod.post(`/mod/users/${p.id}`, { do: 'reset' });
  const [, code] = /class="code">([^<]+)</.exec(page.body);
  const reset = (c) => new Person(app).post('/reset', { phone: p.phone, code: c, password: 'brand-new-7' });
  assert.equal((await reset('AAAA-AAAA')).statusCode, 422);
  assert.equal((await reset(code.toLowerCase())).statusCode, 303);
  assert.equal((await reset(code)).statusCode, 422);
  assert.equal((await p.get('/me')).statusCode, 303);
  const back = new Person(app);
  assert.equal((await back.post('/login', { phone: p.phone, password: 'brand-new-7' })).statusCode, 303);
  await mod.post(`/mod/users/${p.id}`, { do: 'suspend', note: 'Scam' });
  assert.equal((await back.get('/me')).statusCode, 303);
  assert.equal(status(id), 'removed');
  assert.equal((await back.post('/login', { phone: p.phone, password: 'brand-new-7' })).statusCode, 403);
});

test('deleting an account removes what the person left', async () => {
  const p = await join(app);
  const id = await publish(p, { title: 'Soon to vanish', contact_phone: '0886999888' });
  assert.equal((await p.post('/me/delete', { current: 'wrong-one' })).statusCode, 422);
  assert.equal((await p.post('/me/delete', { current: 'good-pass-9' })).statusCode, 303);
  assert.equal((await new Person(app).get(`/n/${id}`)).statusCode, 404);
  assert.equal(db.get('SELECT count(*) n FROM users WHERE phone LIKE ?', `%${p.phone.slice(1)}`).n, 0);
  assert.equal(db.get('SELECT contact_phone FROM posts WHERE id = ?', id).contact_phone, null);
  assert.doesNotMatch((await new Person(app).get('/search?q=vanish')).body, /Soon to vanish/);
});

test('old and finished notices leave the board; older pages do not repeat', async () => {
  const p = await join(app, { county: 'Gbarpolu' });
  db.run('UPDATE users SET verified = 1 WHERE id = ?', p.id);
  const ids = [];
  for (let i = 0; i < 18; i++) ids.push(await publish(p, { title: `Gbarpolu item ${i}.`, county: 'Gbarpolu' }));
  await p.post(`/n/${ids[17]}/end`);
  db.run('UPDATE posts SET expires_at = 1 WHERE id = ?', ids[16]);
  const guest = new Person(app);
  const seen = [];
  let url = '/?county=Gbarpolu&cat=news';
  while (url) {
    const { body } = await guest.get(url);
    seen.push(...[...body.matchAll(/Gbarpolu item (\d+)\.</g)].map((m) => Number(m[1])));
    url = /class="btn quiet more" href="([^"]+)"/.exec(body)?.[1].replaceAll('&amp;', '&');
  }
  assert.deepEqual(seen, Array.from({ length: 16 }, (_, i) => 15 - i));
  assert.match((await guest.get(`/n/${ids[17]}`)).body, /This notice is over/);
});

test('pages stay small and unchanged pages cost nothing', async () => {
  const guest = new Person(app);
  const res = await guest.get('/', { 'accept-encoding': 'br' });
  assert.equal(res.headers['content-encoding'], 'br');
  assert.ok(res.rawPayload.length < 8 * 1024, `${res.rawPayload.length} bytes`);
  assert.equal((await guest.get('/', { 'if-none-match': res.headers.etag })).statusCode, 304);
  const plain = await guest.get('/');
  let assets = 0;
  for (const url of new Set([...plain.body.matchAll(/\/assets\/[\w.]+\.(?:css|js|svg)/g)].map((m) => m[0]))) assets += (await guest.get(url, { 'accept-encoding': 'br' })).rawPayload.length;
  assert.ok(assets > 0 && assets < 16 * 1024, `${assets} bytes`);
  console.log(`# front page ${res.rawPayload.length} B, one-time files ${assets} B (compressed)`);
});
