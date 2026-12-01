import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { parseKv, toKv } from '@/lib/kv-json';

/**
 * How suggested titles and descriptions get onto the website (the weekly SEO round, src/lib/seo/server.ts):
 *  - review: nothing changes until the reviewer approves it (the default);
 *  - auto_after_hold: each suggestion is applied automatically after a few days unless someone dismisses it first;
 *  - auto_now: applied as soon as it is written.
 * Whatever the mode, an automatic change is only made to a page that is not protected, that passes the same length checks as an
 * approved one, and within the weekly limit; it keeps what was there before so it can be reverted in one click, and the
 * reviewer is told every week what changed.
 */
const KEY = 'seo-policy';

export type SeoMode = 'review' | 'auto_after_hold' | 'auto_now';
export type SeoPolicy = {
  mode: SeoMode;
  /** Days a suggestion waits before it is applied, in auto_after_hold. */
  holdDays: number;
  /** The most changes made automatically in a week. */
  maxPerWeek: number;
  /** Who is told about every change and reviews the rest (profile ids). */
  reviewerIds: string[];
  /** Pages never changed automatically (the home page by default). */
  protectedPaths: string[];
  /** How many suggestions are written each week. */
  draftsPerWeek: number;
};

export const DEFAULT_POLICY: SeoPolicy = { mode: 'review', holdDays: 3, maxPerWeek: 10, reviewerIds: [], protectedPaths: ['/'], draftsPerWeek: 24 };

const int = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export function cleanPolicy(b: Partial<Record<keyof SeoPolicy, unknown>>): SeoPolicy {
  const d = DEFAULT_POLICY;
  const paths = (Array.isArray(b.protectedPaths) ? b.protectedPaths : d.protectedPaths)
    .map((p) => String(p).trim())
    .filter((p) => p.startsWith('/'))
    .map((p) => (p.length > 1 ? p.replace(/\/$/, '') : p))
    .slice(0, 50);
  return {
    mode: b.mode === 'auto_now' || b.mode === 'auto_after_hold' ? b.mode : 'review',
    holdDays: int(b.holdDays, 1, 14, d.holdDays),
    maxPerWeek: int(b.maxPerWeek, 1, 50, d.maxPerWeek),
    reviewerIds: (Array.isArray(b.reviewerIds) ? b.reviewerIds : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10),
    protectedPaths: [...new Set(paths.includes('/') ? paths : ['/', ...paths])],
    draftsPerWeek: int(b.draftsPerWeek, 1, 60, d.draftsPerWeek),
  };
}

export async function readPolicy(db = createAdminClient()): Promise<SeoPolicy> {
  try {
    const { data } = await db.from('cms_kv').select('value').eq('key', KEY).maybeSingle();
    return cleanPolicy(parseKv<Partial<SeoPolicy>>(data?.value));
  } catch {
    return DEFAULT_POLICY;
  }
}

export async function writePolicy(p: SeoPolicy, db = createAdminClient()) {
  const { error } = await db.from('cms_kv').upsert({ key: KEY, value: toKv(p), updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** When a suggestion made now is applied by itself (null in review mode). */
export function autoApplyAt(p: SeoPolicy, now = new Date()): string | null {
  if (p.mode === 'auto_now') return now.toISOString();
  if (p.mode === 'auto_after_hold') return new Date(now.getTime() + p.holdDays * 86_400_000).toISOString();
  return null;
}

/** A page the policy lets happen automatically: not protected (a protected path also protects what is under it). */
export const isProtected = (p: SeoPolicy, path: string) => p.protectedPaths.some((x) => x === path || (x !== '/' && path.startsWith(`${x}/`)));
