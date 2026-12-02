/**
 * Drafts Metis writes from finance data (payment chasers) carry the amount still owed, so they are only shown to people with
 * the Finance portal. Pure helpers, shared by the drafts list and Metis's get_customer.
 */

/** assistant_drafts.purpose for a payment chaser (supabase/metis-finance-drafts.sql). */
export const FINANCE_DRAFT = 'finance_chaser';

export const isFinanceDraft = (d: { purpose?: unknown }) => d.purpose === FINANCE_DRAFT;

/** The drafts this person may see: finance drafts only with Finance access. */
export function visibleDrafts<T extends { purpose?: unknown }>(drafts: T[], mayFinance: boolean): T[] {
  return mayFinance ? drafts : drafts.filter((d) => !isFinanceDraft(d));
}
