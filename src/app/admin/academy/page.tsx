import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requirePortal } from '@/lib/auth';
import { COURSES } from '@/lib/seo-guide';
import '../cms-guide/cms-guide.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Academy · Heliaxis', robots: { index: false, follow: false } };

const PORTAL: Record<string, 'cms' | 'search'> = { cms: 'cms', seo: 'search' };

/** HAP Academy: the courses for learning how the system works. Each course shows only if the person can open the screens it teaches. */
export default async function AcademyPage() {
  const [cms, search] = await Promise.all([requirePortal('cms'), requirePortal('search')]);
  const s = cms ?? search;
  if (!s) redirect('/admin?denied=1');
  const open = COURSES.filter((c) => (PORTAL[c.id] === 'search' ? !!search : !!cms));
  return (
    <AdminShell active="academy" fluid>
      <div className="cg">
        <header className="cg-head">
          <div>
            <h1>Academy</h1>
            <p>Short, hands-on courses for learning how the system works. Tick off each step on the real screens, answer a quick quiz, and print a completion sheet. Progress is saved in your own browser.</p>
          </div>
        </header>
        <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}>
          {open.map((c) => (
            <Link key={c.id} href={`/admin/academy/${c.id}`} className="cg-lesson" style={{ textDecoration: 'none', color: 'inherit' }}>
              <p className="cg-kicker">
                {c.lessons.length} lessons · about {c.lessons.reduce((a, l) => a + l.minutes, 0)} minutes
              </p>
              <h2>{c.title}</h2>
              <p>{c.intro}</p>
              <span className="crm-btn crm-btn--solar" style={{ justifySelf: 'start' }}>
                Start the course
              </span>
            </Link>
          ))}
        </div>
      </div>
    </AdminShell>
  );
}
