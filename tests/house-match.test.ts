import { describe, expect, it } from 'vitest';
import { matchHouse } from '@/lib/estimator/house-match';

const marine = ['1 Marine Terrace, Sudbrook', '2 Marine Terrace, Sudbrook', '12 Marine Terrace, Sudbrook', '22 Marine Terrace, Sudbrook', '2A Marine Terrace, Sudbrook'].map((address) => ({ address }));

describe('finding the typed house on its postcode', () => {
  it('matches the house number exactly (2 is not 12, 22 or 2A)', () => {
    expect(matchHouse('2 Marine Terrace', marine)?.address).toBe('2 Marine Terrace, Sudbrook');
    expect(matchHouse('2a marine terrace', marine)?.address).toBe('2A Marine Terrace, Sudbrook');
    expect(matchHouse('12', marine)?.address).toBe('12 Marine Terrace, Sudbrook');
  });
  it('matches a house name, and gives up on what is not there', () => {
    const list = [{ address: 'Rose Cottage, Church Lane' }, { address: 'The Old Mill, Church Lane' }];
    expect(matchHouse('Rose Cottage', list)?.address).toBe('Rose Cottage, Church Lane');
    expect(matchHouse('Ivy House', list)).toBeNull();
    expect(matchHouse('7 Derby Close', marine)).toBeNull();
  });
  it('finds a house number that comes after a flat', () => {
    expect(matchHouse('10', [{ address: 'Flat 1, 10 High Street' }])?.address).toBe('Flat 1, 10 High Street');
  });
});
