import Link from 'next/link';
import { BUCKETS, BUCKET_LABEL, type Bucket } from '@/lib/vfd/metrics';
import type { Forecast } from '@/lib/vfd/forecast';
import { gbp, gbp2, shortDay, trend, updatedLabel } from '@/lib/finance/format';
import { RefreshButton } from './RefreshButton';

/** The pieces the Finance tabs share. Server components: no client code except the Refresh button. */

export function Freshness({ at, staleAfterHours, label = 'QuickBooks data' }: { at: string | null; staleAfterHours: number; label?: string }) {
  const u = updatedLabel(at, staleAfterHours);
  return (
    <p className={`fn-fresh${u.stale ? ' is-stale' : ''}`}>
      <span>{label}: {u.stale ? '⚠ ' : ''}{u.text}</span>
      <RefreshButton />
    </p>
  );
}

export function Tile({ label, value, sub, href, change, tone, title }: { label: string; value: string; sub?: string; href?: string; change?: number | null; tone?: 'red' | 'amber'; title?: string }) {
  const t = trend(change ?? null);
  const inner = (
    <>
      <span>{label}</span>
      <b>{value}</b>
      {t.word !== 'none' && <em className={`fn-trend is-${t.word}`}>{t.arrow} {t.word === 'up' ? 'up' : t.word === 'down' ? 'down' : 'no change'} {t.word === 'flat' ? '' : t.text}</em>}
      {sub && <small>{sub}</small>}
    </>
  );
  const cls = `fn-tile${tone ? ` is-${tone}` : ''}`;
  return href ? <Link href={href} className={cls} title={title}>{inner}</Link> : <div className={cls} title={title}>{inner}</div>;
}

export function Unavailable({ what, needs }: { what: string; needs: string }) {
  return (
    <section className="fn-card" aria-label={what}>
      <h2>{what}</h2>
      <p className="fn-empty"><b>Not available yet.</b> {needs}</p>
    </section>
  );
}

/** A stacked bar of money by age: current, 1–30, 31–60, 61–90, 90+. Each segment has its words and figure, so colour is never the only cue. */
export function AgeingBar({ buckets, total, label }: { buckets: Record<Bucket, number>; total: number; label: string }) {
  if (total <= 0) return <p className="fn-empty">Nothing outstanding.</p>;
  return (
    <figure className="fn-ageing" aria-label={label}>
      <div className="fn-ageing__bar" role="img" aria-label={BUCKETS.map((b) => `${BUCKET_LABEL[b]} ${gbp(buckets[b])}`).join(', ')}>
        {BUCKETS.map((b) => buckets[b] > 0 && <i key={b} className={`b-${b}`} style={{ width: `${(buckets[b] / total) * 100}%` }} />)}
      </div>
      <ul>
        {BUCKETS.map((b) => (
          <li key={b} className={`b-${b}`}><i /> {BUCKET_LABEL[b]} <b>{gbp(buckets[b])}</b></li>
        ))}
      </ul>
    </figure>
  );
}

/**
 * 13 weeks of money in (up) and money out (down) as bars, the closing balance as a line, and the minimum balance as a dashed line.
 * `compare` draws a second closing-balance line (a scenario). Every number is also in the table behind "View as table".
 */
export function ForecastChart({ forecast, compare, compact }: { forecast: Forecast; compare?: Forecast | null; compact?: boolean }) {
  const W = 760;
  const H = compact ? 200 : 280;
  const pad = { l: 56, r: 10, t: 12, b: 26 };
  const weeks = forecast.weeks;
  const all = [...weeks.flatMap((w) => [w.closing, w.in_, -w.out, 0]), ...(compare?.weeks.map((w) => w.closing) ?? []), forecast.minimum_balance_pence];
  const max = Math.max(...all);
  const min = Math.min(...all);
  const span = max - min || 1;
  const x = (i: number) => pad.l + ((i + 0.5) / weeks.length) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);
  const bw = ((W - pad.l - pad.r) / weeks.length) * 0.5;
  const line = (f: Forecast) => f.weeks.map((w, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(w.closing).toFixed(1)}`).join(' ');
  const ticks = [min, min + span / 2, max];
  const low = forecast.low_point;
  return (
    <figure className="fn-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`13 week cash forecast. Lowest closing balance ${gbp(low.closing)} in week ${low.week}, starting ${shortDay(low.from)}.`}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="axis">{gbp(t)}</text>
          </g>
        ))}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="zero" />
        {weeks.map((w, i) => (
          <g key={w.index}>
            <rect x={x(i) - bw / 2} y={y(w.in_)} width={bw} height={Math.max(0, y(0) - y(w.in_))} className="in"><title>{`Week ${w.index} (${shortDay(w.from)}): in ${gbp(w.in_)}`}</title></rect>
            <rect x={x(i) - bw / 2} y={y(0)} width={bw} height={Math.max(0, y(-w.out) - y(0))} className="out"><title>{`Week ${w.index} (${shortDay(w.from)}): out ${gbp(w.out)}`}</title></rect>
            {w.below_minimum && <circle cx={x(i)} cy={y(w.closing)} r={5} className="below"><title>{`Week ${w.index}: below the minimum balance`}</title></circle>}
            {!compact && <text x={x(i)} y={H - 8} textAnchor="middle" className="axis">{shortDay(w.from)}</text>}
          </g>
        ))}
        {forecast.minimum_balance_pence !== 0 && <line x1={pad.l} x2={W - pad.r} y1={y(forecast.minimum_balance_pence)} y2={y(forecast.minimum_balance_pence)} className="min" />}
        <path d={line(forecast)} className="close" fill="none" />
        {compare && <path d={line(compare)} className="scenario" fill="none" />}
      </svg>
      <figcaption>
        <span><i className="k-in" /> Money in</span> <span><i className="k-out" /> Money out</span> <span><i className="k-close" /> Closing balance</span>
        {forecast.minimum_balance_pence !== 0 && <span><i className="k-min" /> Minimum balance</span>}
        {compare && <span><i className="k-scn" /> Scenario</span>}
      </figcaption>
      <details className="fn-asTable">
        <summary>View as table</summary>
        <table className="fn-table">
          <thead><tr><th>Week</th><th>Starting</th><th>Opening</th><th>In</th><th>Out</th><th>Closing</th></tr></thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.index} className={w.below_minimum ? 'is-low' : ''}>
                <td>{w.index}</td><td>{shortDay(w.from)}</td><td>{gbp(w.opening)}</td><td>{gbp(w.in_)}</td><td>{gbp(w.out)}</td><td>{gbp(w.closing)}{w.below_minimum ? ' ⚠ below minimum' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export function Money({ pence, dp = 2 }: { pence: number | null | undefined; dp?: 0 | 2 }) {
  return <>{dp === 2 ? gbp2(pence) : gbp(pence)}</>;
}

/** A CSV download from the export route (a file, not a page, so a plain link is right). */
export function ExportLink({ table, label }: { table: string; label: string }) {
  return (
    <a className="crm-btn crm-btn--ghost crm-btn--small" href={`/api/admin/finance/export?table=${table}`} download>
      {label}
    </a>
  );
}
