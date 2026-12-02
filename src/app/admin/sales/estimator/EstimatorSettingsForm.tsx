'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { FileButton } from '@/app/admin/crm/CrmUi';
import { cleanSettings, DEFAULT_SETTINGS, priceFromBands, type EstimatorSettings, type NumKey, type Package } from '@/lib/estimator/calc';
import { gridRouteFor, homePrice, type BatteryOption, type CostSettings, type Inverter } from '@/lib/estimator/pricing';

type Field = { key: NumKey; label: string; unit: string; help: string };

/** The page's sections, one shown at a time. */
const TABS = [
  { key: 'pricing', label: 'Pricing', intro: 'How a home is priced: our costs, the margin and minimum profit, and a preview of the prices a visitor would see.' },
  { key: 'equipment', label: 'Equipment', intro: 'The panel, inverters and batteries we fit, and the picture on each system card.' },
  { key: 'packages', label: 'Packages', intro: 'What the cards on the website say, and the formula used for businesses (and for homes when the cost build-up is off).' },
  { key: 'savings', label: 'Savings', intro: 'The electricity prices and performance figures behind every saving and payback.' },
  { key: 'trust', label: 'Trust and finance', intro: 'Accreditations, reviews, the Warm Homes Loan Scheme, finance and awards. Each stays hidden on the site until it is filled in and switched on.' },
  { key: 'wording', label: 'Page wording', intro: 'Lines on the estimator page that change with the date.' },
] as const;
type TabKey = (typeof TABS)[number]['key'];
const onHashChange = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

const PANEL_FIELDS: Field[] = [
  { key: 'panelWatts', label: 'Power', unit: 'W', help: 'Sizes the system and counts the panels.' },
  { key: 'panelWidthM', label: 'Width (short side)', unit: 'm', help: 'From the data sheet, e.g. 1.134.' },
  { key: 'panelHeightM', label: 'Length (long side)', unit: 'm', help: 'From the data sheet, e.g. 1.762.' },
  { key: 'partyWallGapM', label: 'Gap from a party wall', unit: 'm', help: 'Semis and terraces: how far panels stay from next door. Other edges keep 0.3 m.' },
];

const FIELDS: { title: string; tab: TabKey; note?: string; fields: Field[] }[] = [
  {
    title: 'Margin, minimum profit and inverter sizing',
    tab: 'pricing',
    note: 'Price = our cost ÷ (1 − margin), but never less than our cost plus the minimum profit. Low, middle and high are each worked out separately. Visitors see the low to high range (rounded to £50); payback uses the middle (halfway). They never see costs, margins or profit.',
    fields: [
      { key: 'marginLow', label: 'Margin on price, low end', unit: '%', help: 'The bottom of the price range. 30% means we keep 30p of every £1 charged.' },
      { key: 'marginHigh', label: 'Margin on price, high end', unit: '%', help: 'The top of the price range. The middle figure, used for payback, is halfway between the two.' },
      { key: 'minProfit', label: 'Minimum profit per job', unit: '£', help: 'No price is ever less than our cost plus this, whatever the margin says.' },
      { key: 'maxDcAcRatio', label: 'Most panels per inverter', unit: '× DC/AC', help: 'An inverter takes an array up to its AC rating times this (1.35 is typical), within its own panel input limit.' },
      { key: 'batteryKwPerKwh', label: 'AC power a battery needs', unit: 'kW per kWh', help: 'An inverter below 85% of this is never chosen with a battery. 0 turns the rule off.' },
      { key: 'workmanshipYears', label: 'Workmanship warranty', unit: 'years', help: 'Shown on the quote and in "What is included". 0 leaves it out until you confirm it.' },
    ],
  },
  {
    title: 'Formula pricing (businesses, and homes when the cost build-up is off)',
    tab: 'packages',
    fields: [
      { key: 'homeFixed', label: 'Home: fixed cost of any installation', unit: '£', help: 'Used only when the home cost build-up is switched off.' },
      { key: 'homePerKwp', label: 'Home: price per extra kWp', unit: '£', help: 'Used only when the home cost build-up is switched off.' },
      { key: 'businessFixed', label: 'Business: fixed cost', unit: '£', help: 'Businesses are priced by formula.' },
      { key: 'businessPerKwp', label: 'Business: price per extra kWp', unit: '£', help: 'Larger systems cost less per kW.' },
      { key: 'batteryPerKwh', label: 'Battery: price per kWh of storage', unit: '£', help: 'Formula pricing and price-list packages only.' },
      { key: 'batteryKwh', label: 'Default battery size', unit: 'kWh', help: 'The size used when a visitor adds a battery without choosing one.' },
    ],
  },
  {
    title: 'Electricity prices',
    tab: 'savings',
    fields: [
      { key: 'importPence', label: 'What a kWh costs the customer', unit: 'p', help: 'Ofgem’s price cap is about 26p. Update it when the cap changes.' },
      { key: 'standingPence', label: 'Standing charge per day', unit: 'p', help: 'Taken off a bill to work out the kWh used.' },
      { key: 'exportPence', label: 'Export payment (Smart Export Guarantee)', unit: 'p', help: 'Paid for electricity sent to the grid. Suppliers vary from about 4p to 15p.' },
      { key: 'priceRisePct', label: 'Yearly rise in electricity prices to assume', unit: '%', help: '0 means today’s prices for 25 years, which is cautious.' },
    ],
  },
  {
    title: 'Battery sizing and AI battery control',
    tab: 'savings',
    note: 'The battery we recommend is the one used closest to the target share of its capacity on an average day. The AI figure runs the same battery on the smart tariff below (or on the visitor’s own cheap-rate tariff), charging as far as the forecast sun will not cover and selling in the export peak. Set the cheap hours to 0 to hide the AI figure.',
    fields: [
      { key: 'batteryTargetPct', label: 'Battery used on an average day, target', unit: '%', help: '75% is the aim: big enough to carry the day’s sun into the evening, without storage that sits empty.' },
      { key: 'smartOffPeakPence', label: 'Smart tariff: cheap rate', unit: 'p', help: 'The overnight price the AI figure assumes. Keep it to a tariff customers can actually get.' },
      { key: 'smartOffPeakStart', label: 'Smart tariff: cheap hours start', unit: 'hour (0 to 23)', help: '23 means 11pm.' },
      { key: 'smartOffPeakHours', label: 'Smart tariff: cheap hours', unit: 'hours', help: '0 hides the AI figure.' },
      { key: 'smartExportPence', label: 'Export peak price', unit: 'p', help: 'What an export tariff pays at its evening peak.' },
      { key: 'smartExportStart', label: 'Export peak starts', unit: 'hour (0 to 23)', help: '16 means 4pm.' },
      { key: 'smartExportHours', label: 'Export peak length', unit: 'hours', help: '0: no selling at the peak.' },
    ],
  },
  {
    title: 'Performance',
    tab: 'savings',
    fields: [
      { key: 'degradationPct', label: 'Panel output lost each year', unit: '%', help: 'Typically about 0.5%.' },
      { key: 'co2PerKwh', label: 'CO₂ saved per kWh', unit: 'kg', help: 'Used for the carbon figure.' },
    ],
  },
];

