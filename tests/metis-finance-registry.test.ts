import { describe, expect, it, vi } from 'vitest';

// runTool makes a client up front; any read or write through it fails the test.
const touched: string[] = [];
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: (t: string) => { touched.push(t); throw new Error('no database in tests'); } }) }));

import { FINANCE_TOOLS, NEVER_TOOLS } from '@/lib/assistant/finance-tools';
import { STRICT_TOOLS } from '@/lib/assistant/run';
import { runTool, TOOLS } from '@/lib/assistant/tools';

/**
 * Metis can prepare and draft; she cannot push to QuickBooks, send an invoice, record a payment, issue a credit note or
 * change a QuickBooks customer. Those are buttons a person clicks, so no tool for them may exist.
 */
const me = { id: '00000000-0000-0000-0000-000000000001', name: 'Esther' };

describe('Metis finance tools are registered, and nothing that writes to QuickBooks or sends is', () => {
  it('the three finance tools are in Metis’s toolset', () => {
    const names = TOOLS.map((t) => t.name);
    for (const t of FINANCE_TOOLS) expect(names).toContain(t.name);
    expect(FINANCE_TOOLS.map((t) => t.name)).toEqual(['finance_lookup', 'prepare_invoice', 'draft_payment_chaser']);
  });

  it('no tool pushes, sends, records a payment, credits, voids, deletes or changes a QuickBooks customer', () => {
    const names = TOOLS.map((t) => t.name);
    for (const n of NEVER_TOOLS) expect(names).not.toContain(n);
    const bad = names.filter((n) => /push|send|payment|credit|void|qbo|quickbooks|refund/i.test(n) && n !== 'draft_payment_chaser');
    expect(bad).toEqual([]);
  });

  it.each([...NEVER_TOOLS])('calling %s gets "Unknown tool" and does nothing', async (name) => {
    const actions: unknown[] = [];
    expect(await runTool(name, {}, me, actions as never)).toBe(`Unknown tool ${name}`);
    expect(actions).toEqual([]);
    expect(touched).toEqual([]);
  });

  it('prepare_invoice offers no credit note, and the descriptions forbid Metis working out figures', () => {
    const prep = FINANCE_TOOLS.find((t) => t.name === 'prepare_invoice')!;
    const kind = (prep.input_schema as { properties: Record<string, { enum?: string[] }> }).properties.kind;
    expect(kind.enum).toEqual(['deposit', 'stage', 'final']);
    for (const t of FINANCE_TOOLS.filter((x) => x.name !== 'draft_payment_chaser')) expect(t.description).toMatch(/Never add, subtract, average, round, estimate or invent a figure/);
    for (const t of FINANCE_TOOLS) expect(t.description).toMatch(/Finance portal users only/);
    expect(FINANCE_TOOLS.find((t) => t.name === 'draft_payment_chaser')!.description).toMatch(/nothing is sent/);
  });

  it('the finance tools run non-strict, like the other newer tools', () => {
    for (const t of FINANCE_TOOLS) expect(STRICT_TOOLS.has(t.name)).toBe(false);
  });
});
