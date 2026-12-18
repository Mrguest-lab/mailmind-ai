export type Op = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "in" | "is" | "not_null" | "ilike" | "overlaps";
export type Filter = [column: string, op: Op, value?: unknown];

export interface Query {
  where?: Filter[];
  /** At least one of these must match, in addition to every `where`. */
  or?: Filter[];
  order?: [column: string, dir: "asc" | "desc"][];
  limit?: number;
  offset?: number;
}

export type Row = Record<string, unknown>;

/** The few operations the app needs. PostgREST (Supabase) in production, memory in demo and tests. */
export interface Db {
  select<T>(table: string, query?: Query): Promise<T[]>;
  one<T>(table: string, where: Filter[]): Promise<T | null>;
  count(table: string, where: Filter[]): Promise<number>;
  insert<T>(table: string, row: Row): Promise<T>;
  /** Inserts rows, silently leaving out those that collide on `conflict`. Returns only the inserted ones. */
  insertIgnore<T>(table: string, rows: Row[], conflict: string): Promise<T[]>;
  upsert<T>(table: string, row: Row, conflict: string): Promise<T>;
  update<T>(table: string, where: Filter[], patch: Row): Promise<T[]>;
  remove(table: string, where: Filter[]): Promise<void>;
}
