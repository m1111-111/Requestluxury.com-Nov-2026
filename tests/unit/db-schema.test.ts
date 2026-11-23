import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// lib/data.ts is imported only for LISTING_COLUMNS; no database client is needed.
vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => null }));

const root = path.resolve(__dirname, '..', '..');
const ADDITIVE = 'supabase/migrations/20261123000000_phase1.sql';
const LOCKDOWN = 'supabase/migrations/20261123000100_phase1_lockdown.sql';
const SCHEMA = 'supabase/schema.sql';
const ROLLBACK = 'supabase/rollback/20261123000100_phase1_lockdown_rollback.sql';

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8');
}

/** The literal returned by the last definition of a one-line SQL function in the file. */
function functionResult(sql: string, name: string): string | null {
  const pattern = new RegExp(
    `create or replace function public\\.${name}\\(\\)[\\s\\S]*?as \\$\\$\\s*select\\s+([^;]+?)\\s*;\\s*\\$\\$`,
    'gi',
  );
  let last: string | null = null;
  for (const match of sql.matchAll(pattern)) last = match[1].trim();
  return last;
}

function createdTables(sql: string): string[] {
  return [...sql.matchAll(/create table if not exists public\.([a-z_]+)/gi)].map((m) => m[1].toLowerCase());
}

/** Columns of the last "grant select (...) on table public.listings to anon, authenticated". */
function listingsAnonGrant(sql: string): string[] {
  const pattern = /grant select \(([^)]*)\)\s*on table public\.listings to anon, authenticated/gi;
  let last: string | null = null;
  for (const match of sql.matchAll(pattern)) last = match[1];
  if (last === null) return [];
  return last.split(',').map((c) => c.trim()).filter(Boolean);
}

// search_tsv is granted so PostgREST can filter on it, but the app never selects it.
const GRANT_ONLY_COLUMNS = new Set(['search_tsv']);

describe('Phase 1 migration files', () => {
  it('both migration files and the rollback file exist', () => {
    for (const file of [ADDITIVE, LOCKDOWN, ROLLBACK]) expect(existsSync(path.join(root, file)), file).toBe(true);
  });

  it('contain no begin/commit, so psql --single-transaction keeps each file atomic', () => {
    for (const file of [ADDITIVE, LOCKDOWN, ROLLBACK]) {
      expect(read(file), file).not.toMatch(/^\s*(begin|commit)\s*;/im);
      expect(read(file), file).not.toMatch(/create index concurrently/i);
    }
  });

  it('each end by asking PostgREST to reload the schema', () => {
    for (const file of [ADDITIVE, LOCKDOWN, ROLLBACK, SCHEMA]) {
      expect(read(file).trimEnd().endsWith("notify pgrst, 'reload schema';"), file).toBe(true);
    }
  });
});

describe('version markers', () => {
  it("app_schema_version() returns '20261123000000' in the additive file and schema.sql", () => {
    expect(functionResult(read(ADDITIVE), 'app_schema_version')).toBe("'20261123000000'::text");
    expect(functionResult(read(SCHEMA), 'app_schema_version')).toBe("'20261123000000'::text");
  });

  it('app_lockdown_applied() is false / true / true in additive / lockdown / schema.sql, false after rollback', () => {
    expect(functionResult(read(ADDITIVE), 'app_lockdown_applied')).toBe('false');
    expect(functionResult(read(LOCKDOWN), 'app_lockdown_applied')).toBe('true');
    expect(functionResult(read(SCHEMA), 'app_lockdown_applied')).toBe('true');
    expect(functionResult(read(ROLLBACK), 'app_lockdown_applied')).toBe('false');
  });
});

describe('schema.sql holds the final state', () => {
  it('creates every table that the migrations create', () => {
    const inSchema = new Set(createdTables(read(SCHEMA)));
    const inMigrations = [...createdTables(read(ADDITIVE)), ...createdTables(read(LOCKDOWN))];
    expect(inMigrations.length).toBeGreaterThan(0);
    for (const table of inMigrations) expect(inSchema.has(table), table).toBe(true);
  });

  it('the anonymous listings column grant is the same in the additive file and schema.sql', () => {
    const additive = listingsAnonGrant(read(ADDITIVE));
    const schema = listingsAnonGrant(read(SCHEMA));
    expect(additive.length).toBeGreaterThan(0);
    expect([...additive].sort()).toEqual([...schema].sort());
    expect(schema).toContain('hold_period_days');
    expect(schema).toContain('auction_closed_at');
  });

  it('LISTING_COLUMNS equals the anonymous listings column grant', async () => {
    const { LISTING_COLUMNS } = await import('@/lib/data');
    const selected = LISTING_COLUMNS.split(',').map((c) => c.trim()).filter(Boolean).sort();
    for (const file of [SCHEMA, ADDITIVE]) {
      const granted = listingsAnonGrant(read(file)).filter((c) => !GRANT_ONLY_COLUMNS.has(c)).sort();
      expect(selected, file).toEqual(granted);
    }
  });
});
