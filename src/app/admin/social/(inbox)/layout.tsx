import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { SocialList } from './SocialList';
import { SocialSplit } from './SocialSplit';
import '../social.css';

/**
 * Social monitoring as the WhatsApp inbox is: the comments and reviews down the left, the open one on the right to read and reply to
 * (wide screens); on a phone, the list or the comment, with a way back. Insights, Competitors and Costs keep their own full pages.
 */
export default function SocialInboxLayout({ children }: { children: ReactNode }) {
  return (
    <AdminShell active="social" flush>
      <SocialSplit list={<SocialList />}>{children}</SocialSplit>
    </AdminShell>
  );
}
