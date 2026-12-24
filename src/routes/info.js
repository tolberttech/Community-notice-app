import { safeNext } from '../app.js';
import { privacyPage, rulesPage } from '../views/info.js';
import { message } from '../views/layout.js';

export default async function infoRoutes(app) {
  const { config } = app;
  app.get('/rules', (req, reply) => reply.page(rulesPage));
  app.get('/privacy', (req, reply) => reply.page(privacyPage));
  // Shown by the service worker when a page was never saved on this phone.
  app.get('/offline', (req, reply) => {
    req.ctx.flash = null; // this page is kept for a long time
    return reply.page((ctx) => message({ ...ctx, user: null, csrf: '', unread: 0 }, 'No connection', 'This page is not saved on your phone. Pages you have opened before still work.'));
  });
  app.get('/data-saver', (req, reply) => {
    reply.setCookie('saver', req.ctx.saver ? '0' : '1', { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: config.secureCookies });
    return reply.redirect(safeNext(req.query.next), 303);
  });
  app.get('/robots.txt', (req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /mod\nDisallow: /me\nDisallow: /search\nDisallow: /data-saver\n'));
  app.get('/manifest.webmanifest', (req, reply) => reply.type('application/manifest+json').send(JSON.stringify({
    name: config.appName, short_name: 'Notices', id: '/', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#1f2766', theme_color: '#1f2766', lang: 'en',
    description: 'Local notices and emergency alerts for communities across Liberia.',
    icons: [
      { src: '/assets/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/assets/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/assets/icon-mask.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Post a notice', url: '/new' }, { name: 'Alerts', url: '/alerts' }],
  })));
}
