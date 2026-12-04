/**
 * The page side of the dialler: a Call button asks for a call with `startDial`, and the DialBar (mounted once in the admin
 * layout) places it. When the dialler isn't set up (or the bar isn't there yet) `startDial` says no and the button's own
 * `tel:` link carries on as before, so nothing breaks without it.
 */
export type DialRequest = { to: string; name?: string; projectId?: string | null };
export const DIAL_EVENT = 'hx:dial';

type W = Window & { hxDialReady?: boolean };

/** True when the dialler took the call: the caller should then stop the link's default action. */
export function startDial(req: DialRequest): boolean {
  if (typeof window === 'undefined' || !(window as W).hxDialReady) return false;
  window.dispatchEvent(new CustomEvent<DialRequest>(DIAL_EVENT, { detail: req }));
  return true;
}
