import { gbp2 } from '@/lib/finance/format';
import { MISMATCH_TEXT, type PanelInvoice } from '@/lib/finance/project-finance';

/** An invoice's status in words (never colour alone), and "Overdue N days" when it is. */
export function StatusBadge({ inv }: { inv: Pick<PanelInvoice, 'status' | 'status_label' | 'overdue_days'> }) {
  return (
    <>
      <span className={`fp-badge fp-badge--${inv.status}`}>{inv.status_label}</span>
      {inv.overdue_days > 0 && <span className="fp-badge fp-badge--late">Overdue {inv.overdue_days} day{inv.overdue_days === 1 ? '' : 's'}</span>}
    </>
  );
}

export function MismatchNote({ inv }: { inv: Pick<PanelInvoice, 'totals_mismatch' | 'gross_pence' | 'vat_pence' | 'qbo_total_pence' | 'qbo_tax_pence'> }) {
  if (!inv.totals_mismatch) return null;
  return (
    <p className="fp-mismatch" role="alert">
      <b>{MISMATCH_TEXT}</b>
      HAP: total {gbp2(inv.gross_pence)}, VAT {gbp2(inv.vat_pence)}. QuickBooks: total {gbp2(inv.qbo_total_pence)}, VAT {gbp2(inv.qbo_tax_pence)}.
    </p>
  );
}
