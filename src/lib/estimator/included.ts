/** What a quote includes, in words a customer understands. Pure: the results screen and the PDF both use it. Only things Heliaxis does; no warranty term is named unless it is set. */
export type IncludedArgs = {
  panels: number;
  inverter: string | null;
  batteryName: string | null;
  scaffolding: boolean;
  workmanshipYears: number;
  /** The package's own list from the admin: when it has lines, it is used as it is. */
  packageIncludes?: string[];
  /** The panel's make and model from the admin, when it is set. */
  panelModel?: string;
};

export function includedItems(a: IncludedArgs): string[] {
  const own = (a.packageIncludes ?? []).map((x) => x.trim()).filter(Boolean);
  if (own.length) return own;
  return [
    a.inverter ? `${a.inverter}` : 'GoodWe hybrid inverter',
    `${a.panels} ${a.panelModel ? `${a.panelModel} ` : ''}solar panels`,
    'Roof mounting system',
    ...(a.scaffolding ? ['Scaffolding'] : []),
    ...(a.batteryName ? [a.batteryName] : []),
    'All the electrical work',
    'Grid (DNO) application, handled for you',
    'MCS certificate and handover pack',
    'Monitoring app set-up',
    'Help setting up your tariff and Smart Export Guarantee',
    ...(a.workmanshipYears > 0 ? [`${a.workmanshipYears}-year workmanship warranty`] : []),
    'GoodWe manufacturer warranty',
  ];
}

/**
 * One plain line on what an included item is, for the "What's included" list. Only what Heliaxis does; no warranty term or standard
 * is claimed that is not in the item itself. Null for an item we have no line for (an admin's own package wording, say).
 */
export function explainIncluded(item: string): string | null {
  const x = item.toLowerCase();
  if (/workmanship/.test(x)) return 'Our own cover for the installation work, for the years shown.';
  if (/manufacturer warranty/.test(x)) return 'The maker’s own warranty on the inverter and battery. The terms depend on the model, and your quote gives them.';
  if (/inverter/.test(x)) return 'Turns the panels’ power into electricity your home can use, and runs the battery now or later.';
  if (/battery/.test(x)) return 'Stores the daytime sun you do not use, for the evening and overnight.';
  if (/panel/.test(x)) return 'Laid out to fit your roof, as in your estimate.';
  if (/mounting/.test(x)) return 'The rails, hooks and clamps that fix the panels to your roof.';
  if (/scaffold/.test(x)) return 'Put up for the install and taken down after, in the price.';
  if (/electrical/.test(x)) return 'The cabling and fittings, and connecting the system into your home’s supply.';
  if (/dno|grid/.test(x)) return 'We tell your network operator, or apply for approval first when a system needs it.';
  if (/mcs/.test(x)) return 'The certificate for your system, which you need to be paid for exports, with your handover documents.';
  if (/monitoring/.test(x)) return 'We set up the app so you can see what your system makes and uses.';
  if (/tariff|export guarantee/.test(x)) return 'We help you choose a tariff and sign up to be paid for what you export.';
  return null;
}
