'use client';

import { useEffect, useState } from 'react';
import { gbp2, shortDay } from '@/lib/finance/format';
import type { CustomerCard } from '@/lib/finance/project-finance';
import { BrandIcon } from '../../CrmUi';
import '../../[id]/finance/finance-panel.css';

/**
 * The QuickBooks balance and open invoices for a contact or an organisation, from the synced tables. Finance users only: the API
 * answers 403 to anyone else and the card then renders nothing (not even its heading).
 */
export function QboCard({ kind, id, initial = null }: { kind: 'contact' | 'organisation'; id: string; initial?: CustomerCard | null }) {
  const [card, setCard] = useState<CustomerCard | null>(initial);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (initial) return;
    let live = true;
    void fetch(`/api/admin/finance/customers/${kind}/${id}`, { cache: 'no-store' })
      .then(async (r) => {
        if (!live) return;
        if (r.status === 403 || r.status === 404) return; // not finance (or gone): show nothing
        if (!r.ok) return setFailed(true);
        const d = (await r.json().catch(() => null)) as { card?: CustomerCard } | null;
        if (d?.card) setCard(d.card);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [kind, id, initial]);
  if (!card && !failed) return null;
  return <QboCardView card={card} failed={failed} />;
}

export function QboCardView({ card, failed = false }: { card: CustomerCard | null; failed?: boolean }) {
  return (
    <section className="crmh-card fp-card" aria-labelledby="qbo-card-h">
      <div className="crmh-card__h">
        <h3 id="qbo-card-h">
          <BrandIcon k="coin" size={16} /> QuickBooks
        </h3>
        {card?.customers[0] && (
          <a className="crmh-link crmh-ml" href={card.customers[0].url} target="_blank" rel="noopener noreferrer">
            Open in QuickBooks
          </a>
        )}
      </div>
      <div className="crmh-card__b fp-card__b">
        {failed || !card ? (
          <p className="fp-note">The QuickBooks balance could not be read just now.</p>
        ) : !card.linked ? (
          <p className="fp-note">Not in QuickBooks yet. A customer is added there when their first invoice is pushed.</p>
        ) : (
          <>
            <div>
              <span className="fp-card__bal">{gbp2(card.balance_pence)}</span> <span className="fp-note">balance{card.customers.length > 1 ? ` across ${card.customers.length} QuickBooks customers` : ''}</span>
            </div>
            {card.overdue_pence > 0 && <p className="fp-warn fp-warn--block">{gbp2(card.overdue_pence)} overdue</p>}
            {card.credit_pence > 0 && <p className="fp-note">{gbp2(card.credit_pence)} in unused credit notes.</p>}
            {card.open.length ? (
              <ul aria-label="Open invoices">
                {card.open.map((i) => (
                  <li key={i.qbo_id}>
                    <a className="crmh-link" href={i.url} target="_blank" rel="noopener noreferrer">
                      Invoice {i.number ?? i.qbo_id}
                    </a>
                    <span className="fp-note">{i.party}</span>
                    <span className="fp-note">due {shortDay(i.due_date)}</span>
                    {i.overdue_days > 0 && <span className="fp-badge fp-badge--late">Overdue {i.overdue_days} day{i.overdue_days === 1 ? '' : 's'}</span>}
                    <span className="num">{gbp2(i.balance_pence)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fp-note">No open invoices.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
