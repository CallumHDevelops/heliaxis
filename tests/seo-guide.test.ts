import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { completionHtml, emptyProgress, guideHtml, markRight, parseProgress, toggleStep, totals, itemKey } from '@/lib/cms-guide';
import { COURSES, SEO_COURSE, SEO_LESSONS } from '@/lib/seo-guide';

describe('Search course content', () => {
  it('has unique lesson ids and something to do and check in every lesson', () => {
    expect(new Set(SEO_LESSONS.map((l) => l.id)).size).toBe(SEO_LESSONS.length);
    for (const l of SEO_LESSONS) {
      expect(l.steps.length, l.id).toBeGreaterThan(3);
      expect(l.quiz.length, l.id).toBeGreaterThan(0);
      expect(l.callouts.length, l.id).toBeGreaterThan(0);
    }
  });

  it('has valid quiz answers that do not always sit in the same place', () => {
    const answers = new Set<number>();
    for (const l of SEO_LESSONS)
      for (const q of l.quiz) {
        expect(q.options.length, q.q).toBeGreaterThanOrEqual(3);
        expect(q.answer, q.q).toBeLessThan(q.options.length);
        expect(new Set(q.options).size, q.q).toBe(q.options.length);
        expect(q.why.length, q.q).toBeGreaterThan(20);
        answers.add(q.answer);
      }
    expect(answers.size).toBeGreaterThanOrEqual(3);
  });

  it('links only to Search screens and Help articles that exist', () => {
    const help = new Set(readdirSync('src/content/help/search').filter((f) => f.endsWith('.md') && !f.startsWith('_')).map((f) => f.replace(/\.md$/, '')));
    const screens = ['', '/needs-you', '/settings', '/rankings', '/competitors', '/plan', '/content', '/health', '/leads', '/local', '/ai', '/reports'];
    const links = SEO_LESSONS.flatMap((l) => [...l.steps.flatMap((s) => (s.open ? [s.open] : [])), ...l.help]);
    expect(links.length).toBeGreaterThan(15);
    for (const link of links) {
      expect(/^\/admin(\/|$)/.test(link.href), link.href).toBe(true);
      const h = /^\/admin\/help\/search\/(.+)$/.exec(link.href);
      if (h) expect(help.has(h[1]), link.href).toBe(true);
      const s = /^\/admin\/search(.*)$/.exec(link.href);
      if (s) expect(screens.includes(s[1]), link.href).toBe(true);
    }
  });

  it('makes no claim the portal cannot back, and uses no emoji', () => {
    const all = SEO_LESSONS.flatMap((l) => [l.title, l.goal, ...l.read, ...l.steps.map((s) => s.text), ...l.callouts.flatMap((c) => [c.title, c.text]), ...l.quiz.flatMap((q) => [q.q, ...q.options, q.why]), ...(l.table ? l.table.rows.flat() : []), ...(l.learn ?? []).flatMap((x) => [x.title, ...x.body, ...(x.how ?? []), ...(x.points ?? []), x.example ?? ''])]);
    for (const t of all) expect(/\p{Extended_Pictographic}/u.test(t), t).toBe(false);
    const text = all.join(' ');
    // Thresholds the lessons quote, which must match the code.
    expect(text).toContain('$40 by default');
    expect(text).toContain('three new pages a week');
    expect(text).toContain('4 to 10');
  });
});

describe('courses share one engine', () => {
  it('lists both courses with distinct storage keys', () => {
    expect(COURSES.map((c) => c.id)).toEqual(['cms', 'seo']);
    expect(new Set(COURSES.map((c) => c.storageKey)).size).toBe(2);
  });

  it('keeps progress per course and only counts lessons of that course', () => {
    let p = emptyProgress();
    p = toggleStep(p, 'what', 0, '2026-12-01', SEO_LESSONS);
    p = markRight(p, 'what', 0, '2026-12-01', SEO_LESSONS);
    expect(totals(p, SEO_LESSONS).done).toBe(2);
    expect(totals(p, SEO_LESSONS).lessons).toBe(SEO_LESSONS.length);
    // A key from another course is dropped when the progress is read for this one.
    const mixed = JSON.stringify({ steps: { [itemKey('what', 0)]: true, [itemKey('rules', 0)]: true }, quiz: {}, name: 'A', last: 'rules', finishedAt: '' });
    const read = parseProgress(mixed, SEO_LESSONS);
    expect(Object.keys(read.steps)).toEqual([itemKey('what', 0)]);
    expect(read.last).toBe('');
  });

  it('prints a handout and a completion sheet with the course title', () => {
    expect(guideHtml(SEO_COURSE)).toContain('Search and content course');
    expect(guideHtml(SEO_COURSE)).toContain('Academy › Search and content course');
    expect(completionHtml({ ...emptyProgress(), name: 'Sam' }, SEO_COURSE)).toContain('Search and content course completed');
  });
});

describe('SEO course teaching', () => {
  it('teaches every lesson in depth before the quiz', () => {
    for (const l of SEO_LESSONS) {
      expect((l.learn ?? []).length, l.id).toBeGreaterThanOrEqual(4);
      for (const x of l.learn ?? []) expect(x.body.length + (x.how?.length ?? 0) + (x.points?.length ?? 0) + (x.example ? 1 : 0), x.title).toBeGreaterThan(0);
    }
  });
});
