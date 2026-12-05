import { after, NextResponse } from 'next/server';
import { recordLookup } from '@/lib/estimator/lookups';
import { fallbackYield } from '@/lib/estimator/calc';
import { pvgisYield } from '@/lib/estimator/pvgis';
import { buildingOutline } from '@/lib/estimator/osm';
import { osBuildingBlock } from '@/lib/estimator/os-buildings';
import { place, postcodeAddresses } from '@/lib/estimator/address-lookup';
import { matchHouse } from '@/lib/estimator/house-match';
import { analyseRoof, rawLayers, type RoofPicture } from '@/lib/estimator/layers';
import { reviewRoof, roofAiOn } from '@/lib/estimator/roof-ai';
import { plotAt } from '@/lib/estimator/parcels';
import { gzipSync } from 'node:zlib';
import { createAdminClient } from '@/lib/supabase/admin';
import { roofFromGoogle, mapFromGoogle, tidyPanels, aspectFromBearing, directionFor, type GoogleBuilding, type MapData, type RoofFound } from '@/lib/estimator/roof';
import { signView } from '@/lib/estimator/sign';
import { readEstimatorSettings } from '@/lib/estimator/settings';
import { serverTiming, timed, type Timings } from '@/lib/estimator/timing';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const json = (b: unknown, status = 200, timings?: Timings) => NextResponse.json(timings ? { ...(b as object), timings } : b, { status, headers: { 'Cache-Control': (b as { found?: boolean }).found ? 'private, max-age=600' : 'no-store', ...(timings ? { 'Server-Timing': serverTiming(timings) } : {}) } });

type Found = { found: true; address: string; lat: number; lng: number; roof: RoofFound; kwhPerKwp: number; monthly: number[] | null; imageryDate: string | null; /** How the roof was read: 'ok', or why we fell back to Google's own layout. */ layers?: string; map: (MapData & { imageUrl: string; outline: { lat: number; lng: number }[] | null }) | null };
type Miss = { found: false; address?: string; postcode?: string; reason: 'not_configured' | 'bad_address' | 'no_address' | 'not_covered' | 'busy' | 'error'; detail?: string };

/** Same address asked again within a day is answered from memory (so it is only billed once). */
const cache = new Map<string, { at: number; value: Found | Miss }>();
const perIp = new Map<string, number[]>();
let day = { key: '', n: 0 };

function allowed(ip: string): 'ok' | 'ip' | 'day' {
  const now = Date.now();
  const recent = (perIp.get(ip) ?? []).filter((t) => now - t < 3600_000);
  if (recent.length >= 15) return 'ip';
  const today = new Date().toISOString().slice(0, 10);
  if (day.key !== today) day = { key: today, n: 0 };
  if (day.n >= Number(process.env.SOLAR_LOOKUPS_PER_DAY || 200)) return 'day';
  recent.push(now);
  perIp.set(ip, recent);
  day.n++;
  if (perIp.size > 5000) perIp.clear();
  return 'ok';
}

type Geo = { lat: number; lng: number; address: string };
type GeoOut = { geo: Geo | null; why: string };

/** Never let a key appear in a message we hand back. */
const clean = (t: string) => t.replace(/key=[A-Za-z0-9_-]+/g, 'key=…').replace(/AIza[0-9A-Za-z_-]{20,}/g, '…').slice(0, 300);

/**
 * House number and postcode to a point on the building. Mapbox (as SimpliPV uses) when MAPBOX_TOKEN is set, otherwise
 * Google's Geocoding with the Solar key. A street or postcode centre is refused (it could be a neighbour's roof); an address
 * point or an interpolated house number is accepted, because the visitor then confirms it from the picture.
 */
