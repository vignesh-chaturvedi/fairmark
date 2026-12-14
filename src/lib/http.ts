/**
 * Small fetch wrapper: per-host spacing (a crude rate limiter), timeouts and
 * retries with backoff on 429/5xx. No dependencies, works in Next.js and Node.
 */

const nextSlot = new Map<string, number>();

async function waitForSlot(host: string, spacingMs: number): Promise<void> {
  if (spacingMs <= 0) return;
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, slot + spacingMs);
  const delay = slot - now;
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));
}

/** When the next spaced request to this host may start (epoch ms, never in the past). */
export function nextFreeAt(host: string): number {
  return Math.max(Date.now(), nextSlot.get(host) ?? 0);
}

/** Keep spaced requests off a host for a while, e.g. after it rate-limited us. */
export function holdHost(host: string, ms: number): void {
  nextSlot.set(host, Math.max(nextSlot.get(host) ?? 0, Date.now() + ms));
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    public readonly body: string,
  ) {
    super(`HTTP ${status} for ${redact(url)}: ${body.slice(0, 200)}`);
  }
}

/** Never let an API key that sneaks into a URL reach logs. */
export function redact(url: string): string {
  return url.replace(/(x_cg_(?:pro|demo)_api_key=)[^&]+/gi, "$1***");
}

export interface FetchJsonOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  spacingMs?: number;
  retries?: number;
  timeoutMs?: number;
}

export async function fetchJson<T>(url: string, opts: FetchJsonOptions = {}): Promise<T> {
  const { method = "GET", headers = {}, body, spacingMs = 0, retries = 6, timeoutMs = 20_000 } = opts;
  const host = new URL(url).host;
  let attempt = 0;

  for (;;) {
    await waitForSlot(host, spacingMs);
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          accept: "application/json",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (attempt >= retries) throw err;
      await backoff(attempt++);
      continue;
    }

    if (res.ok) return (await res.json()) as T;

    const text = await res.text().catch(() => "");
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= retries) throw new HttpError(res.status, url, text);

    const retryAfter = Number(res.headers.get("retry-after"));
    if (Number.isFinite(retryAfter) && retryAfter > 0) await backoff(attempt++, retryAfter * 1000);
    // Public rate limits reset per minute: back off long enough to outlast the window.
    else if (res.status === 429) await backoff(attempt++, Math.min(65_000, 8_000 * 2 ** attempt));
    else await backoff(attempt++);
  }
}

function backoff(attempt: number, explicitMs?: number): Promise<void> {
  const ms = explicitMs ?? Math.min(30_000, 1_500 * 2 ** attempt) + Math.random() * 500;
  return new Promise((r) => setTimeout(r, ms));
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
