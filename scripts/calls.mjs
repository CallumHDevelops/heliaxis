#!/usr/bin/env node
// Calls by hand, against the live site (the work runs there, with its keys):
//
//   CRON_SECRET=… node scripts/calls.mjs process <Rinkel call id>   take one call end to end now
//   CRON_SECRET=… node scripts/calls.mjs backfill <days>            queue every call from the last N days
//   CRON_SECRET=… node scripts/calls.mjs webhooks                   subscribe our Rinkel webhooks
//   CRON_SECRET=… node scripts/calls.mjs run                        work through the queue once
//
// SITE=https://heliaxis.co.uk by default. A backfill is rate-limited by the worker (Rinkel allows 60
// requests a minute), so a large one takes a while: run `run` again, or leave it to the cron.
const [cmd, arg] = process.argv.slice(2);
const site = (process.env.SITE || 'https://heliaxis.co.uk').replace(/\/$/, '');
const secret = process.env.CRON_SECRET;
if (!secret || !cmd) {
  console.error('Usage: CRON_SECRET=… node scripts/calls.mjs process <callId> | backfill <days> | webhooks | run');
  process.exit(1);
}
const q = { process: `call=${encodeURIComponent(arg || '')}`, backfill: `backfill=${Number(arg) || 7}`, webhooks: 'webhooks=1', run: '' }[cmd];
if (q === undefined || (cmd === 'process' && !arg)) {
  console.error(`Unknown or incomplete command: ${cmd}`);
  process.exit(1);
}
const res = await fetch(`${site}/api/cron/calls${q ? `?${q}` : ''}`, { headers: { Authorization: `Bearer ${secret}` } });
console.log(res.status, JSON.stringify(await res.json().catch(() => ({})), null, 2));
process.exit(res.ok ? 0 : 1);
