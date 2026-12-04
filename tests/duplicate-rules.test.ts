import { describe, expect, it } from 'vitest';
import { sameNameIsSamePerson } from '@/lib/crm/duplicate-rules';

describe('sameNameIsSamePerson (people who share only a name)', () => {
  it('two Jason Morgans in different places are two people', () => {
    expect(sameNameIsSamePerson({ postcode: 'CF641TA', phone: '07970426290' }, { postcode: 'BA4 5BE', phone: '+447583373100' })).toBe(false);
  });
  it('the same postcode is enough, whatever else differs', () => {
    expect(sameNameIsSamePerson({ postcode: 'CF64 1TA', phone: '07970426290' }, { postcode: 'cf641ta', phone: '07700900123', email: 'x@y.co' })).toBe(true);
  });
  it('different numbers on both, with nothing else, are two people', () => {
    expect(sameNameIsSamePerson({ phone: '07970426290' }, { phone: '07700900123' })).toBe(false);
    expect(sameNameIsSamePerson({ email: 'a@x.co' }, { email: 'b@y.co' })).toBe(false);
  });
  it('the same area and nothing against it still counts', () => {
    expect(sameNameIsSamePerson({ postcode: 'CF64 1TA' }, { postcode: 'CF64 2AB' })).toBe(true);
  });
  it('a bare record (a name and nothing else) can be the same person', () => {
    expect(sameNameIsSamePerson({ postcode: 'CF64 1TA', phone: '07970426290' }, {})).toBe(true);
    expect(sameNameIsSamePerson({ phone: '07970426290' }, { email: null })).toBe(true);
  });
  it('one has a number and the other an email, nothing shared: not enough', () => {
    expect(sameNameIsSamePerson({ phone: '07970426290' }, { email: 'a@x.co' })).toBe(false);
  });
});
