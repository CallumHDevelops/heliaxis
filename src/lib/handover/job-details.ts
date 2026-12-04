/** The job's equipment details the handover pack needs, typed on the pack itself instead of a trip to Job details. */
export const JOB_DETAILS: { key: string; label: string; for: string[]; num?: boolean }[] = [
  { key: 'panel_model', label: 'Panel model', for: ['solar'] },
  { key: 'panel_count', label: 'Number of panels', for: ['solar'], num: true },
  { key: 'kwp', label: 'System size (kWp)', for: ['solar'], num: true },
  { key: 'inverter_model', label: 'Inverter model', for: ['solar', 'battery'] },
  { key: 'inverter_kw', label: 'Inverter (kW)', for: ['solar', 'battery'], num: true },
  { key: 'battery_model', label: 'Battery model', for: ['battery'] },
  { key: 'battery_kwh', label: 'Battery usable capacity (kWh)', for: ['battery'], num: true },
  { key: 'heat_pump_model', label: 'Heat pump model', for: ['heatpump'] },
  { key: 'heat_pump_kw', label: 'Heat pump (kW)', for: ['heatpump'], num: true },
  { key: 'ev_charger_model', label: 'EV charger model', for: ['ev'] },
  { key: 'mpan', label: 'MPAN', for: ['solar', 'battery', 'heatpump', 'ev'] },
];

export const detailsFor = (products: string[]) => JOB_DETAILS.filter((d) => d.for.some((k) => products.includes(k)));
