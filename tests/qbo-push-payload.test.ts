import { describe, expect, it } from 'vitest';
import { exactLine, longDate, toQboCreditMemo, toQboDocument, toQboInvoice, type PayloadRefs } from '@/lib/qbo/invoice-payload';
import { invoice, line, MAPS } from './qbo-push-fixtures';

const refs: PayloadRefs = { projectQboId: '201', projectRef: 'HX-0198PVBS', quoteNumber: 'Q-0007', installDate: '2027-01-12T08:00:00Z', bankRefHint: 'HX-0198PVBS', firstTechCode: 'PV' };

const ok = <T,>(r: { payload: T; warnings: string[] } | { blocked: string[] }) => {
  if ('blocked' in r) throw new Error(`blocked: ${r.blocked.join(' | ')}`);
  return r;
};

describe('toQboInvoice', () => {
  it('sends tax-exclusive lines in pounds, to the project sub-customer, with item, tax code and class from the maps', () => {
    const inv = invoice([
      line({ id: 'a', qty: 12, unit_pence: 12345, net_pence: 148140, vat_rate: 0, vat_pence: 0, category: 'panels', tech_code: 'PV' }),
      line({ id: 'b', description: 'Battery', qty: 1, unit_pence: 400000, net_pence: 400000, vat_rate: 20, vat_pence: 80000, category: 'battery', tech_code: 'BS' }),
    ]);
    const { payload, warnings } = ok(toQboInvoice(inv, MAPS, refs));
    expect(payload.GlobalTaxCalculation).toBe('TaxExcluded');
    expect(payload.CustomerRef).toEqual({ value: '201' });
    expect(payload.TxnDate).toBe('2027-01-20');
    expect(payload.DueDate).toBe('2027-02-03');
    expect(payload.Line[0]).toEqual({
      DetailType: 'SalesItemLineDetail',
      Amount: 1481.4,
      Description: 'Solar PV system',
      SalesItemLineDetail: { ItemRef: { value: '51', name: 'Panels' }, Qty: 12, UnitPrice: 123.45, TaxCodeRef: { value: '3', name: 'No VAT' }, ClassRef: { value: '700', name: 'PV Solar' } },
    });
    // 'battery' has no item of its own: the default item is used.
    expect(payload.Line[1].SalesItemLineDetail.ItemRef.value).toBe('50');
    expect(payload.Line[1].SalesItemLineDetail.TaxCodeRef.value).toBe('1');
    expect(payload.Line[1].SalesItemLineDetail.ClassRef?.value).toBe('701');
    expect(warnings).toEqual([]);
  });

  it('never sends a DocNumber: QuickBooks numbers invoices', () => {
    const { payload } = ok(toQboInvoice(invoice(), MAPS, refs));
    expect('DocNumber' in payload).toBe(false);
    expect(JSON.stringify(payload)).not.toContain('DocNumber');
  });

  it('an unmapped VAT rate blocks the push and names the rate; it never falls back to another tax code', () => {
    const maps = { ...MAPS, tax: { '20': MAPS.tax['20'] } };
    const inv = invoice([line({ vat_rate: 5, vat_pence: 25000 }), line({ id: 'z', vat_rate: 0 }), line({ id: 'y', vat_rate: 20, vat_pence: 100000 })]);
    const r = toQboInvoice(inv, maps, refs);
    expect('blocked' in r).toBe(true);
    const reasons = (r as { blocked: string[] }).blocked;
    expect(reasons.some((x) => x.startsWith('VAT rate 5%'))).toBe(true);
    expect(reasons.some((x) => x.startsWith('VAT rate 0%'))).toBe(true);
    expect(reasons.some((x) => x.startsWith('VAT rate 20%'))).toBe(false);
  });

  it('deduction lines go as negative amounts on the deposit item, and must be negative', () => {
    const inv = invoice([
      line({ net_pence: 1000000, unit_pence: 1000000, vat_rate: 0 }),
      line({ id: 'd', kind: 'deduction', description: 'Less deposit (invoice 1042)', qty: 1, unit_pence: -250000, net_pence: -250000, vat_rate: 0, vat_pence: 0, category: 'deposit', tech_code: null, deducts_invoice_id: 'x' }),
    ]);
    const { payload } = ok(toQboInvoice(inv, MAPS, refs));
    expect(payload.Line[1].Amount).toBe(-2500);
    expect(payload.Line[1].SalesItemLineDetail).toMatchObject({ Qty: 1, UnitPrice: -2500, ItemRef: { value: '59' } });

    const positive = invoice([line(), line({ id: 'd', kind: 'deduction', unit_pence: 100, net_pence: 100, category: 'deposit' })]);
    expect((toQboInvoice(positive, MAPS, refs) as { blocked: string[] }).blocked.join(' ')).toMatch(/deduction but is not below zero/);

    const noDepositItem = { ...MAPS, item: { default: MAPS.item.default } };
    expect((toQboInvoice(inv, noDepositItem, refs) as { blocked: string[] }).blocked.join(' ')).toMatch(/no QuickBooks item for "deposit"/);
  });

  it('a fractional quantity that does not come to a whole penny is sent as 1 × the net, and says so', () => {
    // 1.5 × £3.33 = £4.995: the line's net is £5.00. QuickBooks would reject Qty 1.5 × UnitPrice 3.33 with Amount 5.00.
    const inv = invoice([line({ qty: 1.5, unit_pence: 333, net_pence: 500 })]);
    const { payload, warnings } = ok(toQboInvoice(inv, MAPS, refs));
    expect(payload.Line[0].Amount).toBe(5);
    expect(payload.Line[0].SalesItemLineDetail.Qty).toBe(1);
    expect(payload.Line[0].SalesItemLineDetail.UnitPrice).toBe(5);
    expect(payload.Line[0].Description).toContain('(1.5 × £3.33)');
    expect(warnings[0]).toMatch(/sent as 1 × £5\.00/);
    // A fractional quantity that does come to whole pence is sent as it is.
    const fine = ok(toQboInvoice(invoice([line({ qty: 2.5, unit_pence: 200, net_pence: 500 })]), MAPS, refs));
    expect(fine.payload.Line[0].SalesItemLineDetail).toMatchObject({ Qty: 2.5, UnitPrice: 2 });
    expect(fine.warnings).toEqual([]);
  });

  it('Amount equals Qty × UnitPrice to the penny on every line it sends', () => {
    const inv = invoice([line({ qty: 3, unit_pence: 3333, net_pence: 9999 }), line({ id: 'b', qty: 0.25, unit_pence: 1234, net_pence: 309 }), line({ id: 'c', qty: 7, unit_pence: 1, net_pence: 7 })]);
    const { payload } = ok(toQboInvoice(inv, MAPS, refs));
    for (const l of payload.Line) expect(Math.round(l.SalesItemLineDetail.Qty * l.SalesItemLineDetail.UnitPrice * 100)).toBe(Math.round(l.Amount * 100));
  });

  it('an unmapped class is left off the line, with a warning, and does not block', () => {
    const inv = invoice([line({ tech_code: 'HP' }), line({ id: 'b', tech_code: 'HP' })]);
    const { payload, warnings } = ok(toQboInvoice(inv, MAPS, refs));
    expect(payload.Line[0].SalesItemLineDetail.ClassRef).toBeUndefined();
    expect(warnings).toEqual(['Technology HP has no QuickBooks class: its lines are sent without one.']);
  });

  it('a line with no technology takes the project’s first technology for its class', () => {
    const { payload } = ok(toQboInvoice(invoice([line({ tech_code: null })]), MAPS, { ...refs, firstTechCode: 'BS' }));
    expect(payload.Line[0].SalesItemLineDetail.ClassRef?.value).toBe('701');
  });

  it('the notes carry the HX project ref, the HAP invoice id, the quote, the install date and the bank-reference instruction', () => {
    const { payload } = ok(toQboInvoice(invoice(), MAPS, refs));
    expect(payload.PrivateNote).toContain('HX-0198PVBS');
    expect(payload.PrivateNote).toContain('33333333-3333-4333-8333-333333333333');
    expect(payload.CustomerMemo.value).toContain('Project HX-0198PVBS · Quote Q-0007 · Installation 12 January 2027');
    expect(payload.CustomerMemo.value).toContain('please use the invoice number and HX-0198PVBS as your bank reference');
    expect(payload.CustomerMemo.value.length).toBeLessThanOrEqual(1000);
  });

  it('refuses an invoice that does not add up, has no dates, has no project in QuickBooks, or is below zero', () => {
    const bad = invoice([line()], { net_pence: 1 });
    expect((toQboInvoice(bad, MAPS, refs) as { blocked: string[] }).blocked[0]).toMatch(/does not add up/);
    expect((toQboInvoice(invoice([line()], { issue_date: null }), MAPS, refs) as { blocked: string[] }).blocked).toContain('The invoice has no issue date.');
    expect((toQboInvoice(invoice([line()], { due_date: null }), MAPS, refs) as { blocked: string[] }).blocked).toContain('The invoice has no due date.');
    expect((toQboInvoice(invoice(), MAPS, { ...refs, projectQboId: '' }) as { blocked: string[] }).blocked).toContain('The project is not in QuickBooks yet.');
    const negative = invoice([line({ kind: 'deduction', unit_pence: -100, net_pence: -100, category: 'deposit' })]);
    expect((toQboInvoice(negative, MAPS, refs) as { blocked: string[] }).blocked.join(' ')).toMatch(/below zero: raise a credit note/);
    expect((toQboInvoice(invoice([]), MAPS, refs) as { blocked: string[] }).blocked).toContain('The invoice has no lines.');
  });
});

