'use client';

import { useSelectedLayoutSegments } from 'next/navigation';
import type { ReactNode } from 'react';

/** Two panes on a wide screen; on a phone the list when no comment is open, else the comment (social.css, .sm-split). */
export function SocialSplit({ list, children }: { list: ReactNode; children: ReactNode }) {
  const segs = useSelectedLayoutSegments();
  const open = segs[0] === 'review';
  return (
    <div className={`sm-split${open ? ' has-open' : ''}`}>
      <div className="sm-split__list">{list}</div>
      <div className="sm-split__pane">{children}</div>
    </div>
  );
}
