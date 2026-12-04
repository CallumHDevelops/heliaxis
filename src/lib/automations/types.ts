/**
 * The automated-messages register: every message HAP sends by itself (on a timer, or because something happened),
 * written out so Cal can read each one. The entries live in registry.ts and are written by hand from the code,
 * so when an automation changes, its entry changes too (see the note at the top of registry.ts).
 */
export type AutoChannel = 'WhatsApp' | 'SMS' | 'Email';

export type AutoGroup =
  | 'New enquiries'
  | 'WhatsApp'
  | 'Surveys & appointments'
  | 'Quotes & estimates'
  | 'Customer jobs & portal'
  | 'Reviews'
  | 'Staff & subcontractors';

export type AutoRisk = { level: 'high' | 'medium' | 'low'; note: string };

export type AutoMessage = {
  /** Stable key, kebab-case. */
  id: string;
  name: string;
  group: AutoGroup;
  /** Who it goes to: leads, customers, staff or subcontractors. */
  audience: 'Lead' | 'Customer' | 'Staff' | 'Subcontractor' | 'Anyone who asks';
  /** What makes it go, in plain words ("a Meta lead form arrives"). */
  trigger: string;
  channels: AutoChannel[];
  /** The wording the person receives, as exact as the code allows. {first} style blanks are marked in braces. */
  wording: string;
  /** When it goes: straight away, a delay, quiet hours, a cron schedule. */
  timing: string;
  /** How to stop it: the setting or env var, or "no switch: needs a code change". */
  offSwitch: string;
  /** Does it check opt-outs / "STOP" / do-not-contact before sending? */
  respectsOptOut: 'yes' | 'no' | 'n/a' | 'partly';
  /** Source files, repo-relative. */
  files: string[];
  /** How a send is recorded, so the sent log can find it: table and what marks it. */
  loggedAs: string;
  risks: AutoRisk[];
};
