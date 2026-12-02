'use client';

import { useState } from 'react';
import type { QboMappings } from '@/lib/qbo/mapping-types';
import type { MapKind, QboChoice, QboChoices } from '@/lib/qbo/mappings';
import '../../../crm/crm.css';

export type MapSection = {
  kind: MapKind;
  title: string;
  intro: string;
  keyHeading: string;
  choiceHeading: string;
  rows: { key: string; label: string }[];
  /** Tax: an unmapped row blocks pushing invoices, so it is shown as a problem, not just "not set". */
  required: boolean;
};

const rowId = (kind: MapKind, key: string) => `${kind}:${key}`;

/**
 * One table per map, each row a dropdown filled from QuickBooks. A change saves that row at once (the server checks the
 * id against QuickBooks first). Without choices (QuickBooks not connected or not readable) the current mappings are shown
 * read-only and nothing can be changed.
 */
export function MappingTables({ sections, initial, choices }: { sections: MapSection[]; initial: QboMappings; choices: QboChoices | null }) {
  const [maps, setMaps] = useState<QboMappings>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Record<string, { tone: 'good' | 'bad'; text: string }>>({});

  const unmappedTax = sections.find((s) => s.kind === 'tax')?.rows.filter((r) => !maps.tax[r.key]) ?? [];

  async function choose(kind: MapKind, key: string, qboId: string) {
    const id = rowId(kind, key);
    setBusy(id);
    setMsg((m) => ({ ...m, [id]: { tone: 'good', text: '' } }));
    try {
      const r = await fetch('/api/qbo/mappings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, key, qboId: qboId || null }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string; mappings?: QboMappings };
      if (!r.ok || !d.mappings) setMsg((m) => ({ ...m, [id]: { tone: 'bad', text: d.error || 'Not saved. Try again.' } }));
      else {
        setMaps(d.mappings);
        setMsg((m) => ({ ...m, [id]: { tone: 'good', text: qboId ? 'Saved' : 'Cleared' } }));
      }
    } catch {
      setMsg((m) => ({ ...m, [id]: { tone: 'bad', text: 'Could not reach the server. Not saved.' } }));
    }
    setBusy(null);
  }

  return (
    <>
      {unmappedTax.length > 0 && (
        <p className="qb-note is-bad" role="alert">
          Not mapped: VAT {unmappedTax.map((r) => r.label).join(', ')}. Pushing an invoice with a line at {unmappedTax.length === 1 ? 'this rate' : 'these rates'} is blocked until {unmappedTax.length === 1 ? 'it is' : 'they are'} mapped.
        </p>
      )}
      {sections.map((s) => {
        const options: QboChoice[] = choices ? choices[s.kind] : [];
        return (
          <section key={s.kind} className="qb-card" aria-labelledby={`qm-${s.kind}`}>
            <h2 id={`qm-${s.kind}`}>{s.title}</h2>
            <p className="qb-small qm-intro">{s.intro}</p>
            {choices && options.length === 0 && <p className="qb-note is-warn">QuickBooks returned no active {s.kind === 'tax' ? 'tax codes' : s.kind === 'item' ? 'Service or Non-inventory items' : 'classes'}. Add them in QuickBooks, then reload this page.</p>}
            <div className="qb-scroll">
              <table className="qm-table">
                <thead><tr><th scope="col">{s.keyHeading}</th><th scope="col">{s.choiceHeading}</th><th scope="col"><span className="qm-sr">Status</span></th></tr></thead>
                <tbody>
                  {s.rows.map((r) => {
                    const id = rowId(s.kind, r.key);
                    const cur = maps[s.kind][r.key] ?? null;
                    const known = cur ? options.some((o) => o.id === cur.id) : true;
                    const m = msg[id];
                    return (
                      <tr key={r.key} className={!cur && s.required ? 'is-missing' : undefined}>
                        <th scope="row">{r.label}</th>
                        <td>
                          {choices ? (
                            <select className="crm-input qm-select" aria-label={`${s.choiceHeading} for ${r.label}`} disabled={busy !== null} value={cur?.id ?? ''} onChange={(e) => choose(s.kind, r.key, e.target.value)}>
                              <option value="">{s.required ? 'Not mapped (pushing is blocked)' : 'Not mapped'}</option>
                              {cur && !known && <option value={cur.id}>{cur.name ?? cur.id} (not found in QuickBooks)</option>}
                              {options.map((o) => <option key={o.id} value={o.id}>{o.name}{o.detail ? ` · ${o.detail}` : ''}</option>)}
                            </select>
                          ) : (
                            <span>{cur ? (cur.name ?? `QuickBooks id ${cur.id}`) : 'Not mapped'}</span>
                          )}
                        </td>
                        <td className="qm-status">
                          {busy === id ? <span>Saving…</span> : m?.text ? <span className={`qm-msg is-${m.tone}`} role={m.tone === 'bad' ? 'alert' : 'status'}>{m.text}</span> : !cur ? <span className={s.required ? 'qm-msg is-bad' : 'qm-msg'}>{s.required ? 'Unmapped: push blocked' : 'Not set'}</span> : cur && !known && choices ? <span className="qm-msg is-bad">Check: not active in QuickBooks</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
