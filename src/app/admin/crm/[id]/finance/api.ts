/** A JSON call to the finance routes: the status, the body, and the route's own error words (never a blank failure). */
export type ApiResult<T = Record<string, unknown>> = { ok: boolean; status: number; data: T & { error?: string; code?: string } };

export async function finApi<T = Record<string, unknown>>(url: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET', body?: unknown): Promise<ApiResult<T>> {
  try {
    const r = await fetch(url, {
      method,
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await r.json().catch(() => ({}))) as ApiResult<T>['data'];
    if (!r.ok && !data.error) data.error = r.status === 403 ? 'You do not have access to this.' : 'That did not work. Try again.';
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'No connection. Check your internet and try again.' } as ApiResult<T>['data'] };
  }
}
