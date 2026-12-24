// Fills an EMPTY database with made-up people and notices, for trying the app out.
// Usage: DATA_DIR=data-demo npm run seed-demo
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { DAY } from '../src/constants.js';

const config = loadConfig();
if (config.production) throw new Error('Demo data is not for production.');
const db = openDb(config.dataDir);
if (db.get('SELECT 1 FROM users')) {
  console.error('This database already has people in it. Use an empty DATA_DIR.');
  process.exit(1);
}
const PASSWORD = 'demo-pass-1';
const hash = await hashPassword(PASSWORD);
const now = Date.now();
const HOUR = 3_600_000;
const inDays = (n) => new Date(now + n * DAY).toISOString().slice(0, 10);

const user = (phone, name, county, community, extra = {}) => Number(db.run(
  'INSERT INTO users (phone, name, password_hash, county, community, role, verified, org_name, trusted, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  `+231${phone}`, name, hash, county, community, extra.role || 'member', extra.org ? 1 : 0, extra.org || '', extra.trusted ?? 1, now - 40 * DAY,
).lastInsertRowid);

const admin = user('770000001', 'Demo Admin', 'Montserrado', 'Sinkor', { role: 'admin' });
const clinic = user('770000002', 'Clinic Desk', 'Nimba', 'Ganta', { org: 'Demo Community Clinic' });
const school = user('770000003', 'School Office', 'Montserrado', 'Paynesville', { org: 'Demo Public School' });
const mary = user('770000004', 'Mary K.', 'Montserrado', 'Red Light');
const james = user('770000005', 'James T.', 'Montserrado', 'New Kru Town', { trusted: 0 });
const fatu = user('770000006', 'Fatu S.', 'Montserrado', 'Duala');

function post(by, category, title, body, county, community, hoursAgo, extra = {}) {
  const at = now - hoursAgo * HOUR;
  const status = extra.status || 'published';
  return Number(db.run(
    `INSERT INTO posts (user_id, category, title, body, county, community, on_date, on_time, contact_phone, status, created_at, published_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    by, category, title, body, county, community, extra.date || null, extra.time || null, extra.phone || null, status, at, status === 'published' ? at : null,
    extra.date ? Date.parse(extra.date) + DAY : at + 30 * DAY,
  ).lastInsertRowid);
}
const M = 'Montserrado';
post(school, 'news', 'New hand pump working at the junction', 'The pump the community raised money for is now working. Please bring clean containers and let children and old people go first.', M, 'Paynesville', 70);
post(fatu, 'market', 'Fresh pepper and bitterball, Saturday market', 'Coming from the farm Friday night. We sell by the cup and by the bag. Come early for a good price.', M, 'Duala', 30, { phone: '+231770000006', date: inDays(3) });
post(mary, 'worship', 'Joint prayer for the community', 'Church and mosque leaders invite everybody to pray together for peace in our community. Water will be served.', M, 'Red Light', 26, { date: inDays(5), time: '16:00' });
const clean = post(mary, 'announce', 'Clean-up day: bring rake and shovel', 'We will clear the drainage before the heavy rain. Meet in front of the market. Every house should send one person.', M, 'Red Light', 9, { date: inDays(2), time: '07:30' });
post(clinic, 'school', 'Free health talk for school parents', 'Our nurses will explain malaria prevention and how to use a treated net.', 'Nimba', 'Ganta', 8, { date: inDays(6), time: '10:00' });
post(school, 'jobs', 'Two primary school teachers needed', 'C Certificate or higher. Bring a copy of your certificate and one reference letter to the school office.', M, 'Paynesville', 5, { date: inDays(14), phone: '+231770000003' });
post(fatu, 'event', 'Community football final', 'Duala against New Kru Town. Free entry. Small children must come with an adult.', M, 'Duala', 3, { date: inDays(4), time: '15:30' });
post(school, 'school', 'Second semester registration is open', 'Bring the last report card and one passport photo.\n\nOffice hours are 8 AM to 2 PM, Monday to Friday.', M, 'Paynesville', 2, { date: inDays(12) });
const flood = post(admin, 'emergency', 'Flood on the main road, use another way', 'Water is over the road near the bridge. Do not walk or drive through it. Use the upper road until the water goes down.', M, 'Red Light', 1);
post(james, 'emergency', 'Missing child, boy about 6 years', 'Last seen near the football field this morning, wearing a blue shirt.', M, 'New Kru Town', 0.5, { status: 'pending', phone: '+231770000005' });

const say = (p, u, body, h) => db.run('INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', p, u, body, now - h * HOUR);
say(clean, fatu, 'We are coming with four people and one wheelbarrow.', 7);
say(clean, mary, 'Thank you. We still need more shovels.', 6);
say(flood, fatu, 'The upper road is clear. I just passed there.', 0.6);
for (const u of [school, fatu, admin]) db.run('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', u, clean);
db.run("UPDATE posts SET comment_count = (SELECT count(*) FROM comments WHERE post_id = posts.id), like_count = (SELECT count(*) FROM likes WHERE post_id = posts.id)");
db.run("INSERT INTO reports (reporter_id, post_id, reason, note, created_at) SELECT ?, id, 'other', 'The date is wrong.', ? FROM posts WHERE category = 'event'", mary, now);
db.run('INSERT INTO notifications (user_id, kind, text, url, created_at) VALUES (?, ?, ?, ?, ?)', mary, 'emergency', 'Flood on the main road, use another way', `/n/${flood}`, now - HOUR);
db.close();
console.log(`Demo ready. Every demo account uses the password "${PASSWORD}".\nAdmin: 0770000001   Member: 0770000004   Verified school: 0770000003`);
