'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { stageLabel } from '@/lib/crm/stages';
import { shownRef } from '@/lib/projects/refs';
import { nameRank } from '@/lib/search-words';
import { matchesSearch, phaseOf, type PipelineProject } from './crm-shared';

/** Small pieces shared by the CRM home, Board, List and the Projects pages. */

/** Sales | Projects: two links, so the page below never changes silently. */
export function SalesProjects({ on, className = '' }: { on: 'sales' | 'projects'; className?: string }) {
  return (
    <nav className={`crmh-seg crmh-seg--sp ${className}`} aria-label="Sales or projects">
      <Link href="/admin/crm" className={on === 'sales' ? 'on' : ''} aria-current={on === 'sales' ? 'page' : undefined}>
        Sales
      </Link>
      <Link href="/admin/projects" className={on === 'projects' ? 'on' : ''} aria-current={on === 'projects' ? 'page' : undefined}>
        Projects
      </Link>
    </nav>
  );
}

/** A stage chip in its phase colour (Won and Lost by name, as everywhere on staff screens). */
export function StageChip({ stage, className = '' }: { stage: string; className?: string }) {
  return <span className={`crmh-stage ph-${phaseOf(stage)} ${className}`}>{stageLabel(stage)}</span>;
}

export function StageDot({ stage }: { stage: string }) {
  return <i className={`crmh-dot ph-${phaseOf(stage)}`} aria-hidden="true" />;
}

export function WaIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.2a9.7 9.7 0 0 0-8.3 14.8L2.3 21.8l4.9-1.3A9.7 9.7 0 1 0 12 2.2zm0 17.7a8 8 0 0 1-4.1-1.1l-.3-.2-2.9.8.8-2.8-.2-.3A8 8 0 1 1 12 19.9zm4.4-6c-.2-.1-1.4-.7-1.7-.8-.2-.1-.4-.1-.5.1l-.8 1c-.1.2-.3.2-.5.1a6.5 6.5 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5a.9.9 0 0 0-.7.3 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .1-1.2c0-.1-.2-.2-.4-.3z" />
    </svg>
  );
}

