// Minimal subset of the Cloudflare D1 API, so the same code runs on D1 and in tests (node:sqlite).
export interface Stmt {
  bind(...v: unknown[]): Stmt;
  run(): Promise<{ meta: { changes: number } }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
export interface DB {
  prepare(sql: string): Stmt;
}

export async function exec(db: DB, sql: string, ...p: unknown[]): Promise<number> {
  const r = await db.prepare(sql).bind(...p).run();
  return r.meta.changes;
}
export async function one<T = Record<string, unknown>>(db: DB, sql: string, ...p: unknown[]): Promise<T | null> {
  return db.prepare(sql).bind(...p).first<T>();
}
export async function many<T = Record<string, unknown>>(db: DB, sql: string, ...p: unknown[]): Promise<T[]> {
  return (await db.prepare(sql).bind(...p).all<T>()).results;
}