const COST_FIELDS: { key: keyof Omit<CostSettings, 'scaffoldingOn'>; label: string; unit: string }[] = [
  { key: 'panel', label: 'Panel', unit: '£ per panel' },
  { key: 'mounting', label: 'Mounting (hooks and rail)', unit: '£ per panel' },
  { key: 'labourPerDay', label: 'Fitting labour', unit: '£ per day' },
  { key: 'panelsPerDay', label: 'Panels fitted in a day', unit: 'panels' },
  { key: 'electrical', label: 'Electrical installation', unit: '£ per job' },
  { key: 'admin', label: 'Admin (design, grid application, MCS, handover)', unit: '£ per job' },
  { key: 'ancillaryPerWatt', label: 'Ancillaries and miscellaneous', unit: '£ per watt' },
  { key: 'scaffolding', label: 'Scaffolding', unit: '£ per job' },
];

const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
const gbp50 = (n: number) => gbp(Math.round(n / 50) * 50);

/** The estimator's prices and assumptions. What is saved is used by the website straight away (within a few minutes). */
export function EstimatorSettingsForm({ initial }: { initial: EstimatorSettings }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries((Object.keys(DEFAULT_SETTINGS) as string[]).filter((k) => typeof DEFAULT_SETTINGS[k as keyof EstimatorSettings] === 'number').map((k) => [k, String(initial[k as keyof EstimatorSettings])])));
  const [pkgs, setPkgs] = useState<Package[]>(initial.packages.length ? initial.packages : STARTERS);
  const [costs, setCosts] = useState<CostSettings>(initial.costs);
  const [inverters, setInverters] = useState<Inverter[]>(initial.inverters);
  const [batteries, setBatteries] = useState<BatteryOption[]>(initial.batteries);
  const [flags, setFlags] = useState({ homeUsesCostModel: initial.homeUsesCostModel, solarOnlyInverter: initial.solarOnlyInverter, pdfShowLinePrices: initial.pdfShowLinePrices });
  const [notices, setNotices] = useState(initial.notices);
  const [award, setAward] = useState(initial.award);
  const [finance, setFinance] = useState(initial.finance);
  const [panelModel, setPanelModel] = useState(initial.panelModel);
  const [accreditations, setAccreditations] = useState(initial.accreditations);
  const [reviews, setReviews] = useState(initial.reviews);
  const [scheme, setScheme] = useState(initial.scheme);
  const [solarImageUrl, setSolarImageUrl] = useState(initial.solarImageUrl);
  // Which picture is uploading ('solar', a battery id or 'scheme'), and the last upload error.
  const [uploading, setUploading] = useState('');
  const [uploadErr, setUploadErr] = useState('');
  async function upload(which: string, file: File, done: (url: string) => void) {
    setUploading(which);
    setUploadErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch('/api/crm/estimator-settings/image', { method: 'POST', body: fd });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) setUploadErr(d.error || 'That picture did not upload. Please try again.');
      else done(String(d.url));
    } catch {
      setUploadErr('That picture did not upload. Check the connection and try again.');
    } finally {
      setUploading('');
    }
  }
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const payload = () => ({
    ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? undefined : Number(x)])),
    ...flags,
    packages: pkgs.filter((p) => p.name.trim()),
    costs,
    inverters,
    batteries,
    notices,
    award,
    finance,
    panelModel,
    accreditations,
    reviews,
    scheme,
    solarImageUrl,
  });
  const cfg = cleanSettings(payload());
  // Unsaved changes: what would be saved now, against what was saved (or loaded) last.
  const [savedAs, setSavedAs] = useState(() => JSON.stringify(payload()));
  const dirty = JSON.stringify(payload()) !== savedAs;
  // The open tab, kept in the address (#equipment) so a refresh or a shared link opens the same one.
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash.slice(1), () => '');
  const tab: TabKey = TABS.find((t) => t.key === hash)?.key ?? 'pricing';
  const pickTab = (k: TabKey) => {
    window.location.hash = k;
  };
  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function save() {
    setBusy(true);
    setMsg('');
    const r = await fetch('/api/crm/estimator-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload()) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) setSavedAs(JSON.stringify(payload()));
    setMsg(r.ok ? 'Saved. The website uses these within a few minutes.' : d.error || 'Not saved');
  }
  const setCost = (k: keyof CostSettings, x: string) => setCosts({ ...costs, [k]: Number(x.replace(/[^0-9.]/g, '')) || 0 });

  const tabMeta = TABS.find((t) => t.key === tab) ?? TABS[0];
  return (
    <div className="est-admin">
      <nav className="est-tabs" aria-label="Estimator settings">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`crm-btn crm-btn--small ${tab === t.key ? 'crm-btn--solar' : 'crm-btn--ghost'}`} aria-pressed={tab === t.key} onClick={() => pickTab(t.key)}>
            {t.label}
          </button>
        ))}
      </nav>
      <header className="est-tabhead">
        <h2>{tabMeta.label}</h2>
        <p className="crm-muted">{tabMeta.intro}</p>
      </header>

      {tab === 'pricing' && (
        <>
      <section className="qb-card">
        <b>How homes are priced</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Placeholder costs and generic GoodWe names are filled in so the page works. Replace them with your real figures, check the preview table, then save.
        </p>
        <label className="est-check">
          <input type="checkbox" checked={flags.homeUsesCostModel} onChange={(e) => setFlags({ ...flags, homeUsesCostModel: e.target.checked })} /> Price homes from our costs, margin and minimum profit (untick to go back to the fixed cost plus price per kWp)
        </label>
        <label className="est-check">
          <input type="checkbox" checked={flags.solarOnlyInverter} onChange={(e) => setFlags({ ...flags, solarOnlyInverter: e.target.checked })} /> Allow a solar-only (non-hybrid) inverter on a home with no battery
        </label>
        <label className="est-check">
          <input type="checkbox" checked={flags.pdfShowLinePrices} onChange={(e) => setFlags({ ...flags, pdfShowLinePrices: e.target.checked })} /> Show a price against each line of &ldquo;What is included&rdquo; on the PDF quote (otherwise ticks only)
        </label>
      </section>

      <section className="qb-card">
        <b>Our costs</b>
        <div className="est-grid">
          {COST_FIELDS.map((f) => (
            <div key={f.key} className="est-field">
              <label htmlFor={`co-${f.key}`}>{f.label}</label>
              <div className="est-input">
                <input id={`co-${f.key}`} className="crm-input" inputMode="decimal" value={String(costs[f.key])} onChange={(e) => setCost(f.key, e.target.value)} />
                <span>{f.unit}</span>
              </div>
            </div>
          ))}
        </div>
        <label className="est-check">
          <input type="checkbox" checked={costs.scaffoldingOn} onChange={(e) => setCosts({ ...costs, scaffoldingOn: e.target.checked })} /> Scaffolding needed (untick for, say, a ground mount)
        </label>
      </section>

      {FIELDS.filter((g) => g.tab === 'pricing').map((g) => (
        <section key={g.title} className="qb-card">
          <b>{g.title}</b>
          {g.note && <p className="crm-muted" style={{ margin: '0 0 10px' }}>{g.note}</p>}
          <div className="est-grid">
            {g.fields.map((f) => (
              <div key={f.key} className="est-field">
                <label htmlFor={`es-${f.key}`}>{f.label}</label>
                <div className="est-input">
                  <input id={`es-${f.key}`} className="crm-input" inputMode="decimal" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value.replace(/[^0-9.]/g, '') })} placeholder={String(DEFAULT_SETTINGS[f.key])} />
                  <span>{f.unit}</span>
                </div>
                <small className="crm-muted">{f.help}</small>
              </div>
            ))}
          </div>
        </section>
      ))}
      <PreviewTable cfg={cfg} />
        </>
      )}

      {tab === 'equipment' && (
        <>
      <section className="qb-card">
        <b>Panel</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          The panel you fit. Its power sizes the system; its size is what the roof layout packs (the long side runs up the slope when upright); its make and model are named on the system cards and the quote. New roof lookups use it straight away.
        </p>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="pm">Make and model</label>
            <input id="pm" className="crm-input" value={panelModel} onChange={(e) => setPanelModel(e.target.value)} placeholder="e.g. Aiko Neostar 2P 500 W" />
            <small className="crm-muted">Empty: the cards just say the wattage.</small>
          </div>
          {PANEL_FIELDS.map((f) => (
            <div key={f.key} className="est-field">
              <label htmlFor={`es-${f.key}`}>{f.label}</label>
              <div className="est-input">
                <input id={`es-${f.key}`} className="crm-input" inputMode="decimal" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value.replace(/[^0-9.]/g, '') })} placeholder={String(DEFAULT_SETTINGS[f.key])} />
                <span>{f.unit}</span>
              </div>
              <small className="crm-muted">{f.help}</small>
            </div>
          ))}
        </div>
        <small className="crm-muted">
          {cfg.panelWidthM.toFixed(3)} m × {cfg.panelHeightM.toFixed(3)} m = {(cfg.panelWidthM * cfg.panelHeightM).toFixed(2)} m², about {Math.round(cfg.panelWatts / (cfg.panelWidthM * cfg.panelHeightM))} W per m².
        </small>
      </section>

      <section className="qb-card">
        <b>Inverters</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          The smallest active inverter that takes the array is chosen. AC rating 3.68 kW or less on a single phase is a G98 job; bigger is G99.
        </p>
        <table className="est-bands">
          <thead>
            <tr>
              <th>Model name</th>
              <th>AC kW</th>
              <th>Phase</th>
              <th>Max panels kWp</th>
              <th>Hybrid</th>
              <th>Cost £</th>
              <th>On</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {inverters.map((iv, i) => {
              const set = (p: Partial<Inverter>) => setInverters(inverters.map((x, j) => (j === i ? { ...x, ...p } : x)));
              const n = (s: string) => Number(s.replace(/[^0-9.]/g, '')) || 0;
              return (
                <tr key={iv.id + i}>
                  <td><input className="crm-input" aria-label="Model name" value={iv.name} onChange={(e) => set({ name: e.target.value })} /></td>
                  <td><input className="crm-input" aria-label="AC kW" inputMode="decimal" value={iv.acKw || ''} onChange={(e) => set({ acKw: n(e.target.value) })} /></td>
                  <td>
                    <select className="crm-input" aria-label="Phase" value={iv.phase} onChange={(e) => set({ phase: e.target.value as Inverter['phase'] })}>
                      <option value="single">Single</option>
                      <option value="three">Three</option>
                    </select>
                  </td>
                  <td><input className="crm-input" aria-label="Maximum panels in kWp" inputMode="decimal" value={iv.maxPvKwp || ''} onChange={(e) => set({ maxPvKwp: n(e.target.value) })} /></td>
                  <td><input type="checkbox" aria-label="Hybrid" checked={iv.hybrid} onChange={(e) => set({ hybrid: e.target.checked })} /></td>
                  <td><input className="crm-input" aria-label="Cost in pounds" inputMode="decimal" value={iv.cost || ''} onChange={(e) => set({ cost: n(e.target.value) })} /></td>
                  <td><input type="checkbox" aria-label="Active" checked={iv.active} onChange={(e) => set({ active: e.target.checked })} /></td>
                  <td><button type="button" className="crm-link" onClick={() => setInverters(inverters.filter((_, j) => j !== i))}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="est-pkg__acts">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setInverters([...inverters, { id: `inv${Date.now().toString(36)}`, name: '', acKw: 5, phase: 'single', maxPvKwp: 7.5, hybrid: true, cost: 0, active: true }])}>
            + Add an inverter
          </button>
        </div>
      </section>

      <section className="qb-card">
        <b>Batteries</b>
        <table className="est-bands">
          <thead>
            <tr>
              <th>Name</th>
              <th>kWh</th>
              <th>Cost £</th>
              <th>On</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {batteries.map((b, i) => {
              const set = (p: Partial<BatteryOption>) => setBatteries(batteries.map((x, j) => (j === i ? { ...x, ...p } : x)));
              const n = (s: string) => Number(s.replace(/[^0-9.]/g, '')) || 0;
              return (
                <tr key={b.id + i}>
                  <td><input className="crm-input" aria-label="Battery name" value={b.name} onChange={(e) => set({ name: e.target.value })} /></td>
                  <td><input className="crm-input" aria-label="Battery kWh" inputMode="decimal" value={b.kwh || ''} onChange={(e) => set({ kwh: n(e.target.value) })} /></td>
                  <td><input className="crm-input" aria-label="Cost in pounds" inputMode="decimal" value={b.cost || ''} onChange={(e) => set({ cost: n(e.target.value) })} /></td>
                  <td><input type="checkbox" aria-label="Active" checked={b.active} onChange={(e) => set({ active: e.target.checked })} /></td>
                  <td><button type="button" className="crm-link" onClick={() => setBatteries(batteries.filter((_, j) => j !== i))}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="est-pkg__acts">
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setBatteries([...batteries, { id: `bat${Date.now().toString(36)}`, name: '', kwh: 5, cost: 0, active: true }])}>
            + Add a battery
          </button>
        </div>
      </section>

      <section className="qb-card">
        <b>System card pictures</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          The picture at the top of each system card on the estimator: one for solar only and one for each battery (the battery cards show solar with that battery). A wide picture works best, about 3:2, on a plain background. JPG, PNG or WebP, up to 8 MB. Save the settings after uploading.
        </p>
        <div className="est-pics">
          {[{ id: 'solar', label: 'Solar only', url: solarImageUrl, set: setSolarImageUrl }, ...batteries.map((b, i) => ({ id: b.id, label: b.name || `Battery ${i + 1}`, url: b.imageUrl ?? '', set: (u: string) => setBatteries(batteries.map((x, j) => (j === i ? { ...x, imageUrl: u } : x))) }))].map((p) => (
            <div key={p.id} className="est-pic">
              <div className="est-pic__img">
                {p.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={`${p.label} system card`} />
                ) : (
                  <span className="crm-muted">No picture</span>
                )}
              </div>
              <b>{p.label}</b>
              <div className="est-pic__acts">
                <FileButton label={uploading === p.id ? 'Uploading…' : p.url ? 'Replace picture' : 'Upload picture'} accept="image/jpeg,image/png,image/webp,image/avif" busy={uploading === p.id} disabled={!!uploading && uploading !== p.id} onFiles={([f]) => void upload(p.id, f, p.set)} />
                {p.url && (
                  <button type="button" className="crm-link" onClick={() => p.set('')}>
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {uploadErr && <p className="crm-small" role="alert">{uploadErr}</p>}
      </section>
        </>
      )}

      {tab === 'packages' && (
        <>
      <PackagesEditor pkgs={pkgs} setPkgs={setPkgs} settings={cfg} />

      {FIELDS.filter((g) => g.tab === 'packages').map((g) => (
        <section key={g.title} className="qb-card">
          <b>{g.title}</b>
          {g.note && <p className="crm-muted" style={{ margin: '0 0 10px' }}>{g.note}</p>}
          <div className="est-grid">
            {g.fields.map((f) => (
              <div key={f.key} className="est-field">
                <label htmlFor={`es-${f.key}`}>{f.label}</label>
                <div className="est-input">
                  <input id={`es-${f.key}`} className="crm-input" inputMode="decimal" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value.replace(/[^0-9.]/g, '') })} placeholder={String(DEFAULT_SETTINGS[f.key])} />
                  <span>{f.unit}</span>
                </div>
                <small className="crm-muted">{f.help}</small>
              </div>
            ))}
          </div>
        </section>
      ))}
        </>
      )}

      {tab === 'savings' && (
        <>
      {FIELDS.filter((g) => g.tab === 'savings').map((g) => (
        <section key={g.title} className="qb-card">
          <b>{g.title}</b>
          {g.note && <p className="crm-muted" style={{ margin: '0 0 10px' }}>{g.note}</p>}
          <div className="est-grid">
            {g.fields.map((f) => (
              <div key={f.key} className="est-field">
                <label htmlFor={`es-${f.key}`}>{f.label}</label>
                <div className="est-input">
                  <input id={`es-${f.key}`} className="crm-input" inputMode="decimal" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value.replace(/[^0-9.]/g, '') })} placeholder={String(DEFAULT_SETTINGS[f.key])} />
                  <span>{f.unit}</span>
                </div>
                <small className="crm-muted">{f.help}</small>
              </div>
            ))}
          </div>
        </section>
      ))}
        </>
      )}

      {tab === 'trust' && (
        <>
      <section className="qb-card">
        <b>Accreditations</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Each accreditation only shows once its number is filled in, with a link to the scheme&rsquo;s public register so a customer can check it.
        </p>
        <div className="est-grid">
          {accreditations.map((a, i) => (
            <div key={i} className="est-field">
              <label htmlFor={`ac-${i}`}>{a.name} number</label>
              <input id={`ac-${i}`} className="crm-input" value={a.number} onChange={(e) => setAccreditations(accreditations.map((x, j) => (j === i ? { ...x, number: e.target.value } : x)))} placeholder="Hidden until filled in" />
              <input aria-label={`${a.name} register link`} className="crm-input" value={a.url} onChange={(e) => setAccreditations(accreditations.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} placeholder="https:// register to check it" />
            </div>
          ))}
        </div>
      </section>

      <section className="qb-card">
        <b>Reviews line (off until a real count is entered)</b>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="rv-s">Where the reviews are</label>
            <input id="rv-s" className="crm-input" value={reviews.source} onChange={(e) => setReviews({ ...reviews, source: e.target.value })} placeholder="Google" />
          </div>
          <div className="est-field">
            <label htmlFor="rv-r">Average rating (out of 5)</label>
            <input id="rv-r" className="crm-input" inputMode="decimal" value={String(reviews.rating || '')} onChange={(e) => setReviews({ ...reviews, rating: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} />
          </div>
          <div className="est-field">
            <label htmlFor="rv-c">Number of reviews</label>
            <input id="rv-c" className="crm-input" inputMode="numeric" value={String(reviews.count || '')} onChange={(e) => setReviews({ ...reviews, count: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
          </div>
          <div className="est-field">
            <label htmlFor="rv-u">Link to the reviews (https://)</label>
            <input id="rv-u" className="crm-input" value={reviews.url} onChange={(e) => setReviews({ ...reviews, url: e.target.value })} placeholder="https://" />
          </div>
        </div>
        <label className="est-check">
          <input type="checkbox" checked={reviews.on} onChange={(e) => setReviews({ ...reviews, on: e.target.checked })} /> Show the reviews line (needs a rating and a count)
        </label>
      </section>

      <section className="qb-card">
        <b>Warm Homes Loan Scheme banner</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Shown once under the system cards. Use only the logo file the scheme sent you and the wording its branding guidelines allow; no rates or loan amounts here. Until the official logo is added it shows our own &ldquo;Finance through the Warm Homes Loan Scheme&rdquo; badge. The logo can be a full https:// address or a file in the site&rsquo;s /assets/ folder.
        </p>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="sc-n">Scheme name</label>
            <input id="sc-n" className="crm-input" value={scheme.name} onChange={(e) => setScheme({ ...scheme, name: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="sc-w">Wording</label>
            <textarea id="sc-w" className="crm-input" rows={2} value={scheme.wording} onChange={(e) => setScheme({ ...scheme, wording: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="sc-l">Official logo file</label>
            <input id="sc-l" className="crm-input" value={scheme.logoUrl} onChange={(e) => setScheme({ ...scheme, logoUrl: e.target.value })} placeholder="https:// or /assets/…" />
            <div>
              <FileButton label={uploading === 'scheme' ? 'Uploading…' : 'Upload the logo'} accept="image/jpeg,image/png,image/webp,image/avif" busy={uploading === 'scheme'} disabled={!!uploading && uploading !== 'scheme'} onFiles={([f]) => void upload('scheme', f, (u) => setScheme({ ...scheme, logoUrl: u }))} />
            </div>
          </div>
          <div className="est-field">
            <label htmlFor="sc-u">The scheme&rsquo;s official page (https://)</label>
            <input id="sc-u" className="crm-input" value={scheme.link} onChange={(e) => setScheme({ ...scheme, link: e.target.value })} placeholder="https://" />
          </div>
        </div>
        <label className="est-check">
          <input type="checkbox" checked={scheme.on} onChange={(e) => setScheme({ ...scheme, on: e.target.checked })} /> Show the scheme banner on the estimator
        </label>
      </section>

      <section className="qb-card">
        <b>Finance (off until confirmed)</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Only tick these once you know Heliaxis&rsquo;s position on credit broking and which areas the Warm Homes Loan covers. The first shows one line and a link, no figures. The second adds &ldquo;from £X a month&rdquo; with a representative example, and needs a rate.
        </p>
        <label className="est-check">
          <input type="checkbox" checked={finance.askOn} onChange={(e) => setFinance({ ...finance, askOn: e.target.checked })} /> Show &ldquo;Ask us about paying monthly, including the Warm Homes Loan&rdquo;
        </label>
        <label className="est-check">
          <input type="checkbox" checked={finance.figuresOn} onChange={(e) => setFinance({ ...finance, figuresOn: e.target.checked })} /> Show monthly figures with a representative example
        </label>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="fi-a">Representative APR</label>
            <div className="est-input">
              <input id="fi-a" className="crm-input" inputMode="decimal" value={String(finance.aprPct || '')} onChange={(e) => setFinance({ ...finance, aprPct: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} />
              <span>%</span>
            </div>
          </div>
          <div className="est-field">
            <label htmlFor="fi-l">Official scheme page (https://)</label>
            <input id="fi-l" className="crm-input" value={finance.link} onChange={(e) => setFinance({ ...finance, link: e.target.value })} placeholder="https://" />
          </div>
          <div className="est-field">
            <label htmlFor="fi-t">Term</label>
            <div className="est-input">
              <input id="fi-t" className="crm-input" inputMode="numeric" value={String(finance.termYears)} onChange={(e) => setFinance({ ...finance, termYears: Number(e.target.value.replace(/\D/g, '')) || 10 })} />
              <span>years</span>
            </div>
          </div>
          <div className="est-field">
            <label htmlFor="fi-d">Largest deposit</label>
            <div className="est-input">
              <input id="fi-d" className="crm-input" inputMode="numeric" value={String(finance.maxDepositPct)} onChange={(e) => setFinance({ ...finance, maxDepositPct: Math.min(90, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
              <span>%</span>
            </div>
          </div>
        </div>
        <p className="crm-muted" style={{ margin: '14px 0 6px' }}>
          Other terms on offer, each at the APR your lender gives for it. Customers choose between these and the term above under &ldquo;Payments&rdquo; on each system. Enter only terms and rates your lender has confirmed.
        </p>
        {finance.options.map((o, i) => (
          <div className="est-grid" key={i}>
            <div className="est-field">
              <label htmlFor={`fo-m${i}`}>Term</label>
              <div className="est-input">
                <input id={`fo-m${i}`} className="crm-input" inputMode="numeric" value={String(o.months || '')} onChange={(e) => setFinance({ ...finance, options: finance.options.map((x, j) => (j === i ? { ...x, months: Number(e.target.value.replace(/\D/g, '')) || 0 } : x)) })} />
                <span>months</span>
              </div>
            </div>
            <div className="est-field">
              <label htmlFor={`fo-a${i}`}>APR</label>
              <div className="est-input">
                <input id={`fo-a${i}`} className="crm-input" inputMode="decimal" value={String(o.aprPct)} onChange={(e) => setFinance({ ...finance, options: finance.options.map((x, j) => (j === i ? { ...x, aprPct: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 } : x)) })} />
                <span>%</span>
              </div>
            </div>
            <div className="est-field" style={{ alignSelf: 'end' }}>
              <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setFinance({ ...finance, options: finance.options.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
          </div>
        ))}
        {finance.options.length < 8 && (
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setFinance({ ...finance, options: [...finance.options, { months: 60, aprPct: 0 }] })}>
            Add a term
          </button>
        )}
      </section>

      <section className="qb-card">
        <b>GoodWe award block (off until confirmed)</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Put the exact title and wording from the award here, word for word. The block stays hidden until it is ticked on and the wording is filled in. No claim stronger than the award itself says.
        </p>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="aw-t">Award title</label>
            <input id="aw-t" className="crm-input" value={award.title} onChange={(e) => setAward({ ...award, title: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="aw-w">Exact wording</label>
            <textarea id="aw-w" className="crm-input" rows={3} value={award.wording} onChange={(e) => setAward({ ...award, wording: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="aw-l">Link (optional)</label>
            <input id="aw-l" className="crm-input" value={award.link} onChange={(e) => setAward({ ...award, link: e.target.value })} placeholder="https://" />
          </div>
          <div className="est-field">
            <label htmlFor="aw-i">Award image address (optional)</label>
            <input id="aw-i" className="crm-input" value={award.imageUrl} onChange={(e) => setAward({ ...award, imageUrl: e.target.value })} placeholder="https://" />
          </div>
        </div>
        <label className="est-check">
          <input type="checkbox" checked={award.on} onChange={(e) => setAward({ ...award, on: e.target.checked })} /> Show the award on the page, the quote and the PDF
        </label>
      </section>
        </>
      )}

      {tab === 'wording' && (
        <>
      <section className="qb-card">
        <b>&ldquo;Why now&rdquo; lines</b>
        <p className="crm-muted" style={{ margin: '0 0 10px' }}>
          Each line hides itself after its expiry date. The price-rise line must say it is a forecast and name its source until Ofgem announces; then put Ofgem&rsquo;s actual figure in and move the date on.
        </p>
        <div className="est-grid">
          <div className="est-field">
            <label htmlFor="n-vat">VAT line</label>
            <input id="n-vat" className="crm-input" value={notices.vatLine} onChange={(e) => setNotices({ ...notices, vatLine: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="n-vatx">Hide after</label>
            <input id="n-vatx" className="crm-input" type="date" value={notices.vatExpires} onChange={(e) => setNotices({ ...notices, vatExpires: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="n-pr">Price-rise line</label>
            <input id="n-pr" className="crm-input" value={notices.priceRiseLine} onChange={(e) => setNotices({ ...notices, priceRiseLine: e.target.value })} />
          </div>
          <div className="est-field">
            <label htmlFor="n-prx">Hide after</label>
            <input id="n-prx" className="crm-input" type="date" value={notices.priceRiseExpires} onChange={(e) => setNotices({ ...notices, priceRiseExpires: e.target.value })} />
          </div>
        </div>
      </section>
        </>
      )}

      <div className={`est-savebar${dirty ? ' is-dirty' : ''}`}>
        <button type="button" className="crm-btn crm-btn--solar" disabled={busy || !dirty} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save all changes'}
        </button>
        <span className="crm-small" role="status">{msg || (dirty ? 'Unsaved changes' : 'All changes saved')}</span>
        <button
          type="button"
          className="crm-btn crm-btn--ghost crm-btn--small"
          onClick={() => {
            if (!window.confirm('Put the prices, costs, inverters, batteries and "why now" lines back to the starting values? Nothing is saved until you press Save.')) return;
            setV(Object.fromEntries((Object.keys(DEFAULT_SETTINGS) as string[]).filter((k) => typeof DEFAULT_SETTINGS[k as keyof EstimatorSettings] === 'number').map((k) => [k, String(DEFAULT_SETTINGS[k as keyof EstimatorSettings])])));
            setCosts(DEFAULT_SETTINGS.costs);
            setInverters(DEFAULT_SETTINGS.inverters);
            setBatteries(DEFAULT_SETTINGS.batteries);
            setNotices(DEFAULT_SETTINGS.notices);
          }}
        >
          Reset to the starting values
        </button>
      </div>
    </div>
  );
}

/** What each size of system would cost and be priced at, so the numbers can be checked before saving. */
function PreviewTable({ cfg }: { cfg: EstimatorSettings }) {
  const sizes = [6, 8, 10, 12, 14, 16, 20];
  const options: { label: string; kwh: number }[] = [{ label: 'No battery', kwh: 0 }, ...cfg.batteries.filter((b) => b.active).map((b) => ({ label: `+ ${b.kwh} kWh`, kwh: b.kwh }))];
  return (
    <section className="qb-card">
      <b>Preview: what a visitor would be priced</b>
      <p className="crm-muted" style={{ margin: '0 0 10px' }}>
        Updates as you type. Only you see cost and profit: visitors see the low to high range, rounded to £50. “floor” marks a price set by the minimum profit rather than the margin. A single-phase supply takes up to {cfg.inverters.filter((i) => i.active && i.phase === 'single').length ? Math.max(...cfg.inverters.filter((i) => i.active && i.phase === 'single').map((i) => Math.min(i.acKw * cfg.maxDcAcRatio, i.maxPvKwp))).toFixed(1) : '0'} kWp.
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table className="est-bands est-preview">
          <thead>
            <tr>
              <th>Panels</th>
              <th>kWp</th>
              <th>Battery</th>
              <th>Our cost</th>
              <th>Low: profit</th>
              <th>Low: price</th>
              <th>High: profit</th>
              <th>High: price</th>
              <th>Inverter</th>
              <th>Grid</th>
            </tr>
          </thead>
          <tbody>
            {sizes.flatMap((n) =>
              options.map((o, k) => {
                const p = homePrice(cfg, n, { phase: 'single', batteryKwh: o.kwh });
                return (
                  <tr key={`${n}-${o.kwh}`} className={k === 0 ? 'est-preview__first' : ''}>
                    <td>{k === 0 ? n : ''}</td>
                    <td className="crm-muted">{k === 0 ? ((n * cfg.panelWatts) / 1000).toFixed(2) : ''}</td>
                    <td>{o.label}</td>
                    <td>{gbp(p.cost)}</td>
                    <td>{gbp(p.low - p.cost)}</td>
                    <td>
                      {gbp50(p.low)}
                      {p.floor.low && <span className="crm-small" title="The minimum profit sets this price, not the margin"> · floor</span>}
                    </td>
                    <td>{gbp(p.high - p.cost)}</td>
                    <td>
                      {gbp50(p.high)}
                      {p.floor.high && <span className="crm-small" title="The minimum profit sets this price, not the margin"> · floor</span>}
                    </td>
                    <td>{p.inverter ? `${p.inverter.name}${p.capped ? ' (array too big for single phase)' : ''}` : 'None active'}</td>
                    <td>{p.inverter ? gridRouteFor(p.inverter.acKw) : ''}</td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const STARTERS: Package[] = [
  { id: 'solar', kind: 'solar', name: 'Solar', summary: 'Solar panels, a GoodWe hybrid inverter and fitting, fully installed.', includes: [], active: true, batteryKwh: 0, pricing: 'costModel', bands: [] },
  { id: 'solar-battery', kind: 'solar_battery', name: 'Solar + battery', summary: 'Solar panels with a home battery, so you keep more of what you make.', includes: [], active: true, batteryKwh: 5, pricing: 'costModel', bands: [] },
];

/**
 * The packages: what the cards on the website say. Each is priced from the cost build-up above, or (set to "Fixed price list") from a hand-typed
 * list of prices by panel count, for a promotional price.
 */
function PackagesEditor({ pkgs, setPkgs, settings }: { pkgs: Package[]; setPkgs: (p: Package[]) => void; settings: EstimatorSettings }) {
  const set = (i: number, patch: Partial<Package>) => setPkgs(pkgs.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const fill = (i: number) => {
    const p = pkgs[i];
    const bands = [6, 8, 10, 12, 14, 16, 18, 20].map((panels) => ({ panels, price: Math.round(homePrice(settings, panels, { batteryKwh: p.kind === 'solar_battery' ? p.batteryKwh || settings.batteryKwh : 0 }).mid / 50) * 50 }));
    set(i, { bands });
  };
  return (
    <section className="qb-card">
      <b>Packages (what the cards say)</b>
      <p className="crm-muted" style={{ margin: '0 0 10px' }}>
        The name, one-line description and &ldquo;what is included&rdquo; shown on the cards. Leave &ldquo;what is included&rdquo; empty to use the standard list. Prices come from the cost build-up unless a package is set to a fixed price list.
      </p>
      <div className="est-pkgs">
        {pkgs.map((p, i) => (
          <div key={p.id + i} className={`est-pkg${p.active ? '' : ' is-off'}`}>
            <div className="est-pkg__head">
              <input className="crm-input" value={p.name} aria-label="Package name" onChange={(e) => set(i, { name: e.target.value })} placeholder="Package name" />
              <select className="crm-input" value={p.kind} onChange={(e) => set(i, { kind: e.target.value as Package['kind'], batteryKwh: e.target.value === 'solar_battery' ? p.batteryKwh || 5 : 0 })} aria-label="Type">
                <option value="solar">Solar only</option>
                <option value="solar_battery">Solar and battery</option>
              </select>
              <select className="crm-input" value={p.pricing} onChange={(e) => set(i, { pricing: e.target.value as Package['pricing'] })} aria-label="How it is priced">
                <option value="costModel">Cost build-up</option>
                <option value="bands">Fixed price list</option>
              </select>
              <label className="est-check">
                <input type="checkbox" checked={p.active} onChange={(e) => set(i, { active: e.target.checked })} /> On sale
              </label>
            </div>
            <input className="crm-input" value={p.summary} aria-label="One-line description" onChange={(e) => set(i, { summary: e.target.value })} placeholder="One line about it" />
            <textarea className="crm-input" rows={4} aria-label="What is included" value={p.includes.join('\n')} onChange={(e) => set(i, { includes: e.target.value.split('\n') })} placeholder={'What is included, one per line (empty: the standard list)'} />
            {p.kind === 'solar_battery' && (
              <div className="est-field">
                <label>Battery in this package (kWh)</label>
                <input className="crm-input" inputMode="decimal" value={p.batteryKwh || ''} onChange={(e) => set(i, { batteryKwh: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} />
              </div>
            )}
            {p.pricing === 'bands' && (
              <>
                <table className="est-bands">
                  <thead>
                    <tr>
                      <th>Panels</th>
                      <th>kWp</th>
                      <th>Installed price (£)</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {p.bands.map((b, k) => (
                      <tr key={k}>
                        <td>
                          <input className="crm-input" inputMode="numeric" aria-label="Panels" value={b.panels || ''} onChange={(e) => set(i, { bands: p.bands.map((x, j) => (j === k ? { ...x, panels: Number(e.target.value.replace(/\D/g, '')) || 0 } : x)) })} />
                        </td>
                        <td className="crm-muted">{((b.panels * settings.panelWatts) / 1000).toFixed(2)}</td>
                        <td>
                          <input className="crm-input" inputMode="numeric" aria-label="Price" value={b.price || ''} onChange={(e) => set(i, { bands: p.bands.map((x, j) => (j === k ? { ...x, price: Number(e.target.value.replace(/\D/g, '')) || 0 } : x)) })} />
                        </td>
                        <td>
                          <button type="button" className="crm-link" onClick={() => set(i, { bands: p.bands.filter((_, j) => j !== k) })}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="est-pkg__acts">
                  <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => set(i, { bands: [...p.bands, { panels: (p.bands.at(-1)?.panels ?? 6) + 2, price: 0 }] })}>
                    + Add a size
                  </button>
                  <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => fill(i)} title="Fills the list from the cost build-up (middle price), for you to adjust">
                    Start from the cost build-up
                  </button>
                </div>
                {p.bands.filter((b) => b.panels && b.price).length > 0 && (
                  <small className="crm-muted">
                    Example: {[8, 10, 12].map((n) => `${n} panels ${gbp(priceFromBands(p.bands.filter((b) => b.panels && b.price), n) ?? 0)}`).join(' · ')}
                  </small>
                )}
              </>
            )}
            <div className="est-pkg__acts">
              <button type="button" className="crm-link" onClick={() => window.confirm(`Remove ${p.name || 'this package'}?`) && setPkgs(pkgs.filter((_, j) => j !== i))}>
                Remove package
              </button>
            </div>
          </div>
        ))}
      </div>
      <button type="button" className="crm-btn crm-btn--ghost crm-btn--small" onClick={() => setPkgs([...pkgs, { id: `pkg${pkgs.length + 1}-${Date.now().toString(36)}`, kind: 'solar', name: '', summary: '', includes: [], active: true, batteryKwh: 0, pricing: 'costModel', bands: [] }])}>
        + Add a package
      </button>
    </section>
  );
}