describe('toQboCreditMemo', () => {
  const cn = invoice([line({ unit_pence: 10000, net_pence: 10000, vat_rate: 20, vat_pence: 2000 })], { kind: 'credit_note', credit_for: 'orig' });

  it('a credit note becomes a CreditMemo (no due date, no payment instruction), naming the invoice it corrects', () => {
    const d = toQboDocument(cn, MAPS, { ...refs, creditForDocNumber: '1042' });
    expect(d.entity).toBe('CreditMemo');
    const { payload } = ok(d.result);
    expect('DueDate' in payload).toBe(false);
    expect(payload.Line[0].Amount).toBe(100);
    expect(payload.CustomerMemo.value).toContain('Credit for invoice 1042');
    expect(payload.CustomerMemo.value).not.toContain('bank reference');
    expect(payload.PrivateNote).toContain('credits 1042');
  });

  it('credit note lines are positive; an invoice is never sent as a credit memo or the other way round', () => {
    const neg = invoice([line({ unit_pence: -100, net_pence: -100 })], { kind: 'credit_note' });
    expect((toQboCreditMemo(neg, MAPS, refs) as { blocked: string[] }).blocked.join(' ')).toMatch(/credit note amounts are positive/);
    expect('blocked' in toQboCreditMemo(invoice(), MAPS, refs)).toBe(true);
    expect('blocked' in toQboInvoice(cn, MAPS, refs)).toBe(true);
    expect(toQboDocument(invoice(), MAPS, refs).entity).toBe('Invoice');
  });
});

describe('helpers', () => {
  it('exactLine is to the penny, tolerant of binary fractions', () => {
    expect(exactLine(1.1, 300, 330)).toBe(true); // 1.1 × 300 = 330.00000000000006 in floating point
    expect(exactLine(1.5, 333, 500)).toBe(false);
    expect(exactLine(1.5, 333, 499)).toBe(false);
    expect(exactLine(3, 3333, 9999)).toBe(true);
  });
  it('longDate gives the UK date', () => {
    expect(longDate('2027-01-12')).toBe('12 January 2027');
    expect(longDate('2026-06-30T23:30:00Z')).toBe('1 July 2026'); // BST
  });
});
