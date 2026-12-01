import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requirePortal } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Social monitoring · Heliaxis',
  robots: { index: false, follow: false },
};

/**
 * Operations › Social monitoring. The list is the layout's (SocialList); this is the right-hand pane before a comment is chosen.
 * Nothing here posts, hides or deletes anything on a platform: replies are copied and posted by hand.
 */
export default async function SocialMonitoringPage() {
  const session = await requirePortal('social_monitoring');
  if (!session) redirect('/admin');
  return (
    <div className="sm-split__empty">
      <p>Choose a comment or review to read it and write a reply. Replies are copied and posted by hand: nothing is ever posted, hidden or deleted for you.</p>
    </div>
  );
}
