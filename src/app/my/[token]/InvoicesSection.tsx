import { money } from '@/lib/quotes/types';
import type { Badge, PortalInvoice, PortalInvoicesView } from './invoices-model';
import { dayText, Icon } from './parts';
import './invoices.css';

/**
 * The customer's invoices for this project, in the portal's Payments tab: the project summary (contract value, invoiced,
 * paid, balance), each invoice with its number, dates, amount, paid, balance and status, its PDF to view or download (and
 * its receipt once paid), then the history (voided invoices, replaced versions). Read only: nothing here pays or sends.
 * The PDFs open through the portal's own document route, which checks the document belongs to this customer's project.
 */

/** Pence as "£1,234.56" ("−£200.00" below zero): the quote's own formatter. */
const pence = money;

const BADGE_CLASS: Record<Badge, string> = { Due: 'due', Overdue: 'overdue', 'Part paid': 'part', Paid: 'paid', 'Credit note': 'credit' };

function DocLinks({ token, id, name }: { token: string; id: string; name: string }) {
  const href = `/api/my/${token}/doc/${id}`;
  return (
    <span className="pt-doc-btns">
      <a className="pt-mini" href={href} target="_blank" rel="noreferrer" aria-label={`View ${name}`}>
        <Icon name="view" size={16} />
        <span>View</span>
      </a>
      <a className="pt-mini ghost" href={`${href}?download=1`} aria-label={`Download ${name}`}>
        <Icon name="download" size={16} />
        <span className="pt-hide-sm">Download</span>
      </a>
    </span>
  );
}

function InvoiceItem({ token, inv }: { token: string; inv: PortalInvoice }) {
  return (
    <li className="pt-inv">
      <div className="pt-inv-head">
        <b>{inv.label}</b>
        <span className={`pt-inv-badge ${BADGE_CLASS[inv.badge]}`}>{inv.badge}</span>
      </div>
      <dl className="pt-inv-facts">
        {inv.date && (
          <div>
            <dt>Date</dt>
            <dd>{dayText(inv.date)}</dd>
          </div>
        )}
        {inv.due && (
          <div>
            <dt>Due</dt>
            <dd>{dayText(inv.due)}</dd>
          </div>
        )}
        <div>
          <dt>{inv.credit ? 'Credit' : 'Amount'}</dt>
          <dd>{pence(inv.credit ? -inv.amount_pence : inv.amount_pence)}</dd>
        </div>
        {!inv.credit && (
          <>
            <div>
              <dt>Paid</dt>
              <dd>{pence(inv.paid_pence)}</dd>
            </div>
            <div>
              <dt>Balance</dt>
              <dd className={inv.balance_pence ? 'due' : 'ok'}>{pence(inv.balance_pence)}</dd>
            </div>
          </>
        )}
      </dl>
      {inv.credit && inv.creditFor && <p className="pt-muted pt-inv-note">Corrects invoice {inv.creditFor}.</p>}
      {inv.paidAt && <p className="pt-muted pt-inv-note">Paid on {dayText(inv.paidAt)}.</p>}
      {inv.version > 1 && <p className="pt-muted pt-inv-note">Version {inv.version}: this replaces the earlier version.</p>}
      <div className="pt-inv-docs">
        {inv.docId ? (
          <div className="pt-inv-doc">
            <span>{inv.credit ? 'Credit note PDF' : 'Invoice PDF'}</span>
            <DocLinks token={token} id={inv.docId} name={inv.label} />
          </div>
        ) : (
          <p className="pt-muted pt-inv-note">The PDF is on its way.</p>
        )}
        {inv.receiptId && (
          <div className="pt-inv-doc">
            <span>Receipt</span>
            <DocLinks token={token} id={inv.receiptId} name={`Receipt for ${inv.label}`} />
          </div>
        )}
      </div>
    </li>
  );
}

export function InvoicesSection({ token, view }: { token: string; view: PortalInvoicesView }) {
  const s = view.summary;
  return (
    <section className="pt-card pt-invoices" aria-labelledby="pt-invoices-title">
      <h2 id="pt-invoices-title">Invoices</h2>
      <div className="pt-inv-summary">
        {s.contract_pence != null && (
          <div>
            <small>Contract value</small>
            <b>{pence(s.contract_pence)}</b>
          </div>
        )}
        <div>
          <small>Invoiced to date</small>
          <b>{pence(s.invoiced_pence)}</b>
        </div>
        <div>
          <small>Paid to date</small>
          <b>{pence(s.paid_pence)}</b>
        </div>
        <div>
          <small>Balance remaining</small>
          <b className={s.balance_pence ? 'due' : 'ok'}>{pence(s.balance_pence)}</b>
        </div>
      </div>
      {view.invoices.length ? (
        <ul className="pt-inv-list">
          {view.invoices.map((inv) => (
            <InvoiceItem key={inv.id} token={token} inv={inv} />
          ))}
        </ul>
      ) : (
        <p className="pt-muted">Your invoices will appear here.</p>
      )}
      <p className="pt-muted pt-inv-note">When you pay by bank transfer, please use the invoice number and your project reference as the payment reference.</p>
      {view.history.length > 0 && (
        <details className="pt-inv-history">
          <summary>History</summary>
          <ul>
            {view.history.map((h) => (
              <li key={h.key}>
                <b>{h.label}</b>
                <small>{[h.at ? dayText(h.at) : null, h.note].filter(Boolean).join(' · ')}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
