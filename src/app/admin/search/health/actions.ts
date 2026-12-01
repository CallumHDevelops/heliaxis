'use server';

import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireSearch } from '@/lib/search/server';
import { clearAction } from '@/lib/search/inbox';
import { applyProposal, dismissProposal, readProposals, revertProposal, runWeekly } from '@/lib/seo/server';
import { cleanPolicy, isProtected, readPolicy, writePolicy, type SeoPolicy } from '@/lib/seo/policy';
import { setAuditStatus } from '@/lib/seo/serp';
import { runHealthChecks, runIndexChecks } from '@/lib/search/health/server';

type Result = { ok: true; message?: string } | { ok: false; error: string };
const fail = (e: unknown): Result => ({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong' });

/** Approve a suggested title and description (as suggested, or as edited here): it goes live on the page now. */
export async function approveProposal(id: string, edits: { title?: string; description?: string } = {}): Promise<Result> {
  try {
    const s = await requireSearch('publish');
    const db = createAdminClient();
    const p = (await readProposals(db)).find((x) => x.id === id);
    const r = await applyProposal(id, s.name, edits, db);
    if (!r.ok) return { ok: false, error: r.error };
    if (p) await clearAction('meta', `meta:${p.path}`, db);
    revalidatePath('/admin/search/health');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function dismissMeta(id: string): Promise<Result> {
  try {
    await requireSearch('draft');
    const db = createAdminClient();
    const p = (await readProposals(db)).find((x) => x.id === id);
    await dismissProposal(id, db);
    if (p) await clearAction('meta', `meta:${p.path}`, db);
    revalidatePath('/admin/search/health');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** The free checks now (sitemap, orphans, canonicals, schema, crawlers, llms.txt) and the index check; no paid Lighthouse runs. */
export async function runFreeChecksNow(): Promise<Result> {
  try {
    await requireSearch('spend');
    after(async () => {
      const db = createAdminClient();
      await runHealthChecks(db, { force: true, lighthouse: false }).catch(() => null);
      await runIndexChecks(db).catch(() => null);
      revalidatePath('/admin/search/health');
    });
    return { ok: true, message: 'Running: refresh in a minute or two.' };
  } catch (e) {
    return fail(e);
  }
}

/** The weekly site audit and its meta proposals now (a minute or two). */
export async function runAuditNow(): Promise<Result> {
  try {
    await requireSearch('spend');
    const startedAt = new Date().toISOString();
    await setAuditStatus({ step: 'running', startedAt, updatedAt: startedAt });
    after(async () => {
      try {
        await runWeekly();
        await setAuditStatus({ step: 'done', startedAt, updatedAt: new Date().toISOString() });
      } catch (e) {
        await setAuditStatus({ step: 'failed', startedAt, updatedAt: new Date().toISOString(), message: e instanceof Error ? e.message : 'Failed' }).catch(() => null);
      }
      revalidatePath('/admin/search/health');
    });
    return { ok: true, message: 'The audit is running: refresh in a minute or two.' };
  } catch (e) {
    return fail(e);
  }
}


/** Every waiting suggestion that is allowed (not a protected page, passing the length checks) goes live now: the mass update. */
export async function approveAllProposals(): Promise<Result> {
  try {
    const s = await requireSearch('publish');
    const db = createAdminClient();
    const policy = await readPolicy(db);
    let done = 0;
    let skipped = 0;
    for (const p of (await readProposals(db)).filter((x) => x.status === 'proposed')) {
      if (isProtected(policy, p.path)) {
        skipped++;
        continue;
      }
      const r = await applyProposal(p.id, s.name, {}, db);
      if (r.ok) {
        done++;
        await clearAction('meta', `meta:${p.path}`, db);
      } else skipped++;
    }
    revalidatePath('/admin/search/health');
    return { ok: true, message: `${done} change${done === 1 ? '' : 's'} went live${skipped ? `; ${skipped} left for you to look at (protected pages or wording that needs a fix)` : ''}.` };
  } catch (e) {
    return fail(e);
  }
}

/** Put a live change back as it was. */
export async function revertChange(id: string): Promise<Result> {
  try {
    const s = await requireSearch('publish');
    const r = await revertProposal(id, s.name);
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath('/admin/search/health');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** How suggestions reach the website (review, or automatically), who reviews them and which pages are never touched. */
export async function savePolicy(input: Partial<Record<keyof SeoPolicy, unknown>>): Promise<Result> {
  try {
    await requireSearch('publish');
    await writePolicy(cleanPolicy(input));
    revalidatePath('/admin/search/health');
    return { ok: true, message: 'Saved.' };
  } catch (e) {
    return fail(e);
  }
}
