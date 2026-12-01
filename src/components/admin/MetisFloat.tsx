'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { MetisIcon } from '@/components/admin/MetisIcon';
import '@/app/admin/crm/crm.css';
import './metis-float.css';

// The chat is only loaded once someone opens it, so every other page stays as light as before.
const AssistantView = dynamic(() => import('@/app/admin/assistant/AssistantView').then((m) => m.AssistantView), { ssr: false });

/**
 * Metis on every staff page: a round button in the corner that opens the same chat as the Metis page (same history, tools and
 * drafts), in a panel over the page. Left off the Metis pages themselves.
 */
export function MetisFloat({ firstName }: { firstName: string }) {
  const [open, setOpen] = useState(false);
  const path = usePathname() || '';
  if (path.startsWith('/admin/assistant')) return null;
  return (
    <>
      {open && (
        <section className="mf-panel" role="dialog" aria-label="Metis">
          <span className="crm mf-close">
            <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setOpen(false)}>
              Close
            </button>
          </span>
          <div className="mf-body">
            <AssistantView firstName={firstName} initialText="" />
          </div>
        </section>
      )}
      {!open && (
        <button type="button" className="mf-fab" onClick={() => setOpen(true)} aria-label="Ask Metis">
          <MetisIcon size={52} />
        </button>
      )}
    </>
  );
}
