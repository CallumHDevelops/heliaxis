import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { accessToken, dialTarget, dialTwiml, twilioSignature, validSignature } from '@/lib/calls/twilio';

beforeEach(() => {
  process.env.TWILIO_ACCOUNT_SID = 'ACtest';
  process.env.TWILIO_API_KEY_SID = 'SKtest';
  process.env.TWILIO_API_KEY_SECRET = 'secret';
  process.env.TWILIO_TWIML_APP_SID = 'APtest';
});

describe('webhook signature', () => {
  // The worked example in Twilio's own documentation.
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2';
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' };
  it('matches Twilio’s documented value', () => {
    expect(twilioSignature(url, params, '12345')).toBe('0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  });
  it('accepts the right signature and refuses a wrong one or a changed field', () => {
    const sig = twilioSignature(url, params, '12345');
    expect(validSignature(url, params, sig, '12345')).toBe(true);
    expect(validSignature(url, { ...params, To: '+447000000000' }, sig, '12345')).toBe(false);
    expect(validSignature(url, params, null, '12345')).toBe(false);
    expect(validSignature(url, params, sig, '')).toBe(false);
  });
});

describe('access token', () => {
  it('is a signed JWT that can only place calls, carrying the person’s id', () => {
    const t = accessToken('user-1', { staffId: 'user-1' }, { now: 1_000_000_000_000, ttlS: 600 });
    const [h, p, s] = t.split('.');
    expect(createHmac('sha256', 'secret').update(`${h}.${p}`).digest('base64url')).toBe(s);
    const body = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(body.iss).toBe('SKtest');
    expect(body.sub).toBe('ACtest');
    expect(body.exp).toBe(1_000_000_600);
    expect(body.grants.identity).toBe('user-1');
    expect(body.grants.voice.incoming.allow).toBe(false);
    expect(body.grants.voice.outgoing).toEqual({ application_sid: 'APtest', params: { staffId: 'user-1' } });
  });
});

describe('numbers and TwiML', () => {
  it('dials real numbers and refuses premium and special ones', () => {
    expect(dialTarget('07981 784712')).toEqual({ ok: true, e164: '+447981784712' });
    expect(dialTarget('+441633965205').ok).toBe(true);
    expect(dialTarget('09061234567').ok).toBe(false);
    expect(dialTarget('070 1234 5678').ok).toBe(false);
    expect(dialTarget('banana').ok).toBe(false);
    expect(dialTarget(null).ok).toBe(false);
  });
  it('rings the number from our caller ID, records both sides and escapes the callback address', () => {
    const x = dialTwiml({ to: '+447981784712', callerId: '+441633965205', recordedUrl: 'https://x.test/r?to=1&staff=2' });
    expect(x).toContain('<Number>+447981784712</Number>');
    expect(x).toContain('callerId="+441633965205"');
    expect(x).toContain('record="record-from-answer-dual"');
    expect(x).toContain('recordingStatusCallback="https://x.test/r?to=1&amp;staff=2"');
  });
});
