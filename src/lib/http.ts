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

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Reads, waiting and trying again when the provider is busy. Only for reading: a send must never be repeated. */
export async function readJson<T>(service: string, url: string, headers: Record<string, string>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await requestJson<T>(service, url, { headers });
    } catch (e) {
      // Gmail reports its rate limit as 403. A timeout (status 0) has already used up the time there is.
      const busy = e instanceof ServiceError && e.status !== 0 && (e.transient || (e.status === 403 && /quota|rate limit/i.test(e.message)));
      if (!busy || attempt >= 3) throw e;
      await wait(400 * 2 ** attempt * (1 + Math.random() / 2));
    }
  }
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
