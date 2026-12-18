/** An outside service said no. `detail` is safe to show and log: it never holds a request URL or header. */
export class ServiceError extends Error {
  status: number;
  code: string;
  constructor(service: string, status: number, code: string, detail: string) {
    super(`${service}: ${detail || `HTTP ${status}`}`.slice(0, 300));
    this.status = status;
    this.code = code;
  }
  /** Worth trying again later: network trouble, rate limits and server faults. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** A message meant for the person using the app. */
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function describe(body: unknown): { code: string; detail: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const e = b.error;
  if (typeof e === "string") return { code: e, detail: String(b.error_description ?? e) };
  if (e && typeof e === "object") {
    const o = e as Record<string, unknown>;
    return { code: String(o.code ?? o.status ?? ""), detail: String(o.message ?? "") };
  }
  return { code: String(b.error_code ?? ""), detail: String(b.description ?? "") };
}

export async function requestJson<T>(service: string, url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ServiceError(service, 0, "network", "could not be reached (network error or timeout)");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const { code, detail } = describe(body);
    throw new ServiceError(service, res.status, code, detail);
  }
  return body as T;
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : "Unknown error").slice(0, 300);

/** Run `fn` over items, at most `size` at a time, keeping order. */
export async function pool<A, B>(items: A[], size: number, fn: (item: A) => Promise<B>): Promise<B[]> {
  const out: B[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}
