import { loadConfig } from './config.js';
import { buildApp } from './app.js';

const config = loadConfig();
const app = await buildApp(config, { logger: { level: process.env.LOG_LEVEL || (config.production ? 'warn' : 'info') } });
await app.listen({ port: config.port, host: config.host });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => app.close().then(() => process.exit(0)));
}
