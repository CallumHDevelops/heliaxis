import type { QuoteContent } from './types';

/**
 * What a quote is for, from what it says: "2 x GoodWe Lynx U batteries…" is a battery job, "11no. 460W Solar PV Modules…" solar. The job's
 * products decide which paperwork it needs (the proposal pack, the MCS documents, the handover pack), so a job whose quote is signed
 * must not be left with none. Pure. Only what the lines clearly say: an inverter alone is not solar, a charger is an EV one.
 */
const RULES: [string, RegExp][] = [
  ['solar', /\b(solar|pv|photovoltaic|panels?|modules?)\b/i],
  ['battery', /\b(batter(?:y|ies)|lynx|storage|powerwall|givenergy|sigenergy)\b/i],
  ['heatpump', /\b(heat ?pumps?|ashp|air[- ]source)\b/i],
  ['ev', /\b(ev|electric vehicle)\b|\b(ev )?(charger|charge ?point)\b/i],
  ['infrared', /\binfra-?red\b/i],
];

export function productsFromText(text: string): string[] {
  return RULES.filter(([, rx]) => rx.test(text)).map(([k]) => k);
}

/** The products a quote's priced lines (and its title) are for. */
export function productsFromQuote(title: string | null | undefined, content: QuoteContent | null | undefined): string[] {
  const lines = (content?.blocks ?? []).flatMap((b) => (b.type === 'items' ? b.lines.map((l) => l.description) : []));
  return productsFromText([title ?? '', ...lines].join('\n'));
}
