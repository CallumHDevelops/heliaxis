/**
 * What the CRM's own history says about which leads will win and which to chase. Pure (no database), so it can be tested;
 * src/lib/crm/predict-server.ts loads the jobs. Every figure comes from jobs that are already won or lost, a win rate is
 * pulled towards the overall rate until a source has enough jobs to stand on its own, and any figure from a handful of jobs
 * is flagged as thin. It estimates, it never promises, and says why.
 */
export type Job = {
  id: string;
  title: string;
  stage: string;
  source: string;
  products: string[];
  createdAt: string;
  /** When the stage last changed (or the job was last touched). */
  movedAt: string;
  /** When it was won (accepted), if it was. */
  wonAt: string | null;
  /** The newest quote's total inc VAT in pounds, if there is one. */
  quoteGross: number | null;
  /** The quote's status: draft, sent, accepted… */
  quoteStatus: string | null;
};

export const SALES_ORDER = ['lead', 'contacted', 'survey_booked', 'surveyed', 'quote_sent'] as const;
const DELIVERY = ['won', 'design', 'ready', 'install_booked', 'installing', 'commissioning', 'handover', 'complete'];
export const isWon = (j: Job) => DELIVERY.includes(j.stage);
export const isLost = (j: Job) => j.stage === 'lost';
export const isOpen = (j: Job) => (SALES_ORDER as readonly string[]).includes(j.stage);

/** How many jobs before a rate counts as its own, and the pull towards the overall rate until then. */
const PRIOR = 5;
export const THIN = 8;

const day = 86_400_000;
const daysBetween = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / day);
export const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type Rate = { key: string; won: number; lost: number; decided: number; open: number; rate: number | null; shrunk: number; thin: boolean };

/** Win rate for each value of `keyOf` (a job with several products counts under each), shrunk towards the overall rate. */
export function winRates(jobs: Job[], keyOf: (j: Job) => string[]): { overall: number | null; rates: Rate[] } {
  const decided = jobs.filter((j) => isWon(j) || isLost(j));
  const overall = decided.length ? decided.filter(isWon).length / decided.length : null;
  const by = new Map<string, { won: number; lost: number; open: number }>();
  for (const j of jobs) {
    for (const k of keyOf(j)) {
      const r = by.get(k) ?? { won: 0, lost: 0, open: 0 };
      if (isWon(j)) r.won++;
      else if (isLost(j)) r.lost++;
      else r.open++;
      by.set(k, r);
    }
  }
  const base = overall ?? 0.3;
  const rates = [...by.entries()].map(([key, r]) => {
    const n = r.won + r.lost;
    return { key, ...r, decided: n, rate: n ? r.won / n : null, shrunk: (r.won + PRIOR * base) / (n + PRIOR), thin: n < THIN };
  });
  return { overall, rates: rates.sort((a, b) => b.decided - a.decided) };
}

/** Days from a job being made to being won: the middle one, and how many jobs that rests on. */
export function typicalCycle(jobs: Job[]): { days: number | null; n: number } {
  const d = jobs.filter((j) => isWon(j) && j.wonAt).map((j) => daysBetween(j.createdAt, j.wonAt as string));
  return { days: median(d), n: d.length };
}

/** Typical won value (inc VAT, £) from the quotes on won jobs. */
export function typicalValue(jobs: Job[]): { value: number | null; n: number } {
  const v = jobs.filter((j) => isWon(j) && j.quoteGross).map((j) => j.quoteGross as number);
  return { value: median(v), n: v.length };
}

/** How far through a sale each stage is: a job with a quote out is likelier than a fresh lead. */
const STAGE_BOOST: Record<string, number> = { lead: 1, contacted: 1.2, survey_booked: 1.7, surveyed: 2.1, quote_sent: 2.5 };

export type Priority = { job: Job; probability: number; value: number | null; idleDays: number; score: number; reasons: string[] };

const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Open jobs, the ones most worth a chase first: likely to win × worth winning × quiet long enough to need a nudge. */
export function priorities(jobs: Job[], now = new Date()): Priority[] {
  const { overall, rates } = winRates(jobs, (j) => [j.source || 'unknown']);
  const bySource = new Map(rates.map((r) => [r.key, r]));
  const cycle = typicalCycle(jobs);
  const typical = typicalValue(jobs).value;
  const out: Priority[] = [];
  for (const j of jobs.filter(isOpen)) {
    const src = bySource.get(j.source || 'unknown');
    const base = src?.shrunk ?? overall ?? 0.3;
    const probability = Math.min(0.95, base * (STAGE_BOOST[j.stage] ?? 1));
    const value = j.quoteGross ?? typical;
    const idleDays = daysBetween(j.movedAt, now.toISOString());
    // A nudge helps most after a few quiet days, and least once it has been quiet far longer than a sale usually takes.
    const urgency = idleDays < 3 ? 0.4 : cycle.days && idleDays > cycle.days * 3 ? 0.5 : 1;
    const score = probability * (value ?? 1) * urgency;
    const reasons: string[] = [];
    if (j.quoteGross && j.quoteStatus === 'sent') reasons.push(`Quote of ${gbp(j.quoteGross)} sent, ${Math.round(idleDays)} day${Math.round(idleDays) === 1 ? '' : 's'} quiet`);
    else reasons.push(`${j.stage.replace(/_/g, ' ')}, ${Math.round(idleDays)} day${Math.round(idleDays) === 1 ? '' : 's'} since it last moved`);
    if (src?.decided) reasons.push(`${j.source || 'This source'} leads have won ${pct(src.rate ?? 0)} of ${src.decided} decided${src.thin ? ' (a small sample)' : ''}`);
    if (cycle.days && idleDays > cycle.days * 3) reasons.push(`Quiet for much longer than the usual ${Math.round(cycle.days)} days to win one: may have gone cold`);
    out.push({ job: j, probability, value, idleDays, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}
