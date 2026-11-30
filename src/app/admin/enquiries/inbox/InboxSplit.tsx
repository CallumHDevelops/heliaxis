'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import type { ReactNode } from 'react';
import '../whatsapp.css';

/** Two panes on a wide screen; on a phone the list when no chat is open, else the chat (whatsapp.css, .wa-split). */
export function InboxSplit({ list, children }: { list: ReactNode; children: ReactNode }) {
  const chat = useSelectedLayoutSegment();
  return (
    <div className={`wa-split${chat ? ' has-chat' : ''}`}>
      <div className="wa-split__list">{list}</div>
      <div className="wa-split__chat">{children}</div>
    </div>
  );
}
