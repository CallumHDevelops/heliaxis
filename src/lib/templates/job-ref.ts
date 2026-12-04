import { isProjectRef } from '@/lib/projects/tech-codes';

/**
 * The old reference shape, from before project-refs.sql: HX-0042, or HX-0042-2
 * for a repeat. Jobs created then still carry one, so it stays.
 */
const LEGACY_REF = /^HX-\d{4,6}(-\d{1,3})?$/i;

/**
 * Is this a job reference SimpliHeat may name?
 *
 * ## Every current reference was being refused
 *
 * A project reference has been the customer's reference plus a two-letter code
 * per technology since `supabase/project-refs.sql` — HX-0198HP for a heat
 * pump, HX-0198PVBS for solar and battery, HX-0198PV2 for a repeat. The forms
 * API matched only the scheme that replaced, so every live heat-pump job came
 * back `400 Not a job reference`, before the database was even asked. The one
 * machine endpoint this app has could not address a single current job, which
 * is why the SimpliHeat link had never carried anything.
 *
 * It reads `isProjectRef` — the rule the rest of the app already uses — rather
 * than growing a second copy of it here. Two spellings of one rule is how the
 * first one came to be wrong.
 */
export const knownJobRef = (ref: string): boolean => isProjectRef(ref) || LEGACY_REF.test(ref);
