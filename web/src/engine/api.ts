/** A refusal from the server. The code is stable, and the screens turn it into words. */
export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly fields?: Record<string, string>,
    readonly details?: Record<string, any>,
  ) {
    super(code);
  }

  /** True when trying the same thing again later may work. */
  get isPassing(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The server's API. Without a connection every call fails with "offline". */
export class Api {
  constructor(
    readonly base = '',
    private readonly fetch: Fetch = (url, init) => globalThis.fetch(url, init),
  ) {}

  async send<T = any>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const isRaw = body instanceof Blob;
    const init: RequestInit = {
      method,
      signal: signal ?? AbortSignal.timeout(isRaw ? 600_000 : 20_000),
      headers:
        body === undefined || isRaw
          ? { 'content-type': 'application/octet-stream' }
          : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : isRaw ? body : JSON.stringify(body),
    };
    const answer = await this.fetch(`${this.base}/api${path}`, init).catch(() => {
      throw new Refusal('offline', 0);
    });
    if (answer.status === 204) return undefined as T;
    const isJson = answer.headers.get('content-type')?.includes('json');
    if (answer.ok) return (isJson ? await answer.json() : await answer.arrayBuffer()) as T;
    const { code = 'server_error', fields, details } = isJson ? await answer.json() : {};
    throw new Refusal(code, answer.status, fields, details);
  }

  get = <T = any>(path: string) => this.send<T>('GET', path);
  post = <T = any>(path: string, body: unknown = {}) => this.send<T>('POST', path, body);
  put = <T = any>(path: string, body: unknown = {}) => this.send<T>('PUT', path, body);
  patch = <T = any>(path: string, body: unknown) => this.send<T>('PATCH', path, body);
  delete = (path: string) => this.send<void>('DELETE', path);
}
