/**
 * CSV for the table exports. Every cell is quoted, and a cell that starts with = + - @ (or a tab/CR) gets a leading apostrophe,
 * so a supplier named "=HYPERLINK(…)" can never run as a formula when someone opens the file in Excel.
 * Negative numbers are the exception: they are numbers, not text.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** Pence as a plain decimal for a spreadsheet (123456 → 1234.56). */
export const penceCell = (p: number | null | undefined) => (p === null || p === undefined ? '' : (p / 100).toFixed(2));
