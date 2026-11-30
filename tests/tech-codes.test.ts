import { describe, expect, it } from 'vitest';
import { codesFromProducts, findProjectRefs, isProjectRef, orderCodes, parseProjectRef, projectRef } from '@/lib/projects/tech-codes';

describe('project references from technology codes', () => {
  it('joins the codes in the fixed order, whatever order the quote lists them in', () => {
    expect(projectRef('HX-0198', ['PV'])).toBe('HX-0198PV');
    expect(projectRef('HX-0198', ['BS', 'PV'])).toBe('HX-0198PVBS');
    expect(projectRef('HX-0198', ['EV', 'BS', 'PV'])).toBe('HX-0198PVBSEV');
    expect(projectRef('HX-0198', ['BS'])).toBe('HX-0198BS');
    expect(projectRef('HX-0198', ['HP', 'BS', 'PV'])).toBe('HX-0198PVBSHP');
    expect(projectRef('HX-0198', ['AC'])).toBe('HX-0198AC');
    expect(projectRef('HX-0198', ['IR'])).toBe('HX-0198IR');
  });

  it('reads codes from products in the same order', () => {
    expect(codesFromProducts(['battery', 'solar'])).toEqual(['PV', 'BS']);
    expect(codesFromProducts(['heatpump', 'solar', 'battery'])).toEqual(['PV', 'BS', 'HP']);
    expect(codesFromProducts(['led', 'other'])).toEqual([]);
    expect(codesFromProducts([])).toEqual([]);
    expect(codesFromProducts(null)).toEqual([]);
  });

  it('ignores unknown and repeated codes, and any case', () => {
    expect(orderCodes(['bs', 'pv', 'PV', 'XX'])).toEqual(['PV', 'BS']);
    expect(projectRef('HX-0198', ['XX'])).toBeNull();
    expect(projectRef('HX-0198', [])).toBeNull();
  });

  it('numbers a repeat for the same customer, and never reuses a retired ref', () => {
    expect(projectRef('HX-0198', ['PV'], ['HX-0198PV'])).toBe('HX-0198PV2');
    expect(projectRef('HX-0198', ['PV'], ['HX-0198PV', 'HX-0198PV2'])).toBe('HX-0198PV3');
    expect(projectRef('HX-0198', ['PV', 'BS'], ['HX-0198PV'])).toBe('HX-0198PVBS');
    expect(projectRef('HX-0198', ['PV'], ['hx-0198pv'])).toBe('HX-0198PV2');
  });

  it('tells a project ref from a customer ref', () => {
    expect(parseProjectRef('HX-0198PVBS')).toEqual({ customer: 'HX-0198', codes: ['PV', 'BS'], repeat: 1 });
    expect(parseProjectRef('HX-0198PV3')).toEqual({ customer: 'HX-0198', codes: ['PV'], repeat: 3 });
    expect(parseProjectRef('HX-0198')).toBeNull();
    expect(parseProjectRef('HX-0198-2')).toBeNull();
    expect(isProjectRef('HX-10000HP')).toBe(true);
    expect(isProjectRef(null)).toBe(false);
  });

  it('finds project refs on a supplier invoice, tolerant of spaces, a missing hyphen and lower case', () => {
    expect(findProjectRefs('Your ref: HX-0198PVBS / PO-0001')).toEqual(['HX-0198PVBS']);
    expect(findProjectRefs('deliver to site hx0198pv please')).toEqual(['HX-0198PV']);
    expect(findProjectRefs('Order ref HX 0198 PV BS')).toEqual(['HX-0198PVBS']);
    expect(findProjectRefs('HX-0198PV2 and HX-0113HP')).toEqual(['HX-0198PV2', 'HX-0113HP']);
    expect(findProjectRefs('HX-0198PV on site, HX-0198 alone')).toEqual(['HX-0198PV']);
    expect(findProjectRefs('nothing here, HX-0198 alone is the customer')).toEqual([]);
  });
});
