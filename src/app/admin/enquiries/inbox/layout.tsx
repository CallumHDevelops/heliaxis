import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { InboxList } from './InboxList';
import { InboxSplit } from './InboxSplit';

/**
 * The WhatsApp inbox as WhatsApp does it: the chats down the left and the open chat on the right (wide screens), the list kept as you
 * move from chat to chat. On a phone it is one or the other: the list, or the chat with a ← back.
 */
export default function InboxLayout({ children }: { children: ReactNode }) {
  return (
    <AdminShell active="whatsapp" fluid>
      <InboxSplit list={<InboxList />}>{children}</InboxSplit>
    </AdminShell>
  );
}
