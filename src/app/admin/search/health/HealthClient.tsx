'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Proposal } from '@/lib/seo/server';
import { withoutBrand } from '@/lib/seo/title';
import { approveAllProposals, approveProposal, dismissMeta, revertChange, runAuditNow, runFreeChecksNow, savePolicy } from './actions';
import type { SeoPolicy } from '@/lib/seo/policy';

/** Run the site audit or the free checks now (admins). Neither spends money. */
export function RunChecks() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const go = async (key: string, fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => {
    setBusy(key);
    const r = await fn();
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: r.message ?? 'Started.' } : { ok: false, text: r.error });
    router.refresh();
  };
  return (
    <div className="sx-row" style={{ flexWrap: 'wrap' }}>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => go('audit', runAuditNow)}>
        {busy === 'audit' ? 'Starting…' : 'Run the site audit now'}
      </button>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} title="Sitemap, orphans, canonicals, schema, crawlers, llms.txt and the index check. Lighthouse is left to the monthly run." onClick={() => go('free', runFreeChecksNow)}>
        {busy === 'free' ? 'Starting…' : 'Run the free checks now'}
      </button>
      {msg && <small className={msg.ok ? 'sx-up' : 'sx-down'}>{msg.text}</small>}
    </div>
  );
}

const TITLE_MAX = 60;
const DESC_MIN = 120;
const DESC_MAX = 158;
const BRAND = ' | Heliaxis';

