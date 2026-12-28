import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultConfig, Enquiry } from '@helios/engine';
import { createApp } from '../src/app';
import { MockCrmAdapter } from '../src/crm';
import { isPrivateIp, publicLookup, readCapped, validatePublicUrl } from '../src/fetchPlan';
import { SqliteStore } from '../src/sqliteStore';
import { checkRulesWorkbook, exportRulesWorkbook } from '../src/workbook';

describe('HeliosGrid CPQ API — RBAC, Approvals, Excel, MCP, SSRF, PDF & SQLite', () => {
  let tmpDir: string;
  let store: SqliteStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'helios-test-'));
    store = new SqliteStore(tmpDir);
    const crm = new MockCrmAdapter(store);
    app = createApp({ store, crm, env: { DEMO_MODE: 'true', MCP_TOKEN: 'fixture-only', PUBLIC_URL: 'http://localhost:5173' } });
  });

  afterEach(() => {
    store.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  async function roleCookie(role: 'admin' | 'manager' | 'sales'): Promise<string> {
    const res = await app.request('/api/auth/demo-role', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    expect(res.status).toBe(200);
    return res.headers.get('set-cookie')!.split(';')[0]!;
  }

  it('redacts all wholesale costs and margins on the server for Sales users and blocks rule writes', async () => {
    const salesCookie = await roleCookie('sales');

    const cfgRes = await app.request('/api/config', { headers: { cookie: salesCookie } });
    expect(cfgRes.status).toBe(200);
    const cfg = (await cfgRes.json()) as typeof defaultConfig;
    expect(cfg.minNetMargin).toBe(0);
    expect(cfg.products.every(p => p.unitCost === 0)).toBe(true);
    expect(cfg.tiers.every(t => t.margin === 0)).toBe(true);
    expect(cfg.regions.every(r => r.laborCostPerKw === 0)).toBe(true);

    const priceRes = await app.request('/api/price', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify(
        Enquiry.parse({
          segmentId: 'industrial',
          zipCode: '95131',
          lines: [
            { sku: 'PV-550M', qty: 100 },
            { sku: 'INV-50K', qty: 1 },
          ],
        }),
      ),
    });
    const priced = await priceRes.json();
    expect(priced.selected.total).toBeGreaterThan(0);
    expect(priced.selected.totalCost).toBe(0);
    expect(priced.selected.grossMargin).toBe(0);
    expect(priced.selected.netMarginPct).toBe(0);

    // Sales cannot update pricing rules
    const putRes = await app.request('/api/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify(defaultConfig),
    });
    expect(putRes.status).toBe(403);
  });

  it('enforces below-floor approval workflow and invalidates approval if the quote price changes', async () => {
    const salesCookie = await roleCookie('sales');
    const managerCookie = await roleCookie('manager');

    // Create a heavily discounted below-floor quote
    const createRes = await app.request('/api/quotes', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify({
        customer: { name: 'Test Buyer', company: 'Demo Logistics', source: 'direct' },
        enquiry: {
          segmentId: 'epc',
          zipCode: '85043',
          roofType: 'flat_ballast',
          lines: [
            { sku: 'PV-620B', qty: 300 },
            { sku: 'INV-100K', qty: 2 },
            { sku: 'MNT-FLAT', qty: 300 },
          ],
          terms: { discount: 0.16 },
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const quote = await createRes.json();
    expect(quote.result.selected.belowFloor).toBe(true);

    // Sending before approval must return 409
    const blocked = await app.request(`/api/quotes/${quote.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify({ status: 'sent' }),
    });
    expect(blocked.status).toBe(409);

    // Sales cannot self-approve
    const selfApprove = await app.request(`/api/quotes/${quote.id}/approval/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify({ revision: quote.revision, decision: 'approved' }),
    });
    expect(selfApprove.status).toBe(403);

    // Manager approves
    const approved = await app.request(`/api/quotes/${quote.id}/approval/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: managerCookie },
      body: JSON.stringify({ revision: quote.revision, decision: 'approved', note: 'Strategic portfolio anchor' }),
    });
    expect(approved.status).toBe(200);

    // Editing quantity invalidates prior approval
    const edited = await app.request(`/api/quotes/${quote.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify({
        customer: quote.customer,
        enquiry: {
          ...quote.enquiry,
          lines: [
            { sku: 'PV-620B', qty: 320 },
            { sku: 'INV-100K', qty: 2 },
            { sku: 'MNT-FLAT', qty: 320 },
          ],
        },
      }),
    });
    const editedQuote = await edited.json();
    expect(editedQuote.approval).toBeUndefined();

    // Sending is blocked again until re-approved
    const blockedAgain = await app.request(`/api/quotes/${quote.id}/status`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: salesCookie },
      body: JSON.stringify({ status: 'sent' }),
    });
    expect(blockedAgain.status).toBe(409);
  });

  it('round-trips Excel pricing rules workbooks with zero errors', async () => {
    const cfg = await store.getConfig();
    const xlsxBytes = await exportRulesWorkbook(cfg);
    const check = await checkRulesWorkbook(xlsxBytes, cfg);
    expect(check.errors).toEqual([]);
    expect(check.config).toBeDefined();
    expect(check.config?.products.length).toBe(cfg.products.length);
  });

  it('exposes MCP tools over Streamable HTTP without leaking internal costs or margins', async () => {
    const rpc = async (id: number, method: string, params: Record<string, unknown> = {}) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer fixture-only' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      });
      expect(res.status).toBe(200);
      return res.json();
    };

    const tools = await rpc(1, 'tools/list');
    const names = tools.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(['search_catalog', 'get_quote_options', 'size_from_roof_area', 'price_system', 'create_draft_quote']),
    );

    const priced = await rpc(2, 'tools/call', {
      name: 'price_system',
      arguments: {
        segmentId: 'industrial',
        zipCode: '95131',
        roofType: 'flat_ballast',
        lines: [
          { sku: 'PV-550M', qty: 120 },
          { sku: 'INV-50K', qty: 1 },
          { sku: 'MNT-FLAT', qty: 120 },
        ],
      },
    });
    const text = priced.result.content[0].text as string;
    expect(text).toContain('totalIncTaxUsd');
    expect(text).not.toContain('unitCost');
    expect(text).not.toContain('netMarginPct');
    expect(text).not.toContain('totalCost');
  });

  it('blocks private IPv4/IPv6 addresses in the SSRF-hardened remote plan fetcher', async () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    await expect(validatePublicUrl('http://127.0.0.1:8787/api/health')).rejects.toThrow(/private/i);
    await expect(validatePublicUrl('file:///etc/passwd')).rejects.toThrow(/http/i);
  });

  it('blocks IPv6 forms that embed or reach internal addresses', async () => {
    // URL parsing rewrites ::ffff:127.0.0.1 to hexadecimal, so test through a URL.
    for (const host of [
      '[::1]', '[::ffff:127.0.0.1]', '[::ffff:169.254.169.254]', '[::127.0.0.1]', '[64:ff9b::7f00:1]',
      '[2002:7f00:1::]', '[fe80::1]', '[fe90::1]', '[fd00::1]', '[ff02::1]', '192.0.0.1', '198.18.0.1', '0x7f000001',
    ]) {
      await expect(validatePublicUrl(`http://${host}/plan.pdf`), host).rejects.toThrow(/private/i);
    }
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });

  it('checks the address again when the socket opens and stops oversized downloads', async () => {
    const resolve = (host: string) =>
      new Promise((done, fail) => publicLookup(host, { all: true }, (err, address) => (err ? fail(err) : done(address))));
    await expect(resolve('127.0.0.1')).rejects.toThrow(/private/);
    await expect(resolve('8.8.8.8')).resolves.toEqual([{ address: '8.8.8.8', family: 4 }]);

    let sent = 0;
    async function* endless() {
      for (;;) {
        sent += 1;
        yield new Uint8Array(10);
      }
    }
    await expect(readCapped(endless(), 35)).rejects.toMatchObject({ status: 413 });
    expect(sent).toBe(4);
  });

  it('generates server-side proposal PDFs, records CRM sync logs, and creates atomic SQLite backups', async () => {
    const adminCookie = await roleCookie('admin');
    const created = await (
      await app.request('/api/quotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: adminCookie },
        body: JSON.stringify({
          customer: { name: 'Demo Buyer 01', company: 'Demo Solar 01', source: 'direct' },
          enquiry: {
            segmentId: 'industrial',
            zipCode: '95131',
            lines: [
              { sku: 'PV-550M', qty: 100 },
              { sku: 'INV-50K', qty: 1 },
            ],
          },
        }),
      })
    ).json();

    // PDF export starts with %PDF-
    const pdfRes = await app.request(`/api/quotes/${created.id}/pdf`, { headers: { cookie: adminCookie } });
    expect(pdfRes.status).toBe(200);
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    // CRM sync log persisted
    const crmLogs = await (await app.request('/api/crm/logs', { headers: { cookie: adminCookie } })).json();
    expect(crmLogs.length).toBeGreaterThanOrEqual(1);
    expect(crmLogs[0].quoteRef).toBe(created.ref);

    // SQLite VACUUM INTO snapshot download
    const backupRes = await app.request('/api/admin/backup', { headers: { cookie: adminCookie } });
    expect(backupRes.status).toBe(200);
    const dbBytes = Buffer.from(await backupRes.arrayBuffer());
    expect(dbBytes.subarray(0, 15).toString('latin1')).toBe('SQLite format 3');
  });
});
