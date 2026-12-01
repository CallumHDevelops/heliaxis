import { describe, expect, it } from 'vitest';
import { productsFromText } from '@/lib/quotes/products';

describe('productsFromText', () => {
  it('a battery-only quote is a battery job', () => {
    expect(productsFromText('2 x GoodWe Lynx U batteries, supplied, installed and commissioned, including commissioning documents')).toEqual(['battery']);
  });
  it('solar with a battery is both; an inverter alone is not solar', () => {
    expect(productsFromText('11no. 460W Solar PV Modules, Railing, Panel Installation, Exchange Inverter and 2no. 5kWh Lynx U')).toEqual(['solar', 'battery']);
    expect(productsFromText('Replacement inverter')).toEqual([]);
  });
  it('heat pumps and chargers', () => {
    expect(productsFromText('Air source heat pump 8kW')).toEqual(['heatpump']);
    expect(productsFromText('7kW EV charger, supplied and fitted')).toEqual(['ev']);
  });
});
