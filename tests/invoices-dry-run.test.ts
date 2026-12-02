import { describe, expect, it } from 'vitest';
import { compareDraft, dryRun, dryRunQuote, qboStyleVat } from '@/lib/invoices/dry-run';
import { buildFinal, totalsOfLines } from '@/lib/invoices/builder';
import { content, iline, line, project, quote, row } from './invoices-fixtures';

describe('QuickBooks-style VAT (per tax code on the summed net; to be confirmed against the sandbox)', () => {
  it('per-line rounding and per-code rounding differ: two £1.02 lines at 20%', () => {
    const lines = [iline('a', 102, 20), iline('b', 102, 20)];
    // HAP: 20.4p -> 20p on each line = 40p. QuickBooks: 20% of 204p = 40.8p -> 41p.
    expect(totalsOfLines(lines).vat_pence).toBe(40);
    expect(qboStyleVat(lines).vat_pence).toBe(41);
  });
  it('agree when each line has a whole-penny VAT', () => {
    const lines = [iline('a', 1000, 20), iline('b', 2000, 5), iline('c', 999, 0)];
    expect(qboStyleVat(lines).vat_pence).toBe(totalsOfLines(lines).vat_pence);
  });
  it('rounds halves away from zero, also for a negative net', () => {
    expect(qboStyleVat([iline('a', 10, 5)]).vat_pence).toBe(1); // 0.5 -> 1
    expect(qboStyleVat([{ net_pence: -10, vat_rate: 5 }]).vat_pence).toBe(-1);
  });
});

describe('dry run', () => {
  const differs = quote(content(line('a', 'Solar panels', 1, 102, 20), line('b', 'Inverter', 1, 102, 20)), { id: 'qd', number: 'Q-1010', deposit_pence: 100 });
  const clean = quote(content(line('a', 'Solar panels', 10, 20000, 0)), { id: 'qc', number: 'Q-1011', deposit_pence: 50000 });

  it('reports the quote where HAP and QuickBooks differ by 1p or more, and not the one that agrees', () => {
    const r = dryRun(
      [
        { quote: differs, project: { ...project, id: 'pd' }, prior: [] },
        { quote: clean, project: { ...project, id: 'pc' }, prior: [] },
      ],
      '2026-12-02',
    );
    expect(r.quotes).toBe(2);
    expect(r.differing.map((x) => x.quote_number)).toEqual(['Q-1010']);
    const d = r.differing[0];
    // Final: 102p + 102p at 20%, less the simulated deposit (83p net, 17p VAT). HAP 20 + 20 - 17 = 23p; QuickBooks 20% of 121p = 24p.
    expect(d.final.hap.vat_pence).toBe(23);
    expect(d.final.qbo.vat_pence).toBe(24);
    expect(d.final.diff_pence).toBe(1);
    expect(d.final.rates.length).toBeGreaterThan(0);
    expect(r.assumption).toMatch(/sandbox/);
  });

  it('simulates the deposit as raised when none has been, so the final shows the real balance', () => {
    const x = dryRunQuote(clean, project, [], '2026-12-02');
    expect(x.deposit_simulated).toBe(true);
    expect(x.deposit?.hap.gross_pence).toBe(50000);
    expect(x.final.hap.gross_pence).toBe(200000 - 50000);
  });

  it('uses the raised invoices when there are some', () => {
    const dep = row({ id: 'd1', lines: [iline('x', 40000, 0)] });
    const x = dryRunQuote(clean, project, [dep], '2026-12-02');
    expect(x.deposit_simulated).toBe(false);
    expect(x.final.hap.gross_pence).toBe(160000);
  });

  it('compareDraft: QuickBooks gross is HAP net plus per-code VAT', () => {
    const f = buildFinal(differs, project, [], { issue_date: '2026-12-02' });
    const c = compareDraft(f);
    expect(c.qbo.gross_pence).toBe(c.hap.net_pence + c.qbo.vat_pence);
    expect(c.diff_pence).toBe(1);
  });
});
