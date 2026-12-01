import { describe, expect, it } from 'vitest';
import { buildPipeline, weightedPipeline, type PipeProject, type PipeQuote } from '@/lib/finance/pipeline';

const content = (net: number) => ({ intro: '', terms: '', blocks: [{ id: 'b', type: 'items', heading: '', lines: [{ id: 'l', description: 'x', qty: 1, unit_pence: net, vat_rate: 20, cost_pence: 0, mode: 'manual', markup: 0 }] }] }) as never;
const p = (id: string, stage: string, extra: Partial<PipeProject> = {}): PipeProject => ({ id, stage, kind: 'lead', install_at: null, tech_codes: [], ...extra });
const q = (project_id: string, status: string, net: number, sent_at = '2026-11-01T10:00:00Z'): PipeQuote => ({ project_id, status, sent_at, content: content(net) });
const by = (rows: ReturnType<typeof buildPipeline>, s: string) => rows.find((r) => r.stage === s)!;

describe('pipeline by stage', () => {
  const projects = [
    p('a', 'lead'), p('b', 'contacted'), p('c', 'survey_booked'),
    p('d', 'quote_sent'), p('e', 'quote_sent'),
    p('f', 'won', { kind: 'project' }), p('g', 'ready', { kind: 'project', install_at: '2026-12-10T08:00:00Z' }),
    p('h', 'installing', { kind: 'project' }), p('i', 'handover', { kind: 'project' }),
    p('j', 'lost'),
  ];
  const quotes = [q('d', 'sent', 1_000_000), q('d', 'sent', 1_200_000, '2026-11-20T10:00:00Z'), q('e', 'sent', 500_000), q('f', 'accepted', 724_680), q('g', 'accepted', 2_000_000), q('h', 'accepted', 800_000), q('i', 'accepted', 600_000)];
  const rows = buildPipeline(projects, quotes);

  it('counts each stage and leaves out lost jobs', () => {
    expect(rows.map((r) => [r.stage, r.count])).toEqual([['leads', 2], ['survey', 1], ['quote_sent', 2], ['accepted', 1], ['scheduled', 1], ['installing', 1], ['handed_over', 1], ['invoiced', 0], ['paid', 0]]);
  });

  it('values a sent quote at its LATEST total, ex VAT, and a job at its accepted quote', () => {
    expect(by(rows, 'quote_sent').value).toBe(1_200_000 + 500_000);
    expect(by(rows, 'accepted').value).toBe(724_680);
    expect(by(rows, 'scheduled').value).toBe(2_000_000);
  });

  it('leads and surveys carry a count only', () => {
    expect(by(rows, 'leads').value).toBeNull();
    expect(by(rows, 'survey').weighted).toBeNull();
  });

  it('weights open quotes at 30% by default and jobs at 100%', () => {
    expect(by(rows, 'quote_sent').weighted).toBe(Math.round(1_700_000 * 0.3));
    expect(by(rows, 'installing').weighted).toBe(800_000);
    expect(weightedPipeline(rows)).toBe(510_000);
  });

  it('the win probability can be changed', () => {
    expect(weightedPipeline(buildPipeline(projects, quotes, { quote_sent: 50 }))).toBe(850_000);
  });

  it('stages that need invoices say so', () => {
    expect(by(rows, 'invoiced').needsQuickBooks).toBe(true);
    expect(by(rows, 'paid').needsQuickBooks).toBe(true);
  });

  it('a multi-technology project is counted under each code in the filter, once in the total', () => {
    const multi = [p('m', 'won', { kind: 'project', tech_codes: ['PV', 'BS'] }), p('n', 'won', { kind: 'project', tech_codes: ['HP'] })];
    const qs = [q('m', 'accepted', 1_000_000), q('n', 'accepted', 900_000)];
    expect(by(buildPipeline(multi, qs), 'accepted').count).toBe(2);
    expect(by(buildPipeline(multi, qs, {}, 'PV'), 'accepted').count).toBe(1);
    expect(by(buildPipeline(multi, qs, {}, 'BS'), 'accepted').count).toBe(1);
    expect(by(buildPipeline(multi, qs, {}, 'HP'), 'accepted').value).toBe(900_000);
  });
});