/** One suggested title and description: edit if you like, then approve (live on the page now) or dismiss. */
export function ProposalCard({ p, canPublish, canDraft }: { p: Proposal; canPublish: boolean; canDraft: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(withoutBrand(p.title));
  const [description, setDescription] = useState(p.description);
  const [busy, setBusy] = useState<'' | 'approve' | 'dismiss'>('');
  const [err, setErr] = useState('');
  const shown = title.trim() + BRAND;
  const edited = title !== withoutBrand(p.title) || description !== p.description;
  const go = async (what: 'approve' | 'dismiss') => {
    setBusy(what);
    setErr('');
    const r = what === 'approve' ? await approveProposal(p.id, { title, description }) : await dismissMeta(p.id);
    setBusy('');
    if (!r.ok) return setErr(r.error);
    router.refresh();
  };
  return (
    <li style={{ display: 'grid', gap: 8, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
      <div>
        <b>{p.path}</b> <small className="sx-note">{p.reason}</small>
      </div>
      <div className="sx-grid2">
        <div>
          <small className="sx-note">Now</small>
          <p style={{ margin: '2px 0' }}>{p.oldTitle || <i>No title</i>}</p>
          <p className="sx-note" style={{ margin: 0 }}>{p.oldDescription || <i>No description</i>}</p>
        </div>
        <div className="sx-form" style={{ gap: 6 }}>
          <small className="sx-note">{edited ? 'Your version' : 'Suggested'}</small>
          {canPublish ? (
            <>
              <label>
                <span>
                  Title <small className={shown.length > TITLE_MAX ? 'sx-down' : 'sx-note'}>{shown.length}/{TITLE_MAX} with “{BRAND.trim()}”</small>
                </span>
                <input className="crm-input" value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label>
                <span>
                  Description <small className={description.length < DESC_MIN || description.length > DESC_MAX ? 'sx-down' : 'sx-note'}>{description.length} ({DESC_MIN} to {DESC_MAX})</small>
                </span>
                <textarea className="crm-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
            </>
          ) : (
            <>
              <p style={{ margin: 0 }}>{shown}</p>
              <p className="sx-note" style={{ margin: 0 }}>{p.description}</p>
            </>
          )}
        </div>
      </div>
      {err && <small className="sx-down">{err}</small>}
      {(canPublish || canDraft) && (
        <div className="sx-row">
          {canPublish && (
            <button type="button" className="crm-btn crm-btn--solar crm-btn--small" disabled={!!busy || !title.trim() || !description.trim()} onClick={() => void go('approve')}>
              {busy === 'approve' ? 'Publishing…' : 'Approve change'}
            </button>
          )}
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" disabled={!!busy} onClick={() => void go('dismiss')}>
            {busy === 'dismiss' ? 'Dismissing…' : 'Dismiss'}
          </button>
          {edited && canPublish && (
            <button
              type="button"
              className="crm-link"
              disabled={!!busy}
              onClick={() => {
                setTitle(withoutBrand(p.title));
                setDescription(p.description);
              }}
            >
              Back to the suggestion
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** "Approve all": the mass update. Everything waiting that is allowed goes live at once; each one can be put back. */
export function ApproveAll({ count }: { count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (count < 2) return null;
  return (
    <div className="sx-row" style={{ margin: '8px 0' }}>
      <button
        type="button"
        className="crm-btn crm-btn--solar crm-btn--small"
        disabled={busy}
        onClick={async () => {
          if (!window.confirm(`Put all ${count} suggested titles and descriptions live now? Each keeps what was there before, so it can be put back.`)) return;
          setBusy(true);
          const r = await approveAllProposals();
          setBusy(false);
          setMsg(r.ok ? (r.message ?? 'Done.') : r.error);
          router.refresh();
        }}
      >
        {busy ? 'Publishing…' : `Approve all ${count}`}
      </button>
      {msg && <small className="sx-note">{msg}</small>}
    </div>
  );
}

/** A change that is live: what it was before, and one click to put it back. */
export function AppliedRow({ id, path, title, oldTitle, by, auto, canPublish }: { id: string; path: string; title: string; oldTitle: string; by: string; auto: boolean; canPublish: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <li style={{ display: 'grid', gap: 4, padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
      <div>
        <b>{path}</b> <small className="sx-note">{auto ? 'Applied automatically' : `Approved by ${by}`}</small>
      </div>
      <small className="sx-note">Was: {oldTitle || <i>no title</i>}</small>
      <small>Now: {title}</small>
      {err && <small className="sx-down">{err}</small>}
      {canPublish && (
        <div>
          <button
            type="button"
            className="crm-btn crm-btn--ghost crm-btn--small"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await revertChange(id);
              setBusy(false);
              if (!r.ok) return setErr(r.error);
              router.refresh();
            }}
          >
            {busy ? 'Putting back…' : 'Put it back'}
          </button>
        </div>
      )}
    </li>
  );
}

const MODES: [SeoPolicy['mode'], string, string][] = [
  ['review', 'A person approves every change', 'Nothing goes live until a reviewer approves it. The default.'],
  ['auto_after_hold', 'Automatic after a few days', 'Each suggestion goes live by itself after the hold, unless someone dismisses it first. Reviewers are told what went live.'],
  ['auto_now', 'Automatic straight away', 'Each suggestion goes live as soon as it is written. Reviewers are told, and any change can be put back.'],
];

/** How suggestions reach the website, who reviews them, and what is never changed automatically. */
export function PolicyCard({ policy, people, canPublish }: { policy: SeoPolicy; people: { id: string; name: string }[]; canPublish: boolean }) {
  const router = useRouter();
  const [p, setP] = useState(policy);
  const [paths, setPaths] = useState(policy.protectedPaths.join('\n'));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const toggle = (id: string) => setP((x) => ({ ...x, reviewerIds: x.reviewerIds.includes(id) ? x.reviewerIds.filter((y) => y !== id) : [...x.reviewerIds, id] }));
  return (
    <section className="sx-card" id="policy">
      <h2>How changes reach the website</h2>
      <p className="sx-note">Every Monday the audit writes new titles and descriptions for pages that need them. Choose whether they wait for a person, or go live by themselves with a safety net: every change keeps what was there before and can be put back in one click, and the reviewers get a weekly email saying what changed.</p>
      <div className="sx-form" style={{ gap: 10 }}>
        {MODES.map(([k, label, help]) => (
          <label key={k} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 8, alignItems: 'start' }}>
            <input type="radio" name="seo-mode" checked={p.mode === k} disabled={!canPublish} onChange={() => setP({ ...p, mode: k })} />
            <span>
              <b>{label}</b>
              <br />
              <small className="sx-note">{help}</small>
            </span>
          </label>
        ))}
        {p.mode === 'auto_after_hold' && (
          <label>
            <span>Hold (days)</span>
            <input className="crm-input" type="number" min={1} max={14} value={p.holdDays} disabled={!canPublish} onChange={(e) => setP({ ...p, holdDays: Number(e.target.value) })} />
          </label>
        )}
        <label>
          <span>Most changes made automatically in a week</span>
          <input className="crm-input" type="number" min={1} max={50} value={p.maxPerWeek} disabled={!canPublish} onChange={(e) => setP({ ...p, maxPerWeek: Number(e.target.value) })} />
        </label>
        <label>
          <span>Suggestions written each week</span>
          <input className="crm-input" type="number" min={1} max={60} value={p.draftsPerWeek} disabled={!canPublish} onChange={(e) => setP({ ...p, draftsPerWeek: Number(e.target.value) })} />
        </label>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>Reviewers (told every week; with none picked, every admin is)</legend>
          {people.map((x) => (
            <label key={x.id} style={{ display: 'inline-flex', gap: 6, marginRight: 14 }}>
              <input type="checkbox" checked={p.reviewerIds.includes(x.id)} disabled={!canPublish} onChange={() => toggle(x.id)} /> {x.name}
            </label>
          ))}
        </fieldset>
        <label>
          <span>Pages never changed automatically (one per line; the home page is always on the list)</span>
          <textarea className="crm-input" rows={3} value={paths} disabled={!canPublish} onChange={(e) => setPaths(e.target.value)} />
        </label>
        {canPublish && (
          <div className="sx-row">
            <button
              type="button"
              className="crm-btn crm-btn--solar crm-btn--small"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const r = await savePolicy({ ...p, protectedPaths: paths.split('\n').map((x) => x.trim()).filter(Boolean) });
                setBusy(false);
                setMsg(r.ok ? 'Saved.' : r.error);
                router.refresh();
              }}
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            {msg && <small className="sx-note">{msg}</small>}
          </div>
        )}
      </div>
    </section>
  );
}
