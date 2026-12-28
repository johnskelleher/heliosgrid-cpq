import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { seeds } from './examples';
import { authFromEnv } from './auth';
import { createApp } from './app';
import { crmFromEnv } from './crm';
import { saveQuote } from './quotes';
import { SqliteStore } from './sqliteStore';

const env = process.env;
const port = Number(env.API_PORT ?? env.PORT ?? 8787);
const auth = authFromEnv(env);
const dataDir = env.DATA_DIR || fileURLToPath(new URL(auth.demoMode ? '../.data/demo-v2' : '../.data/protected', import.meta.url));
const webDist = env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url));

const host = env.HOST || '127.0.0.1';
if (auth.demoMode && !['127.0.0.1', '::1', 'localhost'].includes(host) && env.CONTAINER_DEMO !== 'true') {
  throw new Error('Local demos require a loopback host.');
}
const store = new SqliteStore(dataDir);
const runBackup = () => {
  try {
    store.backup(14);
  } catch (err) {
    console.error('SQLite daily backup failed:', err);
  }
};
runBackup();
setInterval(runBackup, 24 * 60 * 60 * 1000).unref();

const crm = crmFromEnv(env, store);

if (auth.demoMode && env.SEED_EXAMPLES !== 'false' && (await store.listQuotes()).length === 0) {
  for (const s of seeds) {
    const saved = await saveQuote(
      store,
      crm,
      { customer: s.customer, enquiry: s.enquiry, notes: s.notes, visual: s.visual },
      { createdBy: s.createdBy },
    );
    if (s.status !== 'draft') {
      await store.saveQuote({ ...saved, status: s.status });
    }
  }
}

const app = createApp({
  store,
  crm,
  env,
  webDist: env.NODE_ENV === 'production' && existsSync(webDist) ? webDist : undefined,
});

serve({ fetch: app.fetch, port, hostname: host }, info => {
  console.log(`HeliosGrid CPQ API running on http://localhost:${info.port}`);
});
