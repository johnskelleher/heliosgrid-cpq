import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { defaultConfig, PricingConfig } from '@helios/engine';
import type { Quote } from './quotes';
import type { CrmSyncRecord, Store } from './store';

/*
 * Transactional SQLite persistence using Node's built-in node:sqlite driver
 * (zero native addons to compile). Runs in WAL mode with atomic VACUUM INTO
 * snapshots for daily backup rotation and on-demand admin downloads.
 */
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export class SqliteStore implements Store {
  private readonly db: DatabaseSyncType;

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'helios-cpq.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS config_versions (
        version INTEGER PRIMARY KEY,
        updated_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS quotes (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_quotes_updated ON quotes(updated_at DESC);
      CREATE TABLE IF NOT EXISTS counters (
        name TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS crm_sync_logs (
        id TEXT PRIMARY KEY,
        quote_id TEXT NOT NULL,
        quote_ref TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_crm_sync_at ON crm_sync_logs(at DESC);
    `);
    this.seedConfigIfEmpty();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private seedConfigIfEmpty() {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM config_versions').get() as { n: number };
    if (row.n === 0) {
      this.tx(() => this.insertConfig(defaultConfig));
    }
  }

  private insertConfig(cfg: PricingConfig) {
    this.db
      .prepare('INSERT OR REPLACE INTO config_versions (version, updated_at, json) VALUES (?, ?, ?)')
      .run(cfg.version, cfg.updatedAt, JSON.stringify(cfg));
  }

  async getConfig(): Promise<PricingConfig> {
    const row = this.db
      .prepare('SELECT json FROM config_versions ORDER BY version DESC LIMIT 1')
      .get() as { json: string };
    return PricingConfig.parse(JSON.parse(row.json));
  }

  async saveConfig(config: PricingConfig): Promise<PricingConfig> {
    return this.tx(() => {
      const cur = this.db.prepare('SELECT MAX(version) AS v FROM config_versions').get() as { v: number | null };
      const next = PricingConfig.parse({
        ...config,
        version: (cur.v ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      });
      this.insertConfig(next);
      return next;
    });
  }

  async getConfigVersion(version: number): Promise<PricingConfig | null> {
    const row = this.db
      .prepare('SELECT json FROM config_versions WHERE version = ?')
      .get(version) as { json: string } | undefined;
    return row ? PricingConfig.parse(JSON.parse(row.json)) : null;
  }

  async listConfigVersions(): Promise<{ version: number; updatedAt: string }[]> {
    return (
      this.db
        .prepare('SELECT version, updated_at FROM config_versions ORDER BY version DESC LIMIT 50')
        .all() as { version: number; updated_at: string }[]
    ).map(r => ({ version: r.version, updatedAt: r.updated_at }));
  }

  async listQuotes(): Promise<Quote[]> {
    return (
      this.db.prepare('SELECT json FROM quotes ORDER BY updated_at DESC').all() as { json: string }[]
    ).map(r => JSON.parse(r.json) as Quote);
  }

  async getQuote(id: string): Promise<Quote | null> {
    const row = this.db.prepare('SELECT json FROM quotes WHERE id = ?').get(id) as
      | { json: string }
      | undefined;
    return row ? (JSON.parse(row.json) as Quote) : null;
  }

  async saveQuote(quote: Quote): Promise<Quote> {
    this.db
      .prepare('INSERT OR REPLACE INTO quotes (id, ref, status, updated_at, json) VALUES (?, ?, ?, ?, ?)')
      .run(quote.id, quote.ref, quote.status, quote.updatedAt, JSON.stringify(quote));
    return quote;
  }

  async nextQuoteRef(): Promise<string> {
    const n = this.tx(() => {
      this.db
        .prepare("INSERT INTO counters (name, value) VALUES ('quote', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1")
        .run();
      return (this.db.prepare("SELECT value FROM counters WHERE name = 'quote'").get() as { value: number }).value;
    });
    return `HG-${String(n).padStart(4, '0')}`;
  }

  async recordCrmSync(record: CrmSyncRecord): Promise<void> {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO crm_sync_logs (id, quote_id, quote_ref, provider, status, at, json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(record.id, record.quoteId, record.quoteRef, record.provider, record.status, record.at, JSON.stringify(record));
  }

  async listCrmSyncs(limit = 50): Promise<CrmSyncRecord[]> {
    return (
      this.db
        .prepare('SELECT json FROM crm_sync_logs ORDER BY at DESC LIMIT ?')
        .all(limit) as { json: string }[]
    ).map(r => JSON.parse(r.json) as CrmSyncRecord);
  }

  /** Consistent online snapshot via VACUUM INTO. */
  snapshot(file: string): string {
    rmSync(file, { force: true });
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return file;
  }

  /** Daily backup into DATA_DIR/backups, retaining the newest `keep` files. */
  backup(keep = 14): string {
    const dir = path.join(this.dir, 'backups');
    mkdirSync(dir, { recursive: true });
    const file = this.snapshot(path.join(dir, `helios-${new Date().toISOString().slice(0, 10)}.sqlite`));
    const stale = readdirSync(dir)
      .filter(f => /^helios-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort()
      .reverse()
      .slice(keep);
    for (const f of stale) rmSync(path.join(dir, f), { force: true });
    return file;
  }

  close() {
    this.db.close();
  }
}
