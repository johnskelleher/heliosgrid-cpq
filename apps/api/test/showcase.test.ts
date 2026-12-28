import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { priceEnquiry, defaultConfig } from '@helios/engine';
import { createApp } from '../src/app';
import { Hono } from 'hono';
import { authFromEnv, requireRole } from '../src/auth';
import { crmFromEnv } from '../src/crm';
import { seeds } from '../src/examples';
import { SqliteStore } from '../src/sqliteStore';
import { runTakeoff } from '../src/takeoff';

let dir: string;
let store: SqliteStore;
function make(env: NodeJS.ProcessEnv = {}) {
  return createApp({ store, env, crm: crmFromEnv(env, store) });
}
let app: ReturnType<typeof make>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cpq-'));
  store = new SqliteStore(dir);
  app = make();
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const write = (path: string, body: unknown, method = 'POST') =>
  app.request('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sample = seeds[1]!;
const approve = (id: string, revision: string) =>
  write('quotes/' + id + '/approval/decision', { revision, decision: 'approved' });

it('rehearses the actual second seed at 17.31% with no real contacts', () => {
  expect(priceEnquiry(sample.enquiry, defaultConfig).selected.netMarginPct).toBe(0.1731);
  for (const s of seeds) expect(s.customer.email.endsWith('.example')).toBe(true);
});

it('requires specific approval for acceptance, sending and either PDF path', async () => {
  const q = await (await write('quotes', sample)).json();
  const path = 'quotes/' + q.id;
  for (const status of ['sent', 'accepted']) {
    expect((await write('quotes', { ...sample, status })).status).toBe(400);
    expect((await write(path, { ...sample, status }, 'PUT')).status).toBe(400);
    expect((await write(path + '/status', { status }, 'PATCH')).status).toBe(409);
  }
  expect((await write(path + '/pdf', {})).status).toBe(409);
  expect((await app.request('/api/' + path + '/pdf')).status).toBe(409);
  expect((await approve(q.id, q.revision)).status).toBe(200);
  expect((await write(path + '/pdf', {})).status).toBe(200);
  expect((await write(path + '/status', { status: 'sent' }, 'PATCH')).status).toBe(200);
  const unchanged = await (await write(path, sample, 'PUT')).json();
  expect(unchanged.approval.status).toBe('approved');
  const changed = await (await write(path, { ...sample, customer: seeds[0]!.customer }, 'PUT')).json();
  expect(changed.result.selected.total).toBe(q.result.selected.total);
  expect(changed.status).toBe('draft');
  expect(changed.approval).toBeUndefined();
  expect((await approve(q.id, q.revision)).status).toBe(409);
});

it('requires repricing and fresh approval after publishing even an identical ruleset', async () => {
  const q = await (await write('quotes', sample)).json();
  await approve(q.id, q.revision);
  await store.saveConfig(defaultConfig);
  expect((await write('quotes/' + q.id + '/status', { status: 'sent' }, 'PATCH')).status).toBe(409);
  const updated = await (await write('quotes/' + q.id, sample, 'PUT')).json();
  expect(updated.approval).toBeUndefined();
  expect(updated.revision).not.toBe(q.revision);
});

it('keeps a demo offline even if provider and webhook settings exist', async () => {
  app = make({ ENABLE_LIVE_AI: 'true', INTAKE_API_KEY: 'fixture', INTAKE_MODEL: 'fixture',
    ENABLE_LIVE_CRM: 'true', CRM_WEBHOOK_URL: 'https://crm.example', ENABLE_REMOTE_PLANS: 'true' });
  await expect((await app.request('/api/meta')).json()).resolves.toMatchObject({ intakeLive: false, mcpEnabled: false });
  expect((await app.request('/api/takeoff/models')).status).toBe(200);
  expect((await (await app.request('/api/takeoff/models')).json()).models).toHaveLength(1);
  expect((await app.request('/api/takeoff/fetch')).status).toBe(403);
  expect((await app.request('/mcp', { method: 'POST' })).status).toBe(503);
  expect((await app.request('/api/config', { headers: { origin: 'https://other.example' } })).status).toBe(403);
});

it('refuses a missing production password and disables demo switching in protected mode', async () => {
  expect(() => authFromEnv({ NODE_ENV: 'production' })).toThrow();
  app = make({ APP_PASSWORD: 'x'.repeat(20), SESSION_SECRET: 'y'.repeat(36), DEMO_MODE: 'true' });
  expect((await app.request('/api/config')).status).toBe(401);
  expect((await write('auth/demo-role', { role: 'admin' })).status).toBe(403);
});

it('denies a role-gated route that was never authenticated', async () => {
  const bare = new Hono();
  bare.onError((_err, c) => c.text('blocked', 500));
  bare.get('/rules', requireRole('sales'), c => c.text('released'));
  expect(await (await bare.request('/rules')).text()).toBe('blocked');
});

it('uses document content for replay and refuses an unknown PDF with a familiar name', async () => {
  const file = { name: 'warehouse-a.pdf', mediaType: 'application/pdf' as const, data: Buffer.from('unknown pdf').toString('base64') };
  await expect(runTakeoff({ model: 'demo', files: [file] }, {})).rejects.toThrow(/original/);
  file.data = readFileSync(new URL('../../web/public/sample-plans/distribution-hub-b.pdf', import.meta.url)).toString('base64');
  expect((await runTakeoff({ model: 'demo', files: [file] }, {})).extraction.roofZones).toHaveLength(3);
});