/** Brand-kit duotone icons (brand-kit/heliaxis-icons.svg): charcoal outline in the text colour, gold wash at 30%. Only draw from the kit. */
const BRAND_ICONS = {
  calendar: { wash: 'M4 5h16v4H4z', line: ['M4 5h16v16H4z', 'M4 9h16M8 3v4M16 3v4', 'M8 13h2M12 13h2M8 17h2M12 17h2'] },
  mail: { wash: 'M3 6h18v12H3z', line: ['M3 6h18v12H3z', 'M3 7l9 6 9-6'] },
  mappin: { wash: 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7', line: ['M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7', 'M12 9a2.5 2.5 0 1 0 0 .01'] },
  phone: { wash: '', line: ['M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5 5l1.5-2 5 1.5v3a2 2 0 0 1-2 2A17 17 0 0 1 4.5 5a2 2 0 0 1 2-2Z'] },
  // The kit's tick in its circle.
  check: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M8.5 12l2.5 2.5 4.5-5'] },
  // The kit has no warning sign yet: drawn in its style (outline, gold wash at 30%).
  warning: { wash: 'M12 3.5l9.5 16.5h-19z', line: ['M12 3.5l9.5 16.5h-19z', 'M12 10v4.5', 'M12 17.2v.3'] },
  document: { wash: 'M6 3h9l3 3v15H6z', line: ['M6 3h9l3 3v15H6z', 'M15 3v3h3M9 12h6M9 15h6M9 9h3'] },
  house: { wash: 'M5 10v10h14V10', line: ['M3 11l9-7 9 7', 'M5 10v10h14V10', 'M10 20v-6h4v6'] },
  clock: { wash: '', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7v5l3 2'] },
  handshake: { wash: '', line: ['M8 12l3 3 5-5 3 3', 'M2 10l4-3 5 4M22 10l-4-3', 'M6 7v8M18 7v8'] },
  star: { wash: 'M12 3l2.6 6 6.4.6-4.8 4.2 1.4 6.2L12 17l-5.6 3 1.4-6.2L3 9.6 9.4 9z', line: ['M12 3l2.6 6 6.4.6-4.8 4.2 1.4 6.2L12 17l-5.6 3 1.4-6.2L3 9.6 9.4 9z'] },
  clipboard: { wash: 'M8 4h8v3H8z', line: ['M8 4h8v3H8z', 'M6 5h2M16 5h2v16H6V5h0', 'M9 11h6M9 15h4'] },
  // The kit has no camera or arrow yet: drawn in its style (outline, gold wash at 30%).
  camera: { wash: 'M3 8h4l1.5-2.5h7L17 8h4v12H3z', line: ['M3 8h4l1.5-2.5h7L17 8h4v12H3z', 'M12 11a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7'] },
  undo: { wash: '', line: ['M9 6L4 11l5 5', 'M4 11h10a6 6 0 0 1 0 8h-3'] },
  redo: { wash: '', line: ['M15 6l5 5-5 5', 'M20 11H10a6 6 0 0 0 0 8h3'] },
  download: { wash: '', line: ['M12 3v12M8 11l4 4 4-4', 'M5 21h14'] },
  // Calls (Rinkel): player, direction, sentiment and the automatic-entry mark, in the kit's duotone.
  play: { wash: 'M8 5v14l11-7z', line: ['M8 5v14l11-7z'] },
  pause: { wash: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', line: ['M7 5h3.5v14H7z', 'M13.5 5H17v14h-3.5z'] },
  chevron: { wash: '', line: ['M6 9l6 6 6-6'] },
  'call-in': { wash: '', line: ['M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5 5l1.5-2 5 1.5v3a2 2 0 0 1-2 2A17 17 0 0 1 4.5 5a2 2 0 0 1 2-2', 'M21 3l-6 6', 'M15 4v5h5'] },
  'call-out': { wash: '', line: ['M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5 5l1.5-2 5 1.5v3a2 2 0 0 1-2 2A17 17 0 0 1 4.5 5a2 2 0 0 1 2-2', 'M15 9l6-6', 'M16 3h5v5'] },
  'call-missed': { wash: '', line: ['M6.5 3h3l1.5 5-2 1.5a12 12 0 0 0 5 5l1.5-2 5 1.5v3a2 2 0 0 1-2 2A17 17 0 0 1 4.5 5a2 2 0 0 1 2-2', 'M15 3l6 6M21 3l-6 6'] },
  voicemail: { wash: 'M6.5 9a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M17.5 9a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7', line: ['M6.5 9a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7', 'M17.5 9a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7', 'M6.5 16h11'] },
  smile: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M8.5 14a4.5 4.5 0 0 0 7 0', 'M9 9.5v.5M15 9.5v.5'] },
  neutral: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M8.5 15h7', 'M9 9.5v.5M15 9.5v.5'] },
  frown: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M8.5 16a4.5 4.5 0 0 1 7 0', 'M9 9.5v.5M15 9.5v.5'] },
  auto: { wash: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', line: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'M18.5 16v4M16.5 18h4'] },
  transcript: { wash: 'M4 5h16v11H9l-5 4z', line: ['M4 5h16v11H9l-5 4z', 'M8 9h8M8 12h5'] },
  // One for each element in the Documents editor, drawn in the kit's style.
  'el-section': { wash: 'M4 4h16v5H4z', line: ['M4 4h16v5H4z', 'M4 13h16M4 17h16M4 21h9'] },
  'el-title': { wash: 'M6 5h12v3H6z', line: ['M6 5h12M12 5v14', 'M9 19h6'] },
  'el-text': { wash: 'M4 5h16v2H4z', line: ['M4 6h16M4 10h16M4 14h16M4 18h10'] },
  'el-picl': { wash: 'M3 5h9v9H3z', line: ['M3 5h9v9H3z', 'M3 12l3-3 3 3 3-2', 'M15 6h6M15 10h6M15 14h6M3 19h18'] },
  'el-picr': { wash: 'M12 5h9v9h-9z', line: ['M12 5h9v9h-9z', 'M12 12l3-3 3 3 3-2', 'M3 6h6M3 10h6M3 14h6M3 19h18'] },
  'el-picf': { wash: 'M3 4h18v11H3z', line: ['M3 4h18v11H3z', 'M3 13l5-5 4 4 3-3 6 5', 'M3 19h12'] },
  'el-table': { wash: 'M3 5h18v4H3z', line: ['M3 5h18v14H3z', 'M3 9h18M3 14h18M10 5v14'] },
  'el-quote': { wash: 'M3 5h18v4H3z', line: ['M3 5h18v14H3z', 'M3 9h18M15 9v10', 'M6 13h6M6 16h4'] },
  'el-vidl': { wash: 'M3 5h10v9H3z', line: ['M3 5h10v9H3z', 'M7 7.5v4l3.5-2z', 'M16 6h5M16 10h5', 'M16 14h5v5h-5z'] },
  'el-vidr': { wash: 'M11 5h10v9H11z', line: ['M11 5h10v9H11z', 'M15 7.5v4l3.5-2z', 'M3 6h5M3 10h5', 'M3 14h5v5H3z'] },
  'el-vidf': { wash: 'M3 3h18v11H3z', line: ['M3 3h18v11H3z', 'M10 6v5l4.5-2.5z', 'M3 16.5h5v5H3z', 'M11 18h10M11 21h6'] },
  'el-sign': { wash: '', line: ['M4 15c2-5 3-8 5-8s0 7 2 7 2-4 4-4 1 3 3 3', 'M4 20h16'] },
  'el-break': { wash: '', line: ['M5 5h14M5 19h14', 'M3 12h4M10 12h4M17 12h4'] },
  plus: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 8v8M8 12h8'] },
  arrow: { wash: 'M13 6l7 6-7 6z', line: ['M4 12h12', 'M13 6l7 6-7 6'] },
  // From the kit (brand-kit/heliaxis-icons.svg), for Search's rail.
  chart: { wash: '', line: ['M4 20V4', 'M4 20h16', 'M8 16l3-4 3 2 4-6'] },
  trending: { wash: '', line: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'] },
  cog: { wash: '', line: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6', 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'] },
  shield: { wash: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', line: ['M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', 'M9 12l2 2 4-4'] },
  award: { wash: 'M12 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10', line: ['M12 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10', 'M9 12l-1 8 4-2 4 2-1-8'] },
  quote: { wash: 'M6 7h4v5a4 4 0 0 1-4 4zM14 7h4v5a4 4 0 0 1-4 4z', line: ['M6 7h4v5a4 4 0 0 1-4 4M14 7h4v5a4 4 0 0 1-4 4'] },
  gauge: { wash: '', line: ['M12 13a1 1 0 1 0 0-.01', 'M12 13l4-4', 'M5 18a9 9 0 1 1 14 0'] },
  bolt: { wash: 'M13 2L4 14h6l-1 8 9-12h-6z', line: ['M13 2L4 14h6l-1 8 9-12h-6z'] },
  coin: { wash: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', line: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7v10M9.5 9.5a2.5 2 0 0 1 5 0c0 2.5-5 1-5 3.5a2.5 2 0 0 0 5 0'] },
  building: { wash: 'M5 21V4h14v17', line: ['M5 21V4h14v17', 'M9 8h2M13 8h2M9 12h2M13 12h2M9 16h2M13 16h2', 'M3 21h18'] },
  users: { wash: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6', line: ['M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6', 'M3 20a5 5 0 0 1 10 0', 'M16 6a3 3 0 0 1 0 6M15 20a5 5 0 0 0-1-3.5 5 5 0 0 1 7 3.5'] },
} as const;

export function BrandIcon({ k, size = 18 }: { k: keyof typeof BRAND_ICONS; size?: number }) {
  const i = BRAND_ICONS[k];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: '-0.2em' }}>
      {i.wash && <path d={i.wash} fill="#F8BC1E" fillOpacity=".3" stroke="none" />}
      {i.line.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function Icon({ k, size = 16 }: { k: 'search' | 'gear' | 'clock' | 'open' | 'pin' | 'plus' | 'more' | 'check'; size?: number }) {
  const paths: Record<typeof k, ReactNode> = {
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </>
    ),
    gear: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    open: <path d="M14 5h5v5M19 5l-8 8M10 5H5v14h14v-5" />,
    pin: (
      <>
        <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
        <circle cx="12" cy="9.5" r="2.5" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    more: (
      <>
        <circle cx="5" cy="12" r="1.3" />
        <circle cx="12" cy="12" r="1.3" />
        <circle cx="19" cy="12" r="1.3" />
      </>
    ),
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[k]}
    </svg>
  );
}

/**
 * A sheet over the page (a bottom sheet on phones): Esc or a click outside closes it, and focus goes
 * into it when it opens and back to where it was when it closes.
 */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const titleId = useId();
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus], input, select, textarea, button') ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="crm-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={onClose}>
      <div className={`crm-sheet-box${wide ? ' crm-sheet-box--wide' : ''}`} ref={box} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="crmh-sheethead">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="crmh-x" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Pick a job by typing a name, postcode, phone number or HX-ref, word by word (from the jobs already
 * on the page). Names the words start first, then open jobs.
 */
export function JobPicker({
  projects,
  value,
  onChange,
  placeholder = 'Customer name, postcode or HX-ref',
  autoFocus,
}: {
  projects: PipelineProject[];
  value: PipelineProject | null;
  onChange: (p: PipelineProject | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const listId = useId();
  if (value) {
    return (
      <div className="crmh-picked">
        <StageDot stage={value.stage} />
        <span>
          <b>{value.customer || value.title}</b>
          {(shownRef(value) || value.title) && <small> · {shownRef(value) || value.title}</small>}
        </span>
        <button type="button" className="crm-link" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    );
  }
  const t = q.trim();
  const open = (p: PipelineProject) => Number(p.stage !== 'lost' && p.stage !== 'complete');
  const rank = (p: PipelineProject) => nameRank(t, p.customer || p.title);
  const hits = t.length < 2 ? [] : projects.filter((p) => matchesSearch(p, t)).sort((a, b) => rank(a) - rank(b) || open(b) - open(a)).slice(0, 8);
  return (
    <div className="crmh-picker">
      <input
        className="crm-input"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-controls={listId}
        aria-label="Find the customer"
      />
      {t.length >= 2 && (
        <ul id={listId} className="crmh-picker__list">
          {hits.length === 0 && <li className="crm-muted">No job matches “{t}”.</li>}
          {hits.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onChange(p)}>
                <StageDot stage={p.stage} />
                <span>
                  <b>{p.customer || p.title}</b>
                  <small>{[shownRef(p), p.customer_projects > 1 ? p.title : null, stageLabel(p.stage)].filter(Boolean).join(' · ')}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The way to choose a file: a button in the house style (the same as every other crm-btn), never the browser's own "Choose File"
 * control. The real input is hidden and opened by the button. `onFiles` gets the chosen files; the input is cleared so the same file can be picked again.
 */
export function FileButton({ label, accept, multiple, disabled, busy, onFiles, variant = 'ghost' }: { label: string; accept?: string; multiple?: boolean; disabled?: boolean; busy?: boolean; onFiles: (files: File[]) => void; variant?: 'ghost' | 'solar' }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={`crm-btn crm-btn--${variant} crm-btn--small`} disabled={disabled || busy} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept}
        multiple={multiple}
        disabled={disabled || busy}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
