import 'server-only';
import type { QboMappings } from './mapping-types';

/**
 * STUB, for the QuickBooks push track only. The real loader (reading qbo_tax_code_map, qbo_item_map and qbo_class_map) is
 * built by the mappings track on its own branch; when the branches are merged, keep that file and drop this one.
 * Empty maps mean every VAT rate is unmapped, so a push is blocked: the safe default.
 */
export async function loadMappings(): Promise<QboMappings> {
  return { tax: {}, item: {}, cls: {} };
}
