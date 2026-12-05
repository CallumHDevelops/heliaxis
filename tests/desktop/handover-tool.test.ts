import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TOOLS } from '@/lib/assistant/tools';
import { STRICT_TOOLS } from '@/lib/assistant/run';

const src = readFileSync(path.resolve(__dirname, '../../src/lib/assistant/handover-tools.ts'), 'utf8');

describe('the handover pack tool', () => {
  it('is registered and not strict', () => {
    expect(TOOLS.some((t) => t.name === 'get_handover_pack')).toBe(true);
    expect(STRICT_TOOLS.has('get_handover_pack')).toBe(false);
  });
  it('says plainly it is read only', () => {
    const t = TOOLS.find((x) => x.name === 'get_handover_pack')!;
    expect(t.description).toMatch(/read only/i);
    expect(t.description).toMatch(/does not upload/i);
  });
  it('writes nothing to the database or storage', () => {
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|remove|upload)\(/);
    expect(src).not.toMatch(/patchSlotData|refreshHandover|buildHandover|sendHandover|tellCustomer|markNotNeeded|recordPayment|createSignedUploadUrl/);
  });
  it('sends nothing to anyone', () => {
    expect(src).not.toMatch(/resend|ms365|sendMail|whatsapp\/send|sendManual|sendSms|notify\(/i);
  });
  it('reads the same view as the Handover tab, for a checked job id', () => {
    expect(src).toMatch(/handoverView\(db, id\)/);
    expect(src.indexOf('isUuid(id)')).toBeLessThan(src.indexOf('handoverView(db, id)'));
  });
});
