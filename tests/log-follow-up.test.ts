import { describe, expect, it } from 'vitest';
import { findLoggedFollowUp } from '@/lib/email/call-request';

// Monday 30 Nov 2026, 14:00 UK
const now = new Date('2026-11-30T14:00:00Z');
describe('findLoggedFollowUp', () => {
  it('finds "would like a call this evening"', () => {
    const f = findLoggedFollowUp('Called Peter, his wife is currently in hospital. Peter would like a call this evening.', now);
    expect(f).toMatchObject({ ymd: '2026-11-30', time: '18:00', label: 'this evening' });
  });
  it('finds a day and a time', () => {
    expect(findLoggedFollowUp('Ring her back on Friday at 5pm', now)).toMatchObject({ ymd: '2026-12-04', time: '17:00' });
    expect(findLoggedFollowUp('He asked me to call him tomorrow morning', now)).toMatchObject({ ymd: '2026-12-01', time: '09:30', label: 'tomorrow morning' });
  });
  it('ignores a note that only looks back, or names no time', () => {
    expect(findLoggedFollowUp('Called Peter, left a voicemail.', now)).toBeNull();
    expect(findLoggedFollowUp('He would like a call back at some point', now)).toBeNull();
    expect(findLoggedFollowUp('No need to call him tomorrow', now)).toBeNull();
  });
});
