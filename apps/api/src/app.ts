import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { bearerAuth } from 'hono/bearer-auth';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z, ZodError } from 'zod';
import { defaultConfig, Enquiry, priceEnquiry, PricingConfig } from '@helios/engine';
import { authFromEnv, can, currentUser, installAuth, requireRole } from './auth';
import type { CrmAdapter } from './crm';
import { fetchRemotePlan, PlanFetchError } from './fetchPlan';
import { intakeConfigured, IntakeNotConfigured, IntakeRequest, parseRfq } from './intake';
import { handleMcp } from './mcp';
import { generateProposalPdf } from './pdf';
import { appendHistory, needsApproval, NotFound, QuoteInput, QuoteStatus, saveQuote, type Quote } from './quotes';
import { redactConfig, redactQuote, redactResult } from './redact';
import type { Store } from './store';
import {
  defaultTakeoffModel,
  providerConfigured,
  runTakeoff,
  takeoffModels,
  TakeoffNotConfigured,
  TakeoffRequest,
} from './takeoff';
import { checkRulesWorkbook, exportRulesWorkbook } from './workbook';

export interface AppOptions {
  store: Store;
  crm: CrmAdapter;
  env: NodeJS.ProcessEnv;
  webDist?: string;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'Request body must be valid JSON.' });
  }
  return schema.parse(raw);
}