async function geocode(line: string, pc: string): Promise<GeoOut> {
  const query = `${line}, ${pc}`;
  const mapbox = process.env.MAPBOX_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  if (mapbox) {
    const r = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?access_token=${mapbox}&country=GB&types=address&limit=1`, { signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (!r) return { geo: null, why: 'Mapbox did not answer' };
    if (!r.ok) return { geo: null, why: `Mapbox returned ${r.status}` };
    const f = ((await r.json()) as { features?: { center?: number[]; place_name?: string; properties?: { accuracy?: string } }[] }).features?.[0];
    if (!f?.center) return { geo: null, why: 'Mapbox found no address for that' };
    const acc = f.properties?.accuracy;
    if (acc && !['rooftop', 'parcel', 'point', 'interpolated'].includes(acc)) return { geo: null, why: `Mapbox only found the ${acc}, not the house` };
    return { geo: { lng: f.center[0], lat: f.center[1], address: String(f.place_name || query) }, why: 'ok' };
  }
  const key = process.env.GOOGLE_SOLAR_API_KEY;
  if (!key) return { geo: null, why: 'No key' };
  const referer = process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk';
  const ask = async (qs: string) => {
    const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${qs}&region=gb&key=${key}`, { headers: { Referer: referer }, signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (!r) return { err: 'Google Geocoding did not answer' } as const;
    const d = (await r.json().catch(() => null)) as { status?: string; error_message?: string; results?: { geometry?: { location?: { lat: number; lng: number }; location_type?: string }; formatted_address?: string }[] } | null;
    if (!d) return { err: `Google Geocoding returned ${r.status} with no readable answer` } as const;
    if (d.status && d.status !== 'OK' && d.status !== 'ZERO_RESULTS') return { err: clean(`Google Geocoding says ${d.status}${d.error_message ? `: ${d.error_message}` : ''}`) } as const;
    return { g: d.results?.[0] } as const;
  };
  // Tried in turn: the whole address as text, then the house within the postcode (which stops Google settling for the area), then
  // the house number alone within the postcode.
  const number = line.match(/^\s*(\d+[A-Za-z]?)\b/)?.[1];
  const tries = [
    `address=${encodeURIComponent(query)}&components=country:GB`,
    `address=${encodeURIComponent(line)}&components=${encodeURIComponent(`postal_code:${pc}|country:GB`)}`,
    ...(number && number !== line.trim() ? [`address=${encodeURIComponent(number)}&components=${encodeURIComponent(`postal_code:${pc}|country:GB`)}`] : []),
  ];
  let why = 'Google Geocoding found no address for that';
  for (const qs of tries) {
    const o = await ask(qs);
    if ('err' in o) return { geo: null, why: o.err ?? 'Google Geocoding failed' };
    const g = o.g;
    if (!g?.geometry?.location) continue;
    const t = g.geometry.location_type;
    if (t === 'ROOFTOP' || t === 'RANGE_INTERPOLATED' || t === 'GEOMETRIC_CENTER') return { geo: { lat: g.geometry.location.lat, lng: g.geometry.location.lng, address: g.formatted_address || query }, why: 'ok' };
    why = `Google Geocoding only found the area (${t}), not the house`;
  }
  return { geo: null, why };
}

/** The house in Royal Mail's list of addresses on the postcode (Ideal Postcodes). Null when it is not there. */
async function housePoint(line: string, pc: string): Promise<Geo | null> {
  const hit = matchHouse(line, await postcodeAddresses(pc));
  return hit ? { lat: hit.lat, lng: hit.lng, address: `${hit.address}, ${pc.toUpperCase()}` } : null;
}

async function solar(lat: number, lng: number, key: string): Promise<{ b: GoogleBuilding & { imageryDate?: { year: number; month: number; day: number } } | null; error: boolean; why: string }> {
  const referer = process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk';
  for (const quality of ['HIGH', 'MEDIUM']) {
    const u = new URL('https://solar.googleapis.com/v1/buildingInsights:findClosest');
    u.searchParams.set('location.latitude', String(lat));
    u.searchParams.set('location.longitude', String(lng));
    u.searchParams.set('requiredQuality', quality);
    u.searchParams.set('key', key);
    // The key may be limited to certain websites: say which one is asking (as SimpliPV does), or Google refuses a server call.
    const r = await fetch(u, { headers: { Referer: referer }, signal: AbortSignal.timeout(9000) }).catch(() => null);
    if (!r) return { b: null, error: true, why: 'Google Solar did not answer' };
    if (r.status === 404) continue;
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      return { b: null, error: true, why: clean(`Google Solar returned ${r.status}: ${t}`) };
    }
    return { b: await r.json(), error: false, why: 'ok' };
  }
  return { b: null, error: false, why: 'Google has no roof data for that building' };
}

