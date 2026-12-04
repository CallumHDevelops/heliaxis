/** The public address Twilio called (it signs this exact URL), rebuilt from the proxy headers. */
export function publicUrl(req: Request): string {
  const u = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || u.host;
  const proto = (req.headers.get('x-forwarded-proto') || u.protocol.replace(':', '') || 'https').split(',')[0].trim();
  return `${proto}://${host}${u.pathname}${u.search}`;
}

export const originOf = (url: string) => new URL(url).origin;

export const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
