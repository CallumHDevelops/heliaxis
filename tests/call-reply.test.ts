import { describe, expect, it } from 'vitest';
import { callReplyFallback, safeCallReply } from '@/lib/whatsapp/call-reply';

describe('call-back replies', () => {
  it('the plain reply names them and the day', () => {
    expect(callReplyFallback('Syed', 'tomorrow')).toBe('No problem, Syed. I’ll give you a call tomorrow.');
    expect(callReplyFallback('', 'today')).toBe('No problem. I’ll give you a call today.');
  });
  it('lets a short friendly reply through', () => {
    expect(safeCallReply('No problem at all, Syed. I’ll give you a call tomorrow.')).toBe('No problem at all, Syed. I’ll give you a call tomorrow.');
  });
  it('refuses anything with a time, price, link or placeholder, or that does not say it will call', () => {
    for (const bad of ['No problem, I’ll call you at 10:30 tomorrow.', 'No problem, I’ll call tomorrow, our quote is £9,000', 'No problem {name}, I’ll call tomorrow', 'Lovely, speak soon', 'No problem, I’ll call tomorrow https://heliaxis.co.uk']) expect(safeCallReply(bad)).toBeNull();
  });
});
