import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { requirePortal } from '@/lib/auth';
import { COURSES } from '@/lib/seo-guide';
import { CourseGuide } from '../../cms-guide/CmsGuide';
import '../../cms-guide/cms-guide.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Academy · Heliaxis', robots: { index: false, follow: false } };

/** The portal each course needs, so nobody is taught a screen they cannot open. */
const PORTAL: Record<string, 'cms' | 'search'> = { cms: 'cms', seo: 'search' };

/** HAP Academy › a course: an interactive, step-by-step guide with a quiz at the end of each lesson. */
export default async function CoursePage({ params }: { params: Promise<{ course: string }> }) {
  const { course: id } = await params;
  const course = COURSES.find((c) => c.id === id);
  if (!course) notFound();
  const s = await requirePortal(PORTAL[course.id] ?? 'cms');
  if (!s) redirect('/admin?denied=1');
  return (
    <AdminShell active="academy" fluid>
      <CourseGuide course={course} admin={s.profile.role === 'admin'} />
    </AdminShell>
  );
}
