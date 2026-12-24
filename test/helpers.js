import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/app.js';

export async function start() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'notice-'));
  const pushes = [];
  const app = await buildApp(loadConfig({ dataDir, publicUrl: '', production: false }), {
    sendPush: async (sub, payload) => { pushes.push({ endpoint: sub.endpoint, ...JSON.parse(payload) }); },
  });
  return {
    app, pushes, db: app.db, dataDir,
    async stop() {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// A tiny browser: keeps cookies and sends the page's security token.
export class Person {
  constructor(app) { this.app = app; this.cookies = {}; this.csrf = ''; }
  async request(opts) {
    const res = await this.app.inject({ ...opts, cookies: this.cookies, headers: { host: 'localhost', ...opts.headers } });
    for (const c of res.cookies) if (c.value && c.maxAge !== 0) this.cookies[c.name] = c.value; else delete this.cookies[c.name];
    const token = /data-csrf="([^"]*)"/.exec(res.body);
    if (token) [, this.csrf] = token;
    return res;
  }
  get(url, headers) { return this.request({ method: 'GET', url, headers }); }
  post(url, fields = {}, headers = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries({ _csrf: this.csrf, ...fields })) [v].flat().forEach((x) => body.append(k, x));
    return this.request({ method: 'POST', url, payload: body.toString(), headers: { origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded', ...headers } });
  }
  async upload(url, fields, file) {
    const form = new FormData();
    for (const [k, v] of Object.entries({ _csrf: this.csrf, ...fields })) form.append(k, v);
    form.append('photo', new Blob([file]), 'p.jpg');
    const r = new Response(form);
    return this.request({ method: 'POST', url, payload: Buffer.from(await r.arrayBuffer()), headers: { origin: 'http://localhost', 'content-type': r.headers.get('content-type') } });
  }
}

let n = 0;
export async function join(app, extra = {}) {
  const p = new Person(app);
  p.phone = `0886${String(100000 + n++)}`;
  const res = await p.post('/join', { name: `Person ${n}`, phone: p.phone, county: 'Montserrado', community: 'Sinkor', password: 'good-pass-9', ...extra });
  if (res.statusCode !== 303) throw new Error(`join failed: ${res.statusCode} ${res.body}`);
  await p.get('/');
  p.id = app.db.get('SELECT max(id) id FROM users').id;
  return p;
}
export async function staff(app, role = 'admin') {
  const p = await join(app);
  app.db.run('UPDATE users SET role = ? WHERE id = ?', role, p.id);
  return p;
}
export const notice = (extra = {}) => ({ category: 'news', title: 'Road is open again', body: 'The road by the market is open again for cars.', county: 'Montserrado', community: 'Sinkor', ...extra });
export async function publish(person, extra) {
  person.app.db.run('UPDATE users SET trusted = 1 WHERE id = ?', person.id);
  const res = await person.post('/new', notice(extra));
  if (res.statusCode !== 303) throw new Error(`publish failed: ${res.statusCode}`);
  return Number(/\/n\/(\d+)/.exec(res.headers.location)[1]);
}