/**
 * The roof at an address, from Google's Solar API. ?pc=NP265ST&line=2 Marine Terrace
 * Answers { found: false, reason } whenever it can't give a trustworthy roof, and the estimator then asks its questions.
 */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const id = (u.searchParams.get('id') || '').trim();
  let pc = (u.searchParams.get('pc') || '').trim().toUpperCase().slice(0, 9);
  let line = (u.searchParams.get('line') || '').trim().slice(0, 80);
  const key = process.env.GOOGLE_SOLAR_API_KEY;
  if (!key) return json({ found: false, reason: 'not_configured' } satisfies Miss);
  // Preview builds only (behind the Vercel login): how long each step took goes back with the answer. Never on the live site.
  const timings: Timings | undefined = process.env.VERCEL_ENV === 'preview' ? {} : undefined;
  const began = performance.now();
  // A picked address (getAddress.io id) already has its coordinates; otherwise postcode and house are geocoded below.
  const picked = id ? await timed(timings, 'address', () => place(id)) : null;
  if (id && picked) {
    pc = picked.postcode;
    line = picked.address.slice(0, 80);
  }
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(pc)) return json({ found: false, reason: 'bad_address' } satisfies Miss);
  if (line.length < 1) return json({ found: false, reason: 'no_address' } satisfies Miss);

  // The layout packs the admin's own panel, so a change of panel is a fresh answer.
  const est = await timed(timings, 'settings', () => readEstimatorSettings());
  const panel = { w: est.panelWidthM, h: est.panelHeightM };
  const partyGap = est.partyWallGapM;
  const ck = `${picked ? `id|${id}` : `${pc.replace(/\s+/g, '')}|${line.toLowerCase()}`}|${panel.w}x${panel.h}|pw${partyGap}|ai${roofAiOn() ? 1 : 0}`;
  // Preview builds only (behind the Vercel login): ?debug=raw also saves Google's raw layers for this address, for offline work on
  // the roof analysis. Never on the live site.
  const dumpRaw = process.env.VERCEL_ENV === 'preview' && u.searchParams.get('debug') === 'raw';
  let dumpCtx: { address: string; centre: { lat: number; lng: number }; at: { lat: number; lng: number }; outline: unknown; block: unknown; plot: unknown } | null = null;
  const hit = dumpRaw ? undefined : cache.get(ck);
  if (hit && Date.now() - hit.at < 86400_000) {
    note(hit.value, pc);
    return json(hit.value, 200, timings && { ...timings, remembered: 1, total: Math.round(performance.now() - began) });
  }

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'x';
  // (A preview build's ?debug=raw lookups, behind the Vercel login, are not held to the hourly limit: a batch of test houses is run that way.)
  if (!dumpRaw && allowed(ip) !== 'ok') return json({ found: false, reason: 'busy' } satisfies Miss);

  let result: Found | Miss = { found: false, reason: 'error' };
  try {
    // The house's point: the picked address's own, else the house found in Royal Mail's list for the postcode (Ideal Postcodes),
    // else Google's geocoding, which can land a few doors along a terrace.
    const listed = picked ? null : await timed(timings, 'address', () => housePoint(line, pc));
    const { geo, why } = picked && picked.lat !== null && picked.lng !== null ? { geo: { lat: picked.lat, lng: picked.lng, address: picked.address }, why: 'ok' } : listed ? { geo: listed, why: 'ok' } : await timed(timings, 'geocode', () => geocode(line, pc));
    if (!geo) result = { found: false, reason: 'bad_address', detail: why };
    else {
      const { b, error, why: swhy } = await timed(timings, 'building', () => solar(geo.lat, geo.lng, key));
      const first = b ? roofFromGoogle(b, fallbackYield('south', 'typical')) : null;
      if (error) result = { found: false, reason: 'error', detail: swhy };
      else if (!b || !first) result = { found: false, reason: 'not_covered', detail: b ? 'Google found the building but no usable roof faces' : swhy };
      else {
        const d = b.imageryDate;
        const bc = b.center;
        const centre = typeof bc?.latitude === 'number' && typeof bc?.longitude === 'number' ? { lat: bc.latitude, lng: bc.longitude } : { lat: geo.lat, lng: geo.lng };
        let m = mapFromGoogle(b, centre);
        // The house's own outline is found at the address, not at the middle of Google's building: Google often treats a semi or a
        // whole terrace as one building, so its middle can sit on the party wall or a neighbour's house.
        const at = { lat: geo.lat, lng: geo.lng };
        const [os, plot] = await Promise.all([timed(timings, 'outline', () => osBuildingBlock(at)), timed(timings, 'plot', () => plotAt(at))]);
        const outline = os?.outline ?? (await timed(timings, 'outline_osm', () => buildingOutline(at)));
        // Our own reading of the roof from Google's height maps: faces, and panels packed on them. Google's own layout is the fallback.
        const mine = await timed(timings, 'roof', () => analyseRoof(centre, outline, key, process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk', { panel, block: os?.block, partyGap, plot: plot?.ring ?? null, timings, ...(roofAiOn() ? { review: (pic: RoofPicture) => reviewRoof(pic, geo.address) } : {}) }));
        if (dumpRaw) dumpCtx = { address: geo.address, centre, at, outline, block: os?.block ?? null, plot: plot?.ring ?? null };
        let roof = first;
        if (mine.ok && mine.roof.panels.length && mine.roof.main) {
          const mf = mine.roof.main;
          m = { centre, panels: mine.roof.panels, panelW: mine.roof.panelW, panelH: mine.roof.panelH, faces: mine.roof.faces, planes: mine.roof.planes, objects: mine.roof.objects, eaveM: mine.roof.eaveM, storeys: mine.roof.storeys, neighbours: mine.roof.neighbours, fillers: mine.roof.fillers, review: mine.roof.review, plot: mine.roof.plot };
          const aspect = aspectFromBearing(mf.bearing);
          roof = { ...first, bearing: mf.bearing, aspect, angle: Math.max(0, Math.min(60, mf.pitch)), areaM2: mf.areaM2, direction: directionFor(aspect), maxPanels: mine.roof.panels.length, segments: mine.roof.planes.length || first.segments };
        } else if (m) {
          // Only panels that sit on this building's roof, in one group: a stray pair on a bay or lean-to is not shown or counted.
          m.panels = tidyPanels(m.panels, outline);
          if (m.panels.length) roof.maxPanels = Math.min(roof.maxPanels, m.panels.length);
        }
        const y = await timed(timings, 'yield', () => pvgisYield(geo.lat, geo.lng, roof.angle, roof.aspect));
        const kwh = y?.kwhPerKwp ?? fallbackYield(roof.direction, 'typical');
        roof = { ...roof, shade: roofFromGoogle(b, kwh)?.shade ?? roof.shade };
        const layers = mine.ok ? 'ok' : mine.why;
        result = { found: true, address: geo.address, lat: geo.lat, lng: geo.lng, roof, kwhPerKwp: kwh, monthly: y?.monthly ?? null, imageryDate: d ? `${d.year}-${String(d.month).padStart(2, '0')}` : null, layers, map: m ? { ...m, outline: mine.ok ? (mine.roof.outline ?? outline) : outline, imageUrl: `/api/solar/image?lat=${m.centre.lat.toFixed(6)}&lng=${m.centre.lng.toFixed(6)}&sig=${signView(Number(m.centre.lat.toFixed(6)), Number(m.centre.lng.toFixed(6)))}` } : null };
      }
    }
  } catch (e) {
    result = { found: false, reason: 'error', detail: clean(String(e)) };
  }
  // A picked address is known even when its roof is not: the survey form then does not ask for it again.
  if (!result.found && picked) result = { ...result, address: picked.address, postcode: picked.postcode };
  if (dumpCtx) {
    const ctx = dumpCtx;
    const layers = await rawLayers(ctx.centre, key, process.env.NEXT_PUBLIC_SITE_URL || 'https://heliaxis.co.uk').catch(() => null);
    const data = gzipSync(Buffer.from(JSON.stringify({ ...ctx, result, layers }))).toString('base64');
    await createAdminClient().from('estimator_debug_dumps').insert({ address: ctx.address, data }).then(() => null, () => null);
  }
  // Only a good answer is remembered: a failure is tried again next time, so fixing a setting works at once.
  if (result.found) cache.set(ck, { at: Date.now(), value: result });
  if (cache.size > 2000) cache.clear();
  // A test lookup on a preview build (?debug=raw) is not put on the follow-up list: nobody at that address asked. With &brief=1 it
  // answers in a line (what was found, and that the raw layers were saved) instead of with the whole roof.
  if (!dumpRaw) note(result, pc, line);
  if (dumpRaw && u.searchParams.get('brief') === '1') {
    const brief = result.found
      ? { found: true, address: result.address, lat: result.lat, lng: result.lng, layers: result.layers ?? null, planes: result.map?.planes?.length ?? 0, storeys: result.map?.storeys ?? null, neighbours: result.map?.neighbours?.length ?? 0, saved: !!dumpCtx }
      : { found: false, address: result.address ?? null, reason: result.reason, detail: result.detail ?? null, saved: !!dumpCtx };
    return NextResponse.json(brief, { headers: { 'Cache-Control': 'no-store' } });
  }
  return json(result, 200, timings && { ...timings, total: Math.round(performance.now() - began) });
}

/** Every address looked up goes on the list behind the follow-up letters, after the answer has gone. */
function note(r: Found | Miss, pc: string, line?: string) {
  const address = 'address' in r && typeof r.address === 'string' && r.address ? r.address : line ? `${line}, ${pc}` : '';
  if (!address) return;
  const postcode = (r as { postcode?: string }).postcode || address.match(/[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}/i)?.[0] || pc;
  const roof = r.found
    ? { found: true, maxPanels: r.roof.maxPanels, planes: r.roof.segments, bearing: r.roof.bearing, pitch: r.roof.angle, storeys: r.map?.storeys ?? null, kwhPerKwp: Math.round(r.kwhPerKwp) }
    : { found: false, reason: r.reason };
  after(() => recordLookup({ address, postcode, lat: r.found ? r.lat : null, lng: r.found ? r.lng : null, roof }));
}
