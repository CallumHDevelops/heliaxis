import type { Workings } from '@/lib/estimator/calc';

const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
const kwh = (n: number) => `${Math.round(n).toLocaleString('en-GB')} kWh`;

/**
 * The AI figure's workings, line by line: a year with the battery on its own and with AI control, in kWh and pounds, down to the
 * bill. Plain markup (no state), so it works on the results and in the page's AI section alike.
 */
export function AiWorkings({ without, withAi, billNow, labels, dark = false }: { without: Workings; withAi: Workings; billNow: number; labels: [string, string]; dark?: boolean }) {
  const rows: [string, string, string][] = [
    ['Bought at the day rate', kwh(without.boughtDay), kwh(withAi.boughtDay)],
    ['Bought in the cheap hours', kwh(without.boughtCheap), kwh(withAi.boughtCheap)],
    ['Cost of the electricity bought', gbp(without.buyCost), gbp(withAi.buyCost)],
    ['Standing charge', gbp(without.standing), gbp(withAi.standing)],
    ['Sold to the grid', kwh(without.exported), kwh(withAi.exported)],
    ...(withAi.exportedPeak > 0.5 ? [['of which sold at the export peak', '–', kwh(withAi.exportedPeak)] as [string, string, string]] : []),
    ['Export payments', `−${gbp(without.exportIncome)}`, `−${gbp(withAi.exportIncome)}`],
    ['Given back by the battery', kwh(without.batteryOut), kwh(withAi.batteryOut)],
  ];
  return (
    <details className={`ai-calc${dark ? ' ai-calc--dark' : ''}`}>
      <summary>See how we worked this out</summary>
      <div className="ai-calc__scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">A year</th>
              <th scope="col">{labels[0]}</th>
              <th scope="col">{labels[1]}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, a, b]) => (
              <tr key={k}>
                <th scope="row">{k}</th>
                <td>{a}</td>
                <td>{b}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Your electricity bill</th>
              <td>{gbp(without.bill)}</td>
              <td>{gbp(withAi.bill)}</td>
            </tr>
            <tr>
              <th scope="row">Saving on today’s {gbp(billNow)} bill</th>
              <td>{gbp(Math.max(0, billNow - without.bill))}</td>
              <td>{gbp(Math.max(0, billNow - withAi.bill))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p>
        How: we work through every hour of a dull, an average and a bright day in each month, with what your panels make and how a home like yours uses electricity through the day. Without AI, the battery stores spare sun and gives it back when the house needs it (on a cheap-hours tariff, a timer fills it every night). With AI, it fills overnight only as far as the forecast sun will not, and sells what the house will not need at the export peak. We allow 90% of the battery as usable and about 10% lost charging and discharging. An estimate: your tariff, the weather and how you use electricity decide the real figure.
      </p>
    </details>
  );
}
