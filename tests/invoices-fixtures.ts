import type { BuilderProject, BuilderQuote } from '@/lib/invoices/builder';
import type { InvoiceLine, InvoiceRow } from '@/lib/invoices/types';
import type { QuoteContent, QuoteLine } from '@/lib/quotes/types';

export const line = (id: string, description: string, qty: number, unit_pence: number, vat_rate: number, extra: Partial<QuoteLine> = {}): QuoteLine => ({ id, description, qty, unit_pence, vat_rate, cost_pence: 0, mode: 'manual', markup: 0, ...extra });

export const content = (...lines: QuoteLine[]): QuoteContent => ({ intro: '', terms: '', blocks: [{ id: 'b1', type: 'items', heading: 'Your quote', lines }] });

export const quote = (c: QuoteContent, over: Partial<BuilderQuote> = {}): BuilderQuote => ({ id: 'q1', number: 'Q-1004', title: 'Solar and battery', status: 'accepted', content: c, deposit_pence: null, ...over });

export const project: BuilderProject = { id: 'p1', project_ref: 'HX-0198PVBS', tech_codes: ['BS', 'PV'], install_at: '2026-11-12T08:00:00Z' };

export function row(over: Partial<InvoiceRow> & { lines: InvoiceLine[] }): InvoiceRow {
  const net = over.lines.reduce((a, l) => a + l.net_pence, 0);
  const vat = over.lines.reduce((a, l) => a + l.vat_pence, 0);
  return {
    id: 'i1',
    project_id: 'p1',
    quote_id: 'q1',
    kind: 'deposit',
    status: 'pushed',
    title: null,
    stage_label: null,
    credit_for: null,
    net_pence: net,
    vat_pence: vat,
    gross_pence: net + vat,
    paid_pence: 0,
    issue_date: '2026-11-01',
    due_date: '2026-11-01',
    qbo_invoice_id: null,
    qbo_doc_number: null,
    qbo_sync_token: null,
    qbo_total_pence: null,
    qbo_tax_pence: null,
    totals_mismatch: false,
    push_request_id: null,
    version: 1,
    document_id: null,
    pdf_sha256: null,
    warnings: [],
    created_by: null,
    approved_by: null,
    pushed_by: null,
    pushed_at: null,
    sent_at: null,
    paid_at: null,
    voided_at: null,
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-01T10:00:00Z',
    ...over,
  };
}

export const iline = (id: string, net: number, rate: number, over: Partial<InvoiceLine> = {}): InvoiceLine => ({ id, kind: 'item', description: 'x', qty: 1, unit_pence: net, vat_rate: rate, net_pence: net, vat_pence: Math.round((net * rate) / 100), category: 'deposit', tech_code: null, ...over });
