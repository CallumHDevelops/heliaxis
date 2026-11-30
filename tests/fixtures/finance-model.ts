import { buildForecast } from '@/lib/vfd/forecast';
import { bankBalance, concentration, dueThisWeek, partyBalances, pnlForPeriod, totalAgeing, type Doc } from '@/lib/vfd/metrics';
import { DEFAULT_SETTINGS } from '@/lib/finance/settings';
import { buildPipeline } from '@/lib/finance/pipeline';
import { parsePnl } from '@/lib/qbo/reports';
import type { FinanceModel } from '@/lib/finance/read-model';
import pnlFixture from './qbo-pnl.json';

/** A small fictional company, as the read model would build it from QuickBooks. */
const TODAY = '2026-11-30';
const doc = (o: Partial<Doc>): Doc => ({ qbo_id: Math.random().toString(36).slice(2, 7), doc_number: null, txn_date: '2026-10-01', due_date: null, total_pence: 0, balance_pence: 0, party_id: 'c1', party_name: 'Customer', active: true, ...o });

export function fixtureModel(): FinanceModel {
  const accounts = [doc({ qbo_id: 'a1', party_name: 'Current', total_pence: 5_445_825, doc: { AccountType: 'Bank' } }), doc({ qbo_id: 'a2', party_name: 'Visa', total_pence: -321_000, doc: { AccountType: 'Credit Card' } })];
  const openInvoices = [
    doc({ qbo_id: 'i1', doc_number: '1042', party_id: 'c1', party_name: 'HX-0183 · Henry Price', total_pence: 724_680, balance_pence: 724_680, due_date: '2026-12-03', txn_date: '2026-11-19' }),
    doc({ qbo_id: 'i2', doc_number: '1031', party_id: 'c2', party_name: 'HX-0114 · What! Stores Cwmbran', total_pence: 1_200_000, balance_pence: 800_000, due_date: '2026-10-20', txn_date: '2026-10-06' }),
    doc({ qbo_id: 'i3', doc_number: '1010', party_id: 'c3', party_name: 'HX-0113 · Craig Preece', total_pence: 250_000, balance_pence: 250_000, due_date: '2026-08-15', txn_date: '2026-08-01' }),
  ];
  const openBills = [
    doc({ qbo_id: 'b1', doc_number: 'INV-77', party_id: 's1', party_name: 'Pentland Solar', total_pence: 480_000, balance_pence: 480_000, due_date: '2026-12-02', txn_date: '2026-11-02' }),
    doc({ qbo_id: 'b2', doc_number: 'S-9', party_id: 's2', party_name: 'Scaffold Co', total_pence: 150_000, balance_pence: 150_000, due_date: '2026-11-20', txn_date: '2026-10-21' }),
    doc({ qbo_id: 'b3', doc_number: 'W-3', party_id: 's1', party_name: 'Pentland Solar', total_pence: 90_000, balance_pence: 90_000, due_date: '2027-01-10', txn_date: '2026-12-01' }),
  ];
  const bank = bankBalance(accounts);
  const parties = partyBalances(openInvoices, [], TODAY, []);
  const suppParties = partyBalances(openBills, [], TODAY);
  const monthly = parsePnl(pnlFixture as never);
  const forecast = buildForecast({ today: TODAY, bank_pence: bank.total, invoices: openInvoices, bills: openBills, minimum_balance_pence: 6_000_000, recurring: [{ name: 'Payroll', amount_pence: 900_000, frequency: 'monthly', next_date: '2026-12-28' }] });
  return {
    today: TODAY,
    settings: { ...DEFAULT_SETTINGS, minimum_balance_pence: 6_000_000 },
    freshness: { syncedAt: '2026-11-30T13:05:00Z', reportsAt: '2026-11-30T02:00:00Z', stale: false, connected: true },
    hasData: true,
    bank,
    customers: { parties, ageing: totalAgeing(parties), debtorDays: 41.5, avgDaysToPay: 18.2, concentration: concentration(parties), reportTotal: totalAgeing(parties).total },
    suppliers: { parties: suppParties, ageing: totalAgeing(suppParties), week: dueThisWeek(openBills, TODAY), reportTotal: totalAgeing(suppParties).total + 100 },
    openInvoices,
    openBills,
    forecast,
    pnl: { now: pnlForPeriod(monthly, '2026-09-01', '2026-10-31'), prev: pnlForPeriod(monthly, '2026-09-01', '2026-09-30'), byClass: null, monthly, fetchedAt: '2026-11-30T02:00:00Z', error: null },
  };
}

export const fixturePipeline = () =>
  buildPipeline(
    [{ id: 'p1', stage: 'lead', kind: 'lead', install_at: null }, { id: 'p2', stage: 'quote_sent', kind: 'lead', install_at: null }, { id: 'p3', stage: 'won', kind: 'project', install_at: null }],
    [{ project_id: 'p2', status: 'sent', sent_at: '2026-11-20T10:00:00Z', content: { intro: '', terms: '', blocks: [{ id: 'b', type: 'items', heading: '', lines: [{ id: 'l', description: 'x', qty: 1, unit_pence: 1_000_000, vat_rate: 0, cost_pence: 0, mode: 'manual', markup: 0 }] }] } as never }],
  );
