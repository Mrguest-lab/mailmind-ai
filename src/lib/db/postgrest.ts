import type { Db, Filter, Query, Row } from "./types.ts";

const PAGE = 1000; // Supabase returns at most 1000 rows per request by default.

const quote = (v: unknown) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** The database said no. */
export class DbError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const likeEscape = (v: string) => v.replace(/[\\%_*]/g, " ");

function condition([, op, value]: Filter, quoted: boolean): string {
  const q = quoted ? quote : String;
  switch (op) {
    case "in":
      return `in.(${(value as unknown[]).map(quote).join(",")})`;
    case "is":
      return `is.${value === null || value === undefined ? "null" : String(value)}`;
    case "not_null":
      return "not.is.null";
    case "ilike":
      return `ilike.${q(`*${likeEscape(String(value))}*`)}`;
    case "overlaps": {
      const list = `{${(value as unknown[]).map(quote).join(",")}}`;
      return `ov.${quoted ? quote(list) : list}`;
    }
    default:
      return `${op}.${q(value)}`;
  }
}

function params(where: Filter[] = [], or: Filter[] = []): URLSearchParams {
  const p = new URLSearchParams();
  for (const f of where) p.append(f[0], condition(f, false));
  if (or.length) p.append("or", `(${or.map((f) => `${f[0]}.${condition(f, true)}`).join(",")})`);
  return p;
}

export class PostgrestDb implements Db {
  private base: string;
  private key: string;

  constructor(url: string, key: string, restPath = "/rest/v1") {
    this.base = url.replace(/\/+$/, "") + restPath;
    this.key = key;
  }

  private async call(method: string, table: string, p: URLSearchParams, body?: unknown, prefer?: string) {
    const headers: Record<string, string> = { apikey: this.key, "content-type": "application/json" };
    // New-style sb_secret_ keys are not JWTs and belong only in the apikey header.
    if (this.key && !this.key.startsWith("sb_")) headers.authorization = `Bearer ${this.key}`;
    if (prefer) headers.prefer = prefer;
    const res = await fetch(`${this.base}/${table}?${p}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      throw new DbError(`Database error ${res.status} on ${table}: ${detail.code ?? ""} ${detail.message ?? ""}`.trim(), res.status);
    }
    return res;
  }

  async select<T>(table: string, query: Query = {}): Promise<T[]> {
    const out: T[] = [];
    const want = query.limit ?? Infinity;
    let offset = query.offset ?? 0;
    while (out.length < want) {
      const size = Math.min(PAGE, want - out.length);
      const p = params(query.where, query.or);
      p.set("select", "*");
      if (query.order?.length) p.set("order", query.order.map(([c, d]) => `${c}.${d}.nullslast`).join(","));
      p.set("limit", String(size));
      p.set("offset", String(offset));
      const rows = (await (await this.call("GET", table, p)).json()) as T[];
      out.push(...rows);
      if (rows.length < size) break;
      offset += rows.length;
    }
    return out;
  }

  async one<T>(table: string, where: Filter[]): Promise<T | null> {
    return (await this.select<T>(table, { where, limit: 1 }))[0] ?? null;
  }

  async count(table: string, where: Filter[]): Promise<number> {
    const p = params(where);
    p.set("select", "*");
    const res = await this.call("HEAD", table, p, undefined, "count=exact");
    return Number(res.headers.get("content-range")?.split("/")[1] ?? 0);
  }

  async insert<T>(table: string, row: Row): Promise<T> {
    const res = await this.call("POST", table, new URLSearchParams(), row, "return=representation");
    return ((await res.json()) as T[])[0];
  }

  async insertIgnore<T>(table: string, rows: Row[], conflict: string): Promise<T[]> {
    if (!rows.length) return [];
    const p = new URLSearchParams({ on_conflict: conflict });
    const res = await this.call("POST", table, p, rows, "return=representation,resolution=ignore-duplicates");
    return (await res.json()) as T[];
  }

  async upsert<T>(table: string, row: Row, conflict: string): Promise<T> {
    const p = new URLSearchParams({ on_conflict: conflict });
    const res = await this.call("POST", table, p, row, "return=representation,resolution=merge-duplicates");
    return ((await res.json()) as T[])[0];
  }

  async update<T>(table: string, where: Filter[], patch: Row): Promise<T[]> {
    if (!where.length) throw new Error("update needs a filter");
    return (await (await this.call("PATCH", table, params(where), patch, "return=representation")).json()) as T[];
  }

  async remove(table: string, where: Filter[]): Promise<void> {
    if (!where.length) throw new Error("remove needs a filter");
    await this.call("DELETE", table, params(where), undefined, "return=minimal");
  }
}
