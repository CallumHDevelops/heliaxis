import 'server-only';
import type { SwitchInput } from '@/lib/handover/inputs';
import { begin } from './common';

/**
 * HX-HO-09's own page, "How to switch your system off" (SPEC 4.5): where this house's switches are (the
 * consumer unit circuit, the AC, DC and battery isolators), the order to switch them, and the
 * back-up warning when the battery keeps circuits on in a power cut. The words are the draft the
 * owner approved (DRAFTS.shutdown); the manufacturers' own start-up and shutdown procedures follow
 * it in the pack, from the product library.
 */
export const SWITCH_OFF_TITLE = 'How to switch your system off';

export async function makeSwitchOff(s: SwitchInput): Promise<Uint8Array> {
  const kit = await begin('HX-HO-09', SWITCH_OFF_TITLE, s);
  // The same safety line ends each technology's wording: once, at the bottom.
  const alarm = new Set<string>();
  s.sections.forEach((sec, i) => {
    kit.section(sec.title, { intro: i === 0 ? 'In this order. Each switch is labelled.' : null });
    const order = sec.steps.filter((l) => /^\d\./.test(l));
    if (order.length) kit.paragraph(order.join('\n'));
    for (const l of sec.steps.filter((x) => !/^\d\./.test(x))) {
      if (/keep away/.test(l)) alarm.add(l);
      else kit.paragraph(l, { bold: /back-up power|live in daylight|freeze/.test(l) });
    }
  });
  for (const l of alarm) kit.paragraph(l, { bold: true });
  if (s.procedures.length) {
    kit.section('The manufacturers’ procedures');
    kit.paragraph(`Starting up and shutting down, step by step, in the manufacturers’ own words: ${s.procedures.join('; ')}. They follow this page.`);
  }
  return kit.save();
}