export function createApp({ store, crm, env, webDist }: AppOptions) {
  const app = new Hono();
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${env.PORT ?? 8787}`).replace(/\/$/, '');

  const auth = authFromEnv(env);
  if (auth.demoMode) {
    env = { ...env, ENABLE_LIVE_AI: 'false', ENABLE_REMOTE_PLANS: 'false' };
  }
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    if (auth.demoMode && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) {
      return c.json({ error: 'local-demo-only' }, 403);
    }
    if (origin && origin !== 'http://' + host && origin !== 'https://' + host) {
      return c.json({ error: 'origin-refused' }, 403);
    }
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 56 * 1024 * 1024 }));
  app.use('*', secureHeaders({ crossOriginEmbedderPolicy: false }));

  app.onError((err, c) => {
    if (err instanceof ZodError) {
      return c.json(
        { error: 'invalid-request', issues: err.issues.map(i => ({ path: i.path.join('.'), message: i.message })) },
        400,
      );
    }
    if (err instanceof NotFound) return c.json({ error: 'not-found', message: err.message }, 404);
    if (err instanceof IntakeNotConfigured) return c.json({ error: 'intake-not-configured', message: err.message }, 503);
    if (err instanceof TakeoffNotConfigured) return c.json({ error: 'takeoff-not-configured', message: err.message }, 503);
    if (err instanceof HTTPException) return err.getResponse();
    console.error('Unexpected request failure', err.name);
    return c.json({ error: 'server-error', message: 'Unexpected server error.' }, 500);
  });

  app.get('/api/health', c => c.json({ ok: true, service: 'heliosgrid-cpq' }));

  app.use('/api/*', installAuth(app, auth));
  const isSales = (c: Context) => !can(currentUser(c), 'manager');
  const outQuote = (c: Context, q: Quote) => (isSales(c) ? redactQuote(q) : q);

  app.get('/api/meta', c =>
    c.json({
      crm: crm.name,
      intakeLive: intakeConfigured(env),
      mcpEnabled: Boolean(env.MCP_TOKEN),
    }),
  );

  /* ---------- Stateless Streamable HTTP MCP Endpoint ---------- */
  app.all(
    '/mcp',
    async (c, next) => {
      if (!env.MCP_TOKEN) return c.json({ error: 'mcp-disabled' }, 503);
      return bearerAuth({ token: env.MCP_TOKEN })(c, next);
    },
    c => handleMcp(c.req.raw, store, crm, publicUrl),
  );

  /* ---------- Pricing Configuration & Excel Round-Trip ---------- */
  app.get('/api/config', async c => {
    const cfg = await store.getConfig();
    return c.json(isSales(c) ? redactConfig(cfg) : cfg);
  });

  app.get('/api/config/versions', requireRole('manager'), async c => {
    return c.json(await store.listConfigVersions());
  });

  app.put('/api/config', requireRole('admin'), async c => {
    const next = await parseBody(c, PricingConfig);
    return c.json(await store.saveConfig(next));
  });

  app.post('/api/config/reset', requireRole('admin'), async c => {
    return c.json(await store.saveConfig(defaultConfig));
  });

  app.get('/api/config/workbook', requireRole('manager'), async c => {
    const cfg = await store.getConfig();
    const bytes = await exportRulesWorkbook(cfg);
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="heliosgrid-pricing-rules-v${cfg.version}.xlsx"`,
      'cache-control': 'no-store',
    });
  });

  app.post('/api/config/workbook/check', requireRole('admin'), async c => {
    const bytes = Buffer.from(await c.req.arrayBuffer());
    if (bytes.length > 15 * 1024 * 1024) throw new HTTPException(413, { message: 'Workbook exceeds 15 MB limit.' });
    return c.json(await checkRulesWorkbook(bytes, await store.getConfig()));
  });

  app.get('/api/config/:version', requireRole('manager'), async c => {
    const cfg = await store.getConfigVersion(Number(c.req.param('version')));
    if (!cfg) throw new NotFound('Config version not found.');
    return c.json(cfg);
  });

  app.post('/api/price', async c => {
    const result = priceEnquiry(await parseBody(c, Enquiry), await store.getConfig());
    return c.json(isSales(c) ? redactResult(result) : result);
  });

  /* ---------- Quotes, Approval State Machine & CRM Sync ---------- */
  const loadQuote = async (c: Context) => {
    const q = await store.getQuote(c.req.param('id') ?? '');
    if (!q) throw new NotFound('Quote not found.');
    return q;
  };

  const currentRules = async (q: Quote) => {
    const config = await store.getConfig();
    if (config.version !== q.configVersion) {
      throw new HTTPException(409, { message: 'Pricing rules changed. Save the quote again before continuing.' });
    }
    return config;
  };

  const releaseRules = async (q: Quote) => {
    const config = await currentRules(q);
    if (needsApproval(q)) {
      throw new HTTPException(409, { message: 'Manager approval required for this revision.' });
    }
    return config;
  };

  const syncWithCrm = async (q: Quote): Promise<Quote> => {
    try {
      const r = await crm.upsertQuote(q);
      return {
        ...q,
        crm: { provider: crm.name, externalId: r.externalId, ids: r.ids, syncedAt: new Date().toISOString(), error: undefined },
      };
    } catch (err) {
      return { ...q, crm: { ...q.crm, provider: crm.name, error: 'CRM delivery failed' } };
    }
  };

  app.get('/api/quotes', async c => {
    const list = await store.listQuotes();
    return c.json(
      list.map(q => ({
        id: q.id,
        ref: q.ref,
        status: q.status,
        customer: q.customer.company || q.customer.name,
        contact: q.customer.name,
        source: q.customer.source,
        createdBy: q.createdBy,
        dcKwp: q.result.metrics.dcKwp,
        storageKwh: q.result.metrics.storageKwh,
        total: q.result.selected.total,
        tier: q.result.selected.name,
        region: q.result.region.name,
        zipCode: q.result.zipCode,
        belowFloor: q.result.selected.belowFloor,
        needsApproval: needsApproval(q),
        approval: q.approval?.status,
        crmSyncedAt: q.crm.syncedAt,
        updatedAt: q.updatedAt,
      })),
    );
  });

  app.post('/api/quotes', async c => {
    const input = await parseBody(c, QuoteInput);
    const saved = await saveQuote(store, crm, input, { user: currentUser(c) });
    return c.json(outQuote(c, saved), 201);
  });

  app.get('/api/quotes/:id', async c => {
    return c.json(outQuote(c, await loadQuote(c)));
  });

  app.put('/api/quotes/:id', async c => {
    const input = await parseBody(c, QuoteInput);
    const saved = await saveQuote(store, crm, input, { id: c.req.param('id'), user: currentUser(c) });
    return c.json(outQuote(c, saved));
  });

  app.patch('/api/quotes/:id/status', async c => {
    const { status } = await parseBody(c, z.object({ status: QuoteStatus }));
    const q = await loadQuote(c);
    if (status === 'sent' || status === 'accepted') await releaseRules(q);
    const updated = appendHistory({ ...q, status, updatedAt: new Date().toISOString() }, currentUser(c).name, `Marked ${status}`);
    return c.json(outQuote(c, await store.saveQuote(await syncWithCrm(updated))));
  });

  app.post('/api/quotes/:id/sync', async c => {
    const q = await loadQuote(c);
    if (q.status === 'sent' || q.status === 'accepted') await releaseRules(q);
    const synced = appendHistory(await syncWithCrm(q), currentUser(c).name, `Synced to ${crm.name}`);
    return c.json(outQuote(c, await store.saveQuote(synced)));
  });

  app.post('/api/quotes/:id/approval', async c => {
    const { reason } = await parseBody(c, z.object({ reason: z.string().trim().max(1000).optional() }));
    const q = await loadQuote(c);
    await currentRules(q);
    if (!needsApproval(q)) throw new HTTPException(409, { message: 'This quote does not require approval.' });
    const user = currentUser(c);
    const next = appendHistory(
      {
        ...q,
        approval: {
          revision: q.revision,
          status: 'pending',
          total: q.result.selected.total,
          requestedBy: user.name,
          requestedAt: new Date().toISOString(),
          reason,
        },
        updatedAt: new Date().toISOString(),
      },
      user.name,
      'Requested below-floor margin approval',
    );
    return c.json(outQuote(c, await store.saveQuote(next)));
  });

  app.post('/api/quotes/:id/approval/decision', requireRole('manager'), async c => {
    const { decision, note, revision } = await parseBody(
      c,
      z.object({ revision: z.string().min(1), decision: z.enum(['approved', 'rejected']), note: z.string().trim().max(1000).optional() }),
    );
    const q = await loadQuote(c);
    await currentRules(q);
    if (revision !== q.revision) throw new HTTPException(409, { message: 'Quote changed. Reload before approving.' });
    if (!q.result.selected.belowFloor) {
      throw new HTTPException(409, { message: 'Quote is above the margin floor.' });
    }
    const user = currentUser(c);
    const base = q.approval ?? {
      status: 'pending' as const,
      total: q.result.selected.total,
      requestedBy: user.name,
      requestedAt: new Date().toISOString(),
    };
    const next = appendHistory(
      {
        ...q,
        approval: {
          ...base,
          revision,
          status: decision,
          total: q.result.selected.total,
          decidedBy: user.name,
          decidedAt: new Date().toISOString(),
          note,
        },
        updatedAt: new Date().toISOString(),
      },
      user.name,
      decision === 'approved' ? 'Approved below-floor margin' : 'Rejected below-floor margin',
    );
    return c.json(outQuote(c, await store.saveQuote(next)));
  });

  /* ---------- Proposal PDF Export (with optional 2D/3D PNG snapshot) ---------- */
  const decodePng = (b64?: string): Uint8Array | undefined => {
    if (!b64) return undefined;
    const bytes = Buffer.from(b64.replace(/^data:image\/png;base64,/, ''), 'base64');
    if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 12_000_000) {
      throw new HTTPException(400, { message: 'Invalid or oversized PNG snapshot.' });
    }
    return new Uint8Array(bytes);
  };
  const sendPdf = (c: Context, q: Quote, bytes: Uint8Array) =>
    c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="HeliosGrid-Proposal-${q.ref}.pdf"`,
      'cache-control': 'no-store',
    });

  app.get('/api/quotes/:id/pdf', async c => {
    const q = await loadQuote(c);
    return sendPdf(c, q, await generateProposalPdf(q, await releaseRules(q)));
  });

  app.post('/api/quotes/:id/pdf', async c => {
    const { visualPng } = await parseBody(c, z.object({ visualPng: z.string().max(8_000_000).optional() }));
    const q = await loadQuote(c);
    return sendPdf(c, q, await generateProposalPdf(q, await releaseRules(q), { visualPng: decodePng(visualPng) }));
  });

  /* ---------- CRM Sync Log & Admin SQLite Backup ---------- */
  app.get('/api/crm/status', async c => c.json({ provider: crm.name, ...(await crm.check()) }));
  app.get('/api/crm/logs', requireRole('manager'), async c => c.json(await store.listCrmSyncs(50)));

  app.get('/api/admin/backup', requireRole('admin'), async c => {
    if (!store.snapshot) throw new HTTPException(501, { message: 'Backup snapshot not supported by this store.' });
    const tmp = store.snapshot(path.join(os.tmpdir(), `helios-backup-${randomUUID()}.sqlite`));
    const bytes = await readFile(tmp);
    await rm(tmp, { force: true });
    return c.body(new Uint8Array(bytes), 200, {
      'content-type': 'application/vnd.sqlite3',
      'content-disposition': `attachment; filename="heliosgrid-cpq-${new Date().toISOString().slice(0, 10)}.sqlite"`,
      'cache-control': 'no-store',
    });
  });

  /* ---------- Multimodal RFQ Intake ---------- */
  app.get('/api/intake/status', c => c.json({ configured: intakeConfigured(env) }));
  app.post('/api/intake', async c => {
    const req = await parseBody(c, IntakeRequest);
    return c.json(await parseRfq(req.text, await store.getConfig(), env, { images: req.images, audio: req.audio }));
  });

  /* ---------- Multi-Provider AI Site-Plan Takeoff ---------- */
  app.get('/api/takeoff/models', c =>
    c.json({
      defaultModel: defaultTakeoffModel(env),
      models: takeoffModels(env).map(m => ({
        key: m.key,
        label: m.label,
        apiId: m.apiId,
        provider: m.provider,
        inPerM: m.inPerM,
        outPerM: m.outPerM,
        pdf: m.pdf,
        available: providerConfigured(env, m.provider),
      })),
    }),
  );

  app.get('/api/takeoff/fetch', async c => {
    if (env.ENABLE_REMOTE_PLANS !== 'true') return c.json({ error: 'remote-plans-disabled', message: 'Remote downloads are disabled. Use a bundled PDF.' }, 403);
    try {
      const file = await fetchRemotePlan(c.req.query('url') ?? '');
      return c.body(new Uint8Array(file.bytes), 200, {
        'content-type': file.mediaType,
        'x-file-name': encodeURIComponent(file.name),
        'cache-control': 'no-store',
      });
    } catch (err) {
      if (err instanceof PlanFetchError) {
        return c.json({ error: 'fetch-failed', message: err.message }, err.status);
      }
      return c.json({ error: 'fetch-failed', message: 'Unable to fetch remote plan URL.' }, 502);
    }
  });

  const jobs = new Map<
    string,
    { status: 'running' | 'done' | 'failed'; started: number; result?: unknown; error?: string; code?: string }
  >();
  const sweepJobs = () => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, j] of jobs) if (j.started < cutoff) jobs.delete(id);
  };

  app.post('/api/takeoff/jobs', async c => {
    const req = await parseBody(c, TakeoffRequest);
    const bytes = req.files.reduce((s, f) => s + (f.data.length * 3) / 4, 0);
    if (bytes > 40 * 1024 * 1024) throw new HTTPException(413, { message: 'Site plans exceed 40 MB total.' });
    if (!takeoffModels(env).some(m => m.key === req.model)) {
      throw new HTTPException(400, { message: `Unknown takeoff model "${req.model}".` });
    }
    sweepJobs();
    const id = randomUUID();
    const job: { status: 'running' | 'done' | 'failed'; started: number; result?: unknown; error?: string; code?: string } = {
      status: 'running',
      started: Date.now(),
    };
    jobs.set(id, job);
    runTakeoff(req, env).then(
      res => {
        job.status = 'done';
        job.result = res;
      },
      err => {
        job.status = 'failed';
        job.code = err instanceof TakeoffNotConfigured ? 'takeoff-not-configured' : 'takeoff-failed';
        job.error = req.model === 'demo' ? 'Select one original bundled sample PDF for offline replay.' : 'Plan measurement failed. Check provider settings and input.';
      },
    );
    return c.json({ id, status: job.status }, 202);
  });

  app.get('/api/takeoff/jobs/:id', c => {
    const job = jobs.get(c.req.param('id'));
    if (!job) throw new NotFound('Takeoff job expired or not found.');
    return c.json({
      status: job.status,
      seconds: Math.round((Date.now() - job.started) / 1000),
      result: job.result,
      error: job.error,
      code: job.code,
    });
  });

  app.post('/api/takeoff', async c => {
    const req = await parseBody(c, TakeoffRequest);
    return c.json(await runTakeoff(req, env));
  });

  app.all('/api/*', c => c.json({ error: 'not-found' }, 404));

  /* ---------- Built React SPA in Production ---------- */
  if (webDist) {
    const root = path.resolve(webDist);
    app.get('*', async c => {
      const rel = decodeURIComponent(new URL(c.req.url).pathname);
      const file = path.resolve(root, `.${rel}`);
      const serveFile = async (p: string, cache: string) => {
        const data = await readFile(p);
        return c.body(data, 200, {
          'content-type': MIME[path.extname(p)] ?? 'application/octet-stream',
          'cache-control': cache,
        });
      };
      if (file.startsWith(root + path.sep) && path.extname(file)) {
        try {
          return await serveFile(
            file,
            rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
          );
        } catch {
          // fall through to SPA index.html
        }
      }
      try {
        return await serveFile(path.join(root, 'index.html'), 'no-cache');
      } catch {
        return c.text('Web app not built. Run npm run build.', 404);
      }
    });
  }

  return app;
}
