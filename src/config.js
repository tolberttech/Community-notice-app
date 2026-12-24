import path from 'node:path';

const env = process.env;

export function loadConfig(overrides = {}) {
  const config = {
    port: Number(env.PORT || 3000),
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || 'data'),
    // Public address, e.g. https://notice.example.lr. Used in shared links,
    // and decides whether login cookies are HTTPS-only. Render sets its own.
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, ''),
    appName: env.APP_NAME || 'Community Notice',
    // Set to 1 when running behind a reverse proxy (nginx, Caddy, a PaaS).
    trustProxy: env.TRUST_PROXY === '1',
    // mailto: or https: contact that push services can reach you on.
    pushContact: env.PUSH_CONTACT || '',
    production: env.NODE_ENV === 'production',
    ...overrides,
  };
  if (config.production && !config.publicUrl.startsWith('https://')) {
    throw new Error('Set PUBLIC_URL to your https:// address when NODE_ENV=production.');
  }
  config.secureCookies = config.publicUrl.startsWith('https://');
  return config;
}
