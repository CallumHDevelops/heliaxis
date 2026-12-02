'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useLiveRefresh } from '@/lib/use-live-refresh';
import type { InboxData } from '@/lib/social/inbox-list';
import { ago, PLATFORM_LABEL, SEVERITY_LABEL, STATUS_LABEL, TYPE_LABEL } from '../labels';

const FILTERS = [
  { key: 'open', label: 'To do' },
  { key: 'critical', label: 'Critical and High' },
  { key: 'quotes', label: 'Quote requests' },
  { key: 'done', label: 'Done' },
  { key: 'ignored', label: 'Ignored by the AI' },
] as const;

export function SocialList() {
  return (
    <Suspense fallback={<p className="sm-sub">Loading…</p>}>
      <List />
    </Suspense>
  );
}

function List() {
  const params = useSearchParams();
  const path = usePathname() || '';
  const view = FILTERS.some((f) => f.key === params.get('view')) ? (params.get('view') as (typeof FILTERS)[number]['key']) : 'open';
  const openId = /\/review\/([^/?#]+)/.exec(path)?.[1] ?? '';
  const [data, setData] = useState<InboxData | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/social/inbox?view=${view}`, { cache: 'no-store' });
      if (!r.ok) throw new Error('Could not load the inbox');
      setData((await r.json()) as InboxData);
      setError('');
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the inbox');
      return false;
    }
  }, [view]);
  // Live: every 30 seconds, and again at once after you act on a comment (the path changes) or change the filter.
  const { reload } = useLiveRefresh(load, 30_000);
  useEffect(() => {
    void reload();
  }, [path, reload]);

  const safety = new Set(data?.safetyIds ?? []);
  return (
    <>
      <header className="sm-head sm-head--list">
        <h1>Social monitoring</h1>
        <span className="sm-headlinks">
          <Link href="/admin/social/insights" className="sm-btn">
            Insights
          </Link>
          <Link href="/admin/social/competitors" className="sm-btn">
            Competitors
          </Link>
          <Link href="/admin/social/costs" className="sm-btn">
            Costs and savings
          </Link>
        </span>
      </header>
      {data?.conn && (
        <p className="sm-sub sm-conn">
          {data.conn.lastIngest ? `Last comment delivery from Meta: ${ago(data.conn.lastIngest)}.` : 'No comment has reached Heliaxis from Meta yet: check the webhook to-do.'}
          {data.conn.lastRejected ? ` A delivery was rejected ${ago(data.conn.lastRejected)} (signature check failed: check META_APP_SECRET).` : ''}
          {data.conn.statuses.filter((c) => c.status !== 'green').map((c) => ` ${PLATFORM_LABEL[c.source] ?? c.source}: ${c.status}${c.last_error ? ` (${c.last_error})` : ''}.`)}
        </p>
      )}
      <nav className="sm-tabs" aria-label="Filter">
        {FILTERS.map((f) => (
          <Link key={f.key} href={f.key === 'open' ? '/admin/social' : `/admin/social?view=${f.key}`} className={view === f.key ? 'sm-tab on' : 'sm-tab'}>
            {f.label}
            {f.key !== 'done' && f.key !== 'ignored' && data && <span>{data.counts[f.key]}</span>}
          </Link>
        ))}
      </nav>
      {error && <p className="sm-empty">{error}</p>}
      {data && !data.ready ? (
        <p className="sm-empty">Social monitoring isn&apos;t set up in the database yet. Ask an admin to finish the setup.</p>
      ) : !data ? (
        <p className="sm-sub">Loading…</p>
      ) : data.rows.length === 0 ? (
        <p className="sm-empty">{view === 'done' ? 'Nothing finished yet.' : view === 'ignored' ? 'Nothing has been ignored.' : 'Nothing waiting. New comments and reviews will appear here, and you will be notified of anything risky.'}</p>
      ) : (
        <ul className="sm-list">
          {data.rows.map((r) => (
            <li key={r.id}>
              <Link href={`/admin/social/review/${r.id}${view === 'open' ? '' : `?view=${view}`}`} className={`sm-row is-${r.severity ?? 'medium'}${r.id === openId ? ' is-open' : ''}`}>
                <span className={`sm-sev is-${r.severity ?? 'medium'}`}>{SEVERITY_LABEL[r.severity ?? 'medium']}</span>
                <span className="sm-main">
                  <b>{r.text.replace(/\s+/g, ' ').slice(0, 160) || '(no text)'}</b>
                  <small>
                    {PLATFORM_LABEL[r.platform] ?? r.platform} {r.kind === 'review' ? 'review' : r.kind === 'reply' ? 'reply' : 'comment'}
                    {r.author_display_name ? ` · ${r.author_display_name}` : ''} · {ago(r.created_at)}
                    {r.removed_at_source ? ' · removed at source' : ''}
                  </small>
                </span>
                {safety.has(r.id) && <span className="sm-tag is-safety">Safety</span>}
                {r.comment_type && <span className="sm-tag">{TYPE_LABEL[r.comment_type]}</span>}
                {view === 'done' && <span className="sm-tag">{STATUS_LABEL[r.status]}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
