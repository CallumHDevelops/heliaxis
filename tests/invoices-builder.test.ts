import { describe, expect, it } from 'vitest';
import {
  addDays,
  allocate,
  applyDraftPatch,
  buildCreditNote,
  buildDeposit,
  buildFinal,
  buildStage,
  categorise,
  isBlocked,
  londonYmd,
  mayDelete,
  netForGross,
  priceOf,
  splitGross,
  totalsOfLines,
} from '@/lib/invoices/builder';
import { totalsOf } from '@/lib/quotes/types';
import { content, iline, line, project, quote, row } from './invoices-fixtures';

const codes = (ws: { code: string }[]) => ws.map((w) => w.code);
const D = { issue_date: '2026-12-02' };

describe('allocate', () => {
  it('shares in proportion and always adds up to the total', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(1000, [3, 1])).toEqual([750, 250]);
    for (const total of [1, 7, 99, 12345, 300001]) {
      const parts = allocate(total, [123457, 9876, 1]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
  it('is exact with very large figures', () => {
    const parts = allocate(99_999_999, [99_999_999, 88_888_888]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(99_999_999);
  });
  it('refuses non-positive weights', () => {
    expect(() => allocate(10, [1, 0])).toThrow();
  });
});

describe('net from gross', () => {
  it('is exact where a net reaches the gross', () => {
    expect(netForGross(120000, 20)).toEqual({ net_pence: 100000, vat_pence: 20000 });
    expect(netForGross(10500, 5)).toEqual({ net_pence: 10000, vat_pence: 500 });
    expect(netForGross(777, 0)).toEqual({ net_pence: 777, vat_pence: 0 });
  });
  it('takes the lower of the nearest when no net reaches it exactly (never more than asked)', () => {
    // At 20%: net 2 is 2p gross and net 3 is 4p gross, so 3p cannot be reached.
    const r = netForGross(3, 20);
    expect(r.net_pence + r.vat_pence).toBe(2);
    const big = netForGross(300003, 20); // 250002.5 net: 250002 -> 300002, 250003 -> 300004
    expect(big.net_pence + big.vat_pence).toBe(300002);
  });
  it('the VAT is always the quote rule on the net', () => {
    for (const g of [1, 2, 99, 101, 12345, 99999]) for (const r of [5, 20]) {
      const p = netForGross(g, r);
      expect(p.vat_pence).toBe(priceOf({ qty: 1, unit_pence: p.net_pence, vat_rate: r }).vat_pence);
    }
  });
});

describe('splitting a gross amount across VAT rates', () => {
  it('adds up to the penny using a 0% part to take a penny 20% cannot reach', () => {
    const { parts, short_pence } = splitGross(9, [{ rate: 0, gross_pence: 50 }, { rate: 20, gross_pence: 50 }]);
    expect(short_pence).toBe(0);
    expect(parts.reduce((a, p) => a + p.net_pence + p.vat_pence, 0)).toBe(9);
  });
  it('mixed 5% and 20%: always to the penny across many amounts', () => {
    const basis = [{ rate: 5, gross_pence: 735000 }, { rate: 20, gross_pence: 264000 }];
    let shortCount = 0;
    for (let g = 1000; g < 1600; g++) {
      const { parts, short_pence } = splitGross(g, basis);
      expect(parts.reduce((a, p) => a + p.gross_pence, 0) + short_pence).toBe(g);
      if (short_pence) shortCount++;
    }
    expect(shortCount).toBe(0);
  });
  it('is deterministic: the same amount always splits the same way', () => {
    const basis = [{ rate: 5, gross_pence: 735000 }, { rate: 20, gross_pence: 264000 }];
    expect(splitGross(1234, basis)).toEqual(splitGross(1234, basis));
  });
  it('one rate alone may be a penny short, and says so', () => {
    expect(splitGross(3, [{ rate: 20, gross_pence: 100 }]).short_pence).toBe(1);
  });
});

describe('categories', () => {
  const pc = ['BS', 'PV'];
  it.each([
    ['Aiko 450W solar panels', 'panels', 'PV'],
    ['PV modules', 'panels', 'PV'],
    ['GivEnergy hybrid inverter', 'inverter', 'PV'],
    ['9.5kWh battery', 'battery', 'BS'],
    ['Zappi EV charger', 'ev_charger', 'EV'],
    ['Air source heat pump', 'heat_pump', 'HP'],
    ['ASHP commissioning', 'heat_pump', 'HP'],
    ['Infrared panel heaters', 'other', 'IR'],
    ['Scaffolding for the panels', 'scaffolding', 'PV'],
    ['Installation labour', 'labour', 'PV'],
    ['New consumer unit', 'electrical', 'AC'],
    ['Partial rewire', 'electrical', 'AC'],
    ['Bird mesh', 'default', null],
  ])('%s -> %s / %s', (d, cat, tech) => {
    expect(categorise(d, pc)).toEqual({ category: cat, tech_code: tech });
  });
  it("scaffold and labour take the project's first technology in the fixed order", () => {
    expect(categorise('Scaffold', ['HP', 'EV']).tech_code).toBe('EV');
    expect(categorise('Labour', []).tech_code).toBe(null);
  });
});

describe('dates', () => {
  it('London date of an instant, across BST and GMT', () => {
    expect(londonYmd(new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01');
    expect(londonYmd(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12-31');
  });
  it('adds calendar days', () => {
    expect(addDays('2026-12-25', 14)).toBe('2027-01-08');
    expect(addDays('2026-03-20', 14)).toBe('2026-04-03');
  });
});

describe('deposit invoice', () => {
  const single = quote(content(line('l1', 'Solar panels', 10, 20000, 0), line('l2', 'Battery', 1, 300000, 0)), { deposit_pence: 125000 });

  it('one line for a single-rate quote, gross = deposit_pence, due on issue by default', () => {
    const d = buildDeposit(single, project, D);
    expect(d.kind).toBe('deposit');
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0]).toMatchObject({ description: 'Deposit for Solar and battery (Q-1004)', vat_rate: 0, net_pence: 125000, vat_pence: 0, category: 'deposit' });
    expect(d.totals.gross_pence).toBe(125000);
    expect(d.issue_date).toBe('2026-12-02');
    expect(d.due_date).toBe('2026-12-02');
    expect(isBlocked(d.warnings)).toBe(false);
  });

  it('terms_days moves the due date', () => {
    expect(buildDeposit(single, project, { ...D, terms_days: 7 }).due_date).toBe('2026-12-09');
  });

  it('a mixed-VAT quote: deposit split by each rate’s share of the gross, adding up to the deposit to the penny', () => {
    // 0% items: £7,000 gross; 20% items: £3,000 net -> £3,600 gross. Total £10,600.
    const q = quote(content(line('a', 'Solar panels', 1, 700000, 0), line('b', 'EV charger', 1, 300000, 20)), { deposit_pence: 265001 });
    const d = buildDeposit(q, project, D);
    expect(d.lines.map((l) => l.vat_rate)).toEqual([0, 20]);
    expect(d.totals.gross_pence).toBe(265001);
    const g0 = d.lines[0].net_pence + d.lines[0].vat_pence;
    const g20 = d.lines[1].net_pence + d.lines[1].vat_pence;
    // In proportion: 7000/10600 and 3600/10600 of £2,650.01, within a penny.
    expect(Math.abs(g0 - (265001 * 700000) / 1060000)).toBeLessThanOrEqual(1);
    expect(Math.abs(g20 - (265001 * 360000) / 1060000)).toBeLessThanOrEqual(1.5);
    expect(d.lines[1].vat_pence).toBe(priceOf(d.lines[1]).vat_pence);
  });

  it('5% and 20%: VAT per line by the quote rule, and the parts add up', () => {
    const q = quote(content(line('a', 'Heat pump', 1, 1000000, 5), line('b', 'Scaffold', 1, 123457, 20)), { deposit_pence: 333333 });
    const d = buildDeposit(q, project, D);
    expect(d.totals.gross_pence).toBe(333333);
    for (const l of d.lines) expect(l.vat_pence).toBe(Math.round((l.net_pence * l.vat_rate) / 100));
  });

  it('blocks with no deposit, an unaccepted quote, a deposit over the total, or a bad VAT rate', () => {
    expect(codes(buildDeposit(quote(single.content, { deposit_pence: null }), project, D).warnings)).toContain('no_deposit');
    expect(codes(buildDeposit({ ...single, status: 'sent' }, project, D).warnings)).toContain('no_accepted_quote');
    expect(codes(buildDeposit({ ...single, deposit_pence: 99_999_999 }, project, D).warnings)).toContain('deposit_over_total');
    const bad = buildDeposit(quote(content(line('a', 'Thing', 1, 1000, 17.5)), { deposit_pence: 100 }), project, D);
    expect(isBlocked(bad.warnings)).toBe(true);
    expect(codes(bad.warnings)).toContain('vat_rate');
  });

  it('warns when a deposit was already invoiced (or drafted), ignoring voids', () => {
    const raised = row({ lines: [iline('x', 1000, 0)] });
    expect(codes(buildDeposit(single, project, { ...D, prior: [raised] }).warnings)).toContain('deposit_exists');
    expect(codes(buildDeposit(single, project, { ...D, prior: [{ ...raised, status: 'void' }] }).warnings)).not.toContain('deposit_exists');
  });

  it('a deposit 20% cannot reach exactly is a penny under, with a note', () => {
    const q = quote(content(line('a', 'EV charger', 1, 100000, 20)), { deposit_pence: 3 });
    const d = buildDeposit(q, project, D);
    expect(d.totals.gross_pence).toBe(2);
    expect(codes(d.warnings)).toContain('deposit_rounded');
  });
});

describe('stage invoice', () => {
  const q = quote(content(line('a', 'Solar panels', 1, 1000000, 0)), { deposit_pence: 250000 });
  it('a percentage of the gross, rounded down to the penny (the HX-OG-05 rule)', () => {
    const qq = quote(content(line('a', 'Solar panels', 1, 1000001, 0)));
    const s = buildStage(qq, project, { label: 'Scaffold up', percent: 25 }, D);
    expect(s.totals.gross_pence).toBe(250000);
    expect(s.stage_label).toBe('Scaffold up');
    expect(s.due_date).toBe('2026-12-16');
    expect(s.lines[0].category).toBe('stage');
  });
  it('a fixed amount', () => {
    expect(buildStage(q, project, { label: 'Delivery', amount_pence: 400000 }, D).totals.gross_pence).toBe(400000);
  });
  it('blocks with no amount, or when deposits and stages would pass the quote total', () => {
    expect(codes(buildStage(q, project, { label: 'x' }, D).warnings)).toContain('no_amount');
    const dep = row({ lines: [iline('d', 700000, 0)] });
    expect(codes(buildStage(q, project, { label: 'x', amount_pence: 400000 }, { ...D, prior: [dep] }).warnings)).toContain('over_invoiced');
    // A draft deposit does not count.
    expect(codes(buildStage(q, project, { label: 'x', amount_pence: 400000 }, { ...D, prior: [{ ...dep, status: 'draft' }] }).warnings)).not.toContain('over_invoiced');
  });
  it('credit notes against a deposit or stage reduce what counts towards the quote', () => {
    const dep = row({ id: 'd0', lines: [iline('d', 500000, 0)] });
    const cn = row({ id: 'c0', kind: 'credit_note', credit_for: 'd0', lines: [iline('c', 500000, 0)] });
    expect(codes(buildStage(q, project, { label: 'x', amount_pence: 600000 }, { ...D, prior: [dep] }).warnings)).toContain('over_invoiced');
    const s = buildStage(q, project, { label: 'x', amount_pence: 600000 }, { ...D, prior: [dep, cn] });
    expect(isBlocked(s.warnings)).toBe(false);
    expect(s.totals.gross_pence).toBe(600000);
    // A voided credit note does not count.
    expect(codes(buildStage(q, project, { label: 'x', amount_pence: 600000 }, { ...D, prior: [dep, { ...cn, status: 'void' }] }).warnings)).toContain('over_invoiced');
  });
  it('warns when a stage with the same label is already drafted or raised, ignoring voids', () => {
    const st = row({ id: 's0', kind: 'stage', status: 'draft', stage_label: 'Delivery', lines: [iline('s', 100000, 0)] });
    expect(codes(buildStage(q, project, { label: ' delivery ', amount_pence: 100000 }, { ...D, prior: [st] }).warnings)).toContain('stage_exists');
    expect(codes(buildStage(q, project, { label: 'Scaffold', amount_pence: 100000 }, { ...D, prior: [st] }).warnings)).not.toContain('stage_exists');
    expect(codes(buildStage(q, project, { label: 'Delivery', amount_pence: 100000 }, { ...D, prior: [{ ...st, status: 'void' }] }).warnings)).not.toContain('stage_exists');
  });
  it('a deposit is blocked when it would take deposits and stages past the quote', () => {
    const st = row({ id: 's0', kind: 'stage', lines: [iline('s', 900000, 0)] });
    expect(codes(buildDeposit(q, project, { ...D, prior: [st] }).warnings)).toContain('over_invoiced');
  });
});

describe('final invoice', () => {
  const c = content(
    line('l1', 'Aiko solar panels', 12, 18050, 0, { detail: '450W' }),
    line('t1', 'A heading', 0, 0, 0, { text: true }),
    line('l2', 'Hybrid inverter', 1, 145000, 0),
    line('in', 'Our cable cost', 1, 5000, 0, { internal: true }),
    line('l3', 'EV charger', 1, 89999, 20),
    line('l4', 'Scaffolding', 1, 60000, 20),
  );
  const q = quote(c, { deposit_pence: 100000 });
  const quoteTotal = totalsOf(c);

  it('copies every charged quote line in full; leaves out text and internal lines', () => {
    const f = buildFinal(q, project, [], D);
    expect(f.lines.map((l) => l.quote_line_id)).toEqual(['l1', 'l2', 'l3', 'l4']);
    expect(f.lines[0]).toMatchObject({ kind: 'item', description: 'Aiko solar panels', detail: '450W', qty: 12, unit_pence: 18050, vat_rate: 0, category: 'panels', tech_code: 'PV' });
    expect(f.lines[3]).toMatchObject({ category: 'scaffolding', tech_code: 'PV' });
    expect(f.totals.net_pence).toBe(quoteTotal.net);
    expect(f.totals.vat_pence).toBe(quoteTotal.vat);
    expect(f.totals.gross_pence).toBe(quoteTotal.gross);
  });

  it('title has the HX project ref, quote number and install date', () => {
    const f = buildFinal(q, project, [], D);
    expect(f.title).toBe('Final invoice · HX-0198PVBS · Q-1004 · installed 12 November 2026');
    expect(codes(buildFinal(q, { ...project, install_at: null }, [], D).warnings)).toContain('no_install_date');
  });

  it('final = quote total - deposit - stages (raised ones only), including part-paid invoices', () => {
    const dep = buildDeposit(q, project, D);
    const depRow = row({ id: 'dep1', lines: dep.lines, status: 'part_paid', paid_pence: 5000, qbo_doc_number: '1042' });
    const stg = buildStage(q, project, { label: 'Scaffold up', amount_pence: 50000 }, D);
    const stgRow = row({ id: 'stg1', kind: 'stage', stage_label: 'Scaffold up', lines: stg.lines, status: 'paid', paid_pence: stg.totals.gross_pence, created_at: '2026-11-05T00:00:00Z', issue_date: '2026-11-05' });
    const draftStage = row({ id: 'stg2', kind: 'stage', lines: [iline('z', 99999, 0)], status: 'draft' });
    const voided = row({ id: 'dep0', lines: [iline('v', 12345, 0)], status: 'void' });
    const f = buildFinal(q, project, [depRow, stgRow, draftStage, voided], D);
    expect(f.totals.gross_pence).toBe(quoteTotal.gross - dep.totals.gross_pence - stg.totals.gross_pence);
    const ded = f.lines.filter((l) => l.kind === 'deduction');
    expect(ded.map((l) => l.deducts_invoice_id)).toEqual([...dep.lines.map(() => 'dep1'), ...stg.lines.map(() => 'stg1')]);
    expect(ded[0].description).toBe('Less deposit invoiced invoice 1042');
    expect(ded.every((l) => l.net_pence < 0 && l.unit_pence === l.net_pence)).toBe(true);
    // Deductions carry the rates they were raised at, and reverse exactly the VAT charged.
    expect(ded.filter((l) => l.deducts_invoice_id === 'dep1').map((l) => [l.vat_rate, -l.vat_pence])).toEqual(dep.lines.map((l) => [l.vat_rate, l.vat_pence]));
    expect(codes(f.warnings)).toContain('draft_not_deducted');
    expect(isBlocked(f.warnings)).toBe(false);
  });

  it('a credit note against a deposit reduces the deduction', () => {
    const depRow = row({ id: 'dep1', lines: [iline('d0', 100000, 0)] });
    const cn = row({ id: 'cn1', kind: 'credit_note', credit_for: 'dep1', lines: [iline('c0', 20000, 0)] });
    const f = buildFinal(q, project, [depRow, cn], D);
    expect(f.totals.gross_pence).toBe(quoteTotal.gross - 80000);
    // A draft or voided credit note changes nothing.
    expect(buildFinal(q, project, [depRow, { ...cn, status: 'draft' }], D).totals.gross_pence).toBe(quoteTotal.gross - 100000);
  });

  it('blocks when the balance would be negative, with no accepted quote, or when a final was already raised', () => {
    const big = row({ id: 'dep1', lines: [iline('d0', 99_000_000, 0)] });
    expect(codes(buildFinal(q, project, [big], D).warnings)).toContain('negative_balance');
    const none = buildFinal(null, project, [], D);
    expect(none.lines).toEqual([]);
    expect(codes(none.warnings)).toContain('no_accepted_quote');
    expect(isBlocked(buildFinal({ ...q, status: 'sent' }, project, [], D).warnings)).toBe(true);
    expect(codes(buildFinal(q, project, [row({ id: 'f1', kind: 'final', lines: [iline('f', 1, 0)] })], D).warnings)).toContain('final_exists');
  });

  it('warns about lines with no category', () => {
    const f = buildFinal(quote(content(line('a', 'Bird mesh', 1, 100, 0))), project, [], D);
    expect(f.warnings.find((w) => w.code === 'no_category')?.level).toBe('warn');
  });
});

describe('credit note', () => {
  const inv = row({ id: 'inv1', kind: 'final', status: 'sent', qbo_doc_number: '1050', lines: [iline('a', 100000, 0, { category: 'panels' }), iline('b', 50000, 20, { category: 'ev_charger' })] });

  it('chosen lines in full, positive, on a credit_note', () => {
    const c = buildCreditNote(inv, { ...D, lines: ['b'], reason: 'Charger not fitted' });
    expect(c.kind).toBe('credit_note');
    expect(c.credit_for).toBe('inv1');
    expect(c.lines).toHaveLength(1);
    expect(c.totals).toMatchObject({ net_pence: 50000, vat_pence: 10000, gross_pence: 60000 });
    expect(c.title).toBe('Credit note for invoice 1050: Charger not fitted');
    expect(isBlocked(c.warnings)).toBe(false);
  });

  it('an amount, split by rate as the invoice was', () => {
    const c = buildCreditNote(inv, { ...D, amount_pence: 16000, reason: 'Goodwill' });
    expect(c.totals.gross_pence).toBe(16000);
    expect(c.lines.map((l) => l.vat_rate)).toEqual([0, 20]);
    expect(c.lines.every((l) => l.net_pence > 0)).toBe(true);
  });

  it('nothing chosen: everything not yet credited', () => {
    const prior = row({ id: 'cn0', kind: 'credit_note', credit_for: 'inv1', lines: [iline('x', 10000, 0)] });
    expect(buildCreditNote(inv, { ...D, reason: 'Cancelled', priorCredits: [prior] }).totals.gross_pence).toBe(inv.gross_pence - 10000);
  });

  it('blocks: no reason, over the invoice, a draft, a void, a deduction line', () => {
    expect(codes(buildCreditNote(inv, { ...D, lines: ['a'], reason: ' ' }).warnings)).toContain('no_reason');
    expect(codes(buildCreditNote(inv, { ...D, amount_pence: inv.gross_pence + 1, reason: 'x' }).warnings)).toContain('over_credit');
    expect(codes(buildCreditNote({ ...inv, status: 'draft' }, { ...D, reason: 'x' }).warnings)).toContain('credit_of_draft');
    expect(codes(buildCreditNote({ ...inv, status: 'void' }, { ...D, reason: 'x' }).warnings)).toContain('credit_of_void');
    const withDed = { ...inv, lines: [...inv.lines, iline('d', -1000, 0, { kind: 'deduction' })] };
    expect(codes(buildCreditNote(withDed, { ...D, lines: ['d'], reason: 'x' }).warnings)).toContain('credit_deduction');
  });
});

describe('editing a draft', () => {
  const draft = { id: 'f1', project_id: 'p1', stage_label: null, credit_for: null, kind: 'final' as const, issue_date: '2026-12-02', due_date: '2026-12-16', warnings: [{ level: 'warn' as const, code: 'no_install_date', message: 'x' }], lines: [iline('a', 1000, 20, { category: 'panels' }), iline('d', -500, 20, { kind: 'deduction', vat_pence: -100 })] };

  it('reprices item lines by the quote rule, keeps deductions as built, recomputes totals', () => {
    const r = applyDraftPatch(draft, { lines: [{ id: 'a', description: 'Solar panels', qty: 3, unit_pence: 333, vat_rate: 20, net_pence: 1, vat_pence: 999999 }, { kind: 'deduction', description: 'forged', qty: 1, unit_pence: -999999, vat_rate: 0 }] }, ['PV'], {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.fields.lines).toHaveLength(2);
    expect(r.fields.lines[0]).toMatchObject({ net_pence: 999, vat_pence: 200, category: 'panels', tech_code: 'PV' });
    expect(r.fields.lines[1]).toEqual(draft.lines[1]);
    expect(r.fields.gross_pence).toBe(totalsOfLines(r.fields.lines).gross_pence);
    expect(r.fields.warnings.map((w) => w.code)).toContain('no_install_date');
  });

  it('refuses bad VAT, bad prices, bad dates and a due date before the issue date', () => {
    expect(applyDraftPatch(draft, { lines: [{ description: 'x', qty: 1, unit_pence: 100, vat_rate: 17.5 }] }, [], {}).ok).toBe(false);
    expect(applyDraftPatch(draft, { lines: [{ description: 'x', qty: 1, unit_pence: 1.5, vat_rate: 0 }] }, [], {}).ok).toBe(false);
    expect(applyDraftPatch(draft, { lines: [{ description: '', qty: 1, unit_pence: 1, vat_rate: 0 }] }, [], {}).ok).toBe(false);
    expect(applyDraftPatch(draft, { due_date: '2026-02-30' }, [], {}).ok).toBe(false);
    expect(applyDraftPatch(draft, { due_date: '2026-12-01' }, [], {}).ok).toBe(false);
    expect(applyDraftPatch(draft, { title: '  ' }, [], {}).ok).toBe(false);
  });

  // A credit note against a £12.00 deposit (£10 + VAT), saved as a draft for £6.00.
  const dep12 = row({ id: 'dep', kind: 'deposit', status: 'sent', lines: [iline('d', 1000, 20)] });
  const cnDraft = row({ id: 'cn1', kind: 'credit_note', status: 'draft', credit_for: 'dep', lines: [iline('c', 500, 20)] });
  const ln = (unit: number, rate = 20) => [{ description: 'Credit', qty: 1, unit_pence: unit, vat_rate: rate, category: 'deposit' }];

  it('a credit note edited above what is left on the invoice is blocked, and below it is not', () => {
    const over = applyDraftPatch(cnDraft, { lines: ln(500000) }, [], { invoice: dep12, prior: [dep12, cnDraft] });
    expect(over.ok && over.fields.gross_pence).toBe(600000);
    expect(over.ok && codes(over.fields.warnings)).toContain('over_credit');
    expect(over.ok && isBlocked(over.fields.warnings)).toBe(true);
    const under = applyDraftPatch({ ...cnDraft, warnings: [{ level: 'block', code: 'over_credit', message: 'stale' }] }, { lines: ln(1000) }, [], { invoice: dep12, prior: [dep12, cnDraft] });
    expect(under.ok && codes(under.fields.warnings)).not.toContain('over_credit');
    expect(under.ok && isBlocked(under.fields.warnings)).toBe(false);
    // Another credit note already against it counts; the draft itself does not.
    const other = row({ id: 'cn0', kind: 'credit_note', status: 'sent', credit_for: 'dep', lines: [iline('c', 500, 20)] });
    const both = applyDraftPatch(cnDraft, { lines: ln(600) }, [], { invoice: dep12, prior: [dep12, other, cnDraft] });
    expect(both.ok && codes(both.fields.warnings)).toContain('over_credit');
  });

  it('a credit note whose invoice cannot be found is blocked on edit', () => {
    const r = applyDraftPatch(cnDraft, { lines: ln(100) }, [], {});
    expect(r.ok && codes(r.fields.warnings)).toContain('no_source');
  });

  const q10k = quote(content(line('a', 'Solar panels', 1, 1000000, 0)), { deposit_pence: 250000 });
  const depDraft = row({ id: 'dd', kind: 'deposit', status: 'draft', lines: [iline('d', 250000, 0)] });

  it('a deposit edited above the quote is blocked; edited back down the stale block goes', () => {
    const over = applyDraftPatch(depDraft, { lines: ln(1500000, 0) }, [], { quote: q10k, prior: [depDraft] });
    expect(over.ok && codes(over.fields.warnings)).toContain('deposit_over_total');
    if (!over.ok) return;
    const back = applyDraftPatch({ ...depDraft, warnings: over.fields.warnings }, { lines: ln(300000, 0) }, [], { quote: q10k, prior: [depDraft] });
    expect(back.ok && isBlocked(back.fields.warnings)).toBe(false);
  });

  it('a stage edited so deposits and stages pass the quote is blocked (net of credit notes)', () => {
    const dep = row({ id: 'd0', kind: 'deposit', status: 'sent', lines: [iline('d', 500000, 0)] });
    const st = row({ id: 's1', kind: 'stage', status: 'draft', stage_label: 'Delivery', lines: [iline('s', 100000, 0)] });
    const over = applyDraftPatch(st, { lines: ln(600000, 0) }, [], { quote: q10k, prior: [dep, st] });
    expect(over.ok && codes(over.fields.warnings)).toContain('over_invoiced');
    const cn = row({ id: 'c0', kind: 'credit_note', status: 'sent', credit_for: 'd0', lines: [iline('c', 500000, 0)] });
    const ok = applyDraftPatch(st, { lines: ln(600000, 0) }, [], { quote: q10k, prior: [dep, cn, st] });
    expect(ok.ok && isBlocked(ok.fields.warnings)).toBe(false);
    // No quote to check against: blocked.
    expect(codes((applyDraftPatch(st, { lines: ln(1, 0) }, [], { prior: [st] }) as { ok: true; fields: { warnings: { code: string }[] } }).fields.warnings)).toContain('no_source');
  });

  it('only unpushed drafts may be deleted', () => {
    expect(mayDelete({ status: 'draft', qbo_invoice_id: null, push_request_id: null })).toBe(true);
    expect(mayDelete({ status: 'draft', qbo_invoice_id: null, push_request_id: 'hap-inv-x-v1' })).toBe(false);
    expect(mayDelete({ status: 'pushed', qbo_invoice_id: '12', push_request_id: 'k' })).toBe(false);
  });
});
