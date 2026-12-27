import { Pool } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { SCHEMA_SQL } from "./schema";

type Row = Record<string, unknown>;
export interface Queryable {
  query<T = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Queryable {
  /** Runs fn in one transaction: commits on return, rolls back on throw. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
}

function postgres(url: string): Db {
  // pg already verifies certificates for "require"; naming it explicitly keeps that in future versions.
  const pool = new Pool({ connectionString: url.replace("sslmode=require", "sslmode=verify-full"), max: 5 });
  return {
    query: (sql, params) => pool.query(sql, params) as never,
    exec: async (sql) => void (await pool.query(sql)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client as unknown as Queryable);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

/** Real Postgres compiled to WASM, so local dev and tests need no database server. */
async function pglite(dir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite: PGlite = new PGlite(dir);
  const db: Db = {
    query: (sql, params) => lite.query(sql, params) as never,
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (fn) => lite.transaction((t) => fn(t as unknown as Queryable)) as never,
  };
  await db.exec(SCHEMA_SQL);
  const { seedCatalogue } = await import("./seed");
  await seedCatalogue(db);
  return db;
}

const globals = globalThis as unknown as { twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  return (globals.twiggyDb ??= (async () => {
    if (process.env.DATABASE_URL) return postgres(process.env.DATABASE_URL);
    if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
    return pglite(process.env.VITEST || process.env.PGLITE_IN_MEMORY ? undefined : ".pglite");
  })());
}
