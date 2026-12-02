/**
 * Contract between the mapping screens (which save these) and the QuickBooks push (which reads them).
 * Keys: tax by VAT rate as a string ('0', '5', '20'); item by HAP line category ('default', 'deposit', 'panels', …);
 * cls by technology code ('PV', 'BS', 'EV', 'AC', 'HP', 'IR', 'OH'). A missing tax key blocks the push; never fall back.
 */
export type QboRef = { id: string; name: string | null };
export type QboMappings = { tax: Record<string, QboRef>; item: Record<string, QboRef>; cls: Record<string, QboRef> };
