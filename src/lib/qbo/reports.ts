import { toPence } from './money';

/**
 * QuickBooks report JSON → plain rows. Pure. A report is { Header, Columns: { Column: [...] }, Rows: { Row: [...] } };
 * a "Section" row has a Header, child Rows and a Summary; a "Data" row has ColData. Every figure goes through toPence.
 */

type Col = { value?: string; id?: string };
type Row = { type?: string; group?: string; Header?: { ColData?: Col[] }; Summary?: { ColData?: Col[] }; ColData?: Col[]; Rows?: { Row?: Row[] } };
export type Report = { Header?: Record<string, unknown>; Columns?: { Column?: { ColTitle?: string; ColType?: string; MetaData?: { Name: string; Value: string }[] }[] }; Rows?: { Row?: Row[] } };

export type PnlColumn = { title: string; start: string | null; end: string | null };
export type PnlGroup = 'Income' | 'COGS' | 'GrossProfit' | 'Expenses' | 'NetOperatingIncome' | 'OtherIncome' | 'OtherExpenses' | 'NetOtherIncome' | 'NetIncome';
export type PnlLine = { name: string; values: number[] };
export type Pnl = {
  columns: PnlColumn[];
  /** Section totals (one value per column, pence). Missing sections are zeros. */
  totals: Record<PnlGroup, number[]>;
  /** The lines inside Income, COGS and Expenses (by name) for the category tables. */
  lines: Record<'Income' | 'COGS' | 'Expenses', PnlLine[]>;
};

const GROUPS: PnlGroup[] = ['Income', 'COGS', 'GrossProfit', 'Expenses', 'NetOperatingIncome', 'OtherIncome', 'OtherExpenses', 'NetOtherIncome', 'NetIncome'];

const cells = (c?: Col[]) => (c ?? []).map((x) => toPence(x.value));

export function parsePnl(rep: Report): Pnl {
  const cols = (rep.Columns?.Column ?? []).map((c) => ({
    title: c.ColTitle ?? '',
    type: c.ColType,
    start: c.MetaData?.find((m) => m.Name === 'StartDate')?.Value ?? null,
    end: c.MetaData?.find((m) => m.Name === 'EndDate')?.Value ?? null,
  }));
  const money = cols.map((c, i) => ({ c, i })).filter((x) => x.i > 0 && x.c.type !== 'String' || x.i > 0); // everything after the label column
  const idx = money.map((x) => x.i);
  const columns: PnlColumn[] = idx.map((i) => ({ title: cols[i].title, start: cols[i].start, end: cols[i].end }));
  const zero = () => Array<number>(idx.length).fill(0);
  const totals = Object.fromEntries(GROUPS.map((g) => [g, zero()])) as Record<PnlGroup, number[]>;
  const lines: Pnl['lines'] = { Income: [], COGS: [], Expenses: [] };

  const pick = (c?: Col[]) => idx.map((i) => toPence(c?.[i]?.value));
  for (const row of rep.Rows?.Row ?? []) {
    const g = row.group as PnlGroup | undefined;
    if (!g || !GROUPS.includes(g)) continue;
    totals[g] = pick((row.Summary ?? row).ColData);
    if (g === 'Income' || g === 'COGS' || g === 'Expenses') {
      for (const r of row.Rows?.Row ?? []) {
        const data = r.ColData ?? r.Summary?.ColData ?? r.Header?.ColData;
        const name = data?.[0]?.value;
        if (name && (r.type === 'Data' || r.type === 'Section')) lines[g].push({ name, values: pick(r.type === 'Section' ? (r.Summary?.ColData ?? data) : data) });
      }
    }
  }
  return { columns, totals, lines };
}

export type AgedRow = { name: string; id: string | null; buckets: number[]; total: number };
export type Aged = { columns: string[]; rows: AgedRow[]; total: number };

/** AgedReceivables / AgedPayables (summary by customer or vendor). Columns after the name: Current, 1–30, 31–60, 61–90, 91 and over, Total. */
export function parseAged(rep: Report): Aged {
  const cols = (rep.Columns?.Column ?? []).slice(1).map((c) => c.ColTitle ?? '');
  const rows: AgedRow[] = [];
  let total = 0;
  for (const r of rep.Rows?.Row ?? []) {
    if (r.type === 'Data' && r.ColData?.length) {
      const v = cells(r.ColData.slice(1));
      rows.push({ name: r.ColData[0].value ?? '', id: r.ColData[0].id ?? null, buckets: v.slice(0, -1), total: v[v.length - 1] ?? 0 });
    } else if (r.group === 'GrandTotal' && r.Summary?.ColData) {
      const v = cells(r.Summary.ColData.slice(1));
      total = v[v.length - 1] ?? 0;
    }
  }
  return { columns: cols, rows, total };
}

export type BalanceSheet = Record<'cash' | 'debtors' | 'creditors' | 'vat' | 'loans' | 'netAssets', number | null>;

/** A few headline lines from the balance sheet, matched by their account names (null if QuickBooks has no such line). */
export function parseBalanceSheet(rep: Report): BalanceSheet {
  const found: { name: string; v: number }[] = [];
  const walk = (rows?: Row[]) => {
    for (const r of rows ?? []) {
      const d = r.ColData ?? r.Summary?.ColData ?? r.Header?.ColData;
      if (d?.[0]?.value) found.push({ name: d[0].value, v: toPence(d[d.length - 1]?.value) });
      walk(r.Rows?.Row);
    }
  };
  walk(rep.Rows?.Row);
  const get = (re: RegExp) => found.find((f) => re.test(f.name))?.v ?? null;
  return {
    cash: get(/^total (bank|cash)/i),
    debtors: get(/accounts receivable|debtors/i),
    creditors: get(/accounts payable|creditors/i),
    vat: get(/vat|sales tax/i),
    loans: get(/loan/i),
    netAssets: get(/^net assets|total equity/i),
  };
}
