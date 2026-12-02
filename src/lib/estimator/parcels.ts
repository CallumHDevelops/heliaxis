import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

export type LngLat = { lat: number; lng: number };

/** HM Land Registry's attribution, shown wherever a plot is drawn (INSPIRE Index Polygons). */
export const PLOT_ATTRIBUTION = `Plot from HM Land Registry INSPIRE Index Polygons: Crown copyright and database rights ${new Date().getFullYear()}, reproduced with the permission of HM Land Registry; polygons Crown copyright and database rights Ordnance Survey AC0000851063`;

/**
 * The registered plot (title extent) that the point stands in, from the INSPIRE polygons loaded into land_parcels (see
 * scripts/land-registry). Its outer boundary as lat/lng, or null where none is loaded, the point is on unregistered land, or the
 * plot is too big to be one home's (over 5,000 m²: a field or an estate, which says nothing about where a party wall runs).
 */
export async function plotAt(at: LngLat): Promise<{ ring: LngLat[]; areaM2: number } | null> {
  try {
    const db = createAdminClient();
    const res = await Promise.race([
      db.rpc('parcel_at', { lat: at.lat, lng: at.lng }),
      new Promise<null>((r) => setTimeout(() => r(null), 2500)),
    ]);
    const row = res && !res.error && Array.isArray(res.data) ? (res.data[0] as { geojson: string; area_m2: number } | undefined) : undefined;
    if (!row || !(row.area_m2 > 0) || row.area_m2 > 5000) return null;
    const g = JSON.parse(row.geojson) as { coordinates: [number, number][][] };
    const ring = (g.coordinates?.[0] ?? []).map(([lng, lat]) => ({ lat, lng }));
    return ring.length >= 4 ? { ring, areaM2: Math.round(row.area_m2) } : null;
  } catch {
    return null;
  }
}
