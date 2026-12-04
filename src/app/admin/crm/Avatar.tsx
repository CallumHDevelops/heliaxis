'use client';

import { BrandIcon } from './CrmUi';
import { initials } from './crm-shared';

/**
 * The circle on every timeline entry. A person: their initials on a colour worked out from their
 * profile id, so the same person is the same colour everywhere. Nobody (an automatic entry): the
 * kit's spark, titled "Automatic". `empty`: a dashed empty circle (a missed call nobody answered).
 * `more`: "+1" for a call that was transferred to someone else as well.
 */
const HUES = [208, 152, 32, 280, 350, 180, 100, 240, 12, 320, 60, 128];

export function hueFor(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length]!;
}

export function Avatar({ id, name, auto, empty, more = 0, title }: { id?: string | null; name?: string | null; auto?: boolean; empty?: boolean; more?: number; title?: string }) {
  if (empty) return <span className="crm-av crm-av--empty" title={title ?? 'Nobody answered'} aria-label={title ?? 'Nobody answered'} />;
  if (auto || (!id && !name))
    return (
      <span className="crm-av crm-av--auto" title="Automatic" aria-label="Automatic">
        <BrandIcon k="auto" size={15} />
      </span>
    );
  const style = id ? ({ '--av-h': String(hueFor(id)) } as React.CSSProperties) : undefined;
  return (
    <span className={`crm-av${id ? ' crm-av--person' : ''}`} style={style} title={title ?? name ?? undefined}>
      {initials(name)}
      {more > 0 && <span className="crm-av__more">+{more}</span>}
    </span>
  );
}
