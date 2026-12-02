'use client';

import { useEffect, useMemo, useState } from 'react';
import { compassWord } from '@/lib/estimator/roof';
import { MAP_SIZE, panelPolygon, pointsAttr, toPixel } from '@/lib/estimator/overlay';
import { OBJECT_NAMES, planeLetter, type RoofHit } from './RoofMap';

const MATERIAL: Record<string, string> = { slate: 'a slate roof', concrete_tile: 'a concrete tiled roof', clay_tile: 'a clay tiled roof', metal: 'a metal roof', felt: 'a felt or membrane roof' };
const PLURAL: Record<string, string> = { chimney: 'chimneys', vent: 'vents or flues', dormer: 'dormers', skylight: 'skylights', panels: 'sets of existing panels', aerial: 'aerials or dishes', tree: 'overhanging trees', raised: 'higher parts of the roof' };

/** "a chimney and 2 dormers": what we found on the roof, in words. */
export function objectWords(kinds: string[]): string {
  const n = new Map<string, number>();
  for (const k of kinds) n.set(k, (n.get(k) ?? 0) + 1);
  const parts = [...n].map(([k, c]) => (c === 1 ? `a ${(OBJECT_NAMES[k] ?? k).toLowerCase()}` : `${c} ${PLURAL[k] ?? k}`));
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

type Line = { key: string; text: string; ai?: boolean };

/**
 * What we found on this roof, played back over the aerial picture: the building, each roof face, what is on the roof, the AI check and the
 * panels, one after another, with the list beside it ticking off the same findings. Everything shown is this house's own result; the
 * pace is only so it can be followed. onDone fires when it has all been shown (straight away for reduced motion, or on "Show it all").
 */
export function RoofScan({ hit, onDone }: { hit: RoofHit; onDone: () => void }) {
  const map = hit.map;
  const planes = useMemo(() => (map?.planes ?? []).filter((p) => p.areaM2 >= 3).slice(0, 6), [map]);
  const objects = useMemo(() => map?.objects ?? [], [map]);
  const lines = useMemo<Line[]>(() => {
    const out: Line[] = [...(map?.plot ? [{ key: 'plot', text: 'Found your property’s boundary' }] : []), { key: 'b', text: map?.storeys ? `Found your building: ${map.storeys === 1 ? 'one storey' : `${map.storeys} storeys`}` : 'Found your building' }];
    if (planes.length) planes.forEach((p, i) => out.push({ key: `p${i}`, text: `Roof face ${planeLetter(i)}: faces ${compassWord(p.bearing)}, ${Math.round(p.pitch)}°, ${Math.round(p.areaM2)} m²` }));
    else out.push({ key: 'p0', text: `Main roof: faces ${compassWord(hit.roof.bearing)}, ${hit.roof.angle}°, about ${hit.roof.areaM2} m²` });
    out.push({ key: 'o', text: objects.length ? `Kept clear of ${objectWords(objects.map((o) => o.kind))}` : 'Nothing on the roof in the way' });
    const rv = map?.review;
    if (rv) out.push({ key: 'ai', ai: true, text: `Checked the picture with AI${rv.material && MATERIAL[rv.material] ? `: ${MATERIAL[rv.material]}` : ''}${rv.added ? `, and it spotted ${rv.added} more to avoid` : ''}` });
    out.push({ key: 'n', text: `Room for about ${hit.roof.maxPanels} panels` });
    return out;
  }, [map, planes, objects, hit.roof]);

  // How far the playback has got: one step per line of the list.
  const quick = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [at, setAt] = useState(quick ? lines.length : 0);
  const finished = at >= lines.length;
  useEffect(() => {
    if (finished) return;
    const t = setTimeout(() => setAt((n) => n + 1), at === 0 ? 500 : 380);
    return () => clearTimeout(t);
  }, [at, finished]);
  useEffect(() => {
    if (finished) onDone();
  }, [finished, onDone]);

  const shownKeys = new Set(lines.slice(0, at).map((l) => l.key));
  const facesOn = planes.filter((_, i) => shownKeys.has(`p${i}`)).length;
  const objectsOn = shownKeys.has('o');
  const panelsOn = shownKeys.has('n');
  const px = (g: { lat: number; lng: number }) => toPixel(g, map!.centre);
  // Zoom in on the building so its faces fill the picture: the outline (or the faces) about 60% of the width, at most 2.4 times.
  const zoom = useMemo(() => {
    if (!map) return null;
    const ring = [...(map.outline ?? planes.flatMap((p) => p.outer)), ...(map.plot ?? [])];
    if (ring.length < 3) return null;
    const pts = ring.map((g) => toPixel(g, map.centre));
    const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
    const k = Math.min(2.4, Math.max(1, (MAP_SIZE * 0.6) / span));
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    // Keep the zoomed picture covering the box.
    const half = MAP_SIZE / 2 / k;
    const fx = Math.min(MAP_SIZE - half, Math.max(half, cx)), fy = Math.min(MAP_SIZE - half, Math.max(half, cy));
    return { k, x: (fx / MAP_SIZE) * 100, y: (fy / MAP_SIZE) * 100 };
  }, [map, planes]);

  return (
    <div className={`est-scan${finished ? ' is-done' : ''}`}>
      {map && (
        <div className="est-mapbox est-scan__map">
          <div className="est-scan__zoom" style={zoom ? { transformOrigin: `${zoom.x}% ${zoom.y}%`, transform: `translate(${50 - zoom.x}%, ${50 - zoom.y}%) scale(${zoom.k})` } : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={map.imageUrl} alt={`Satellite picture of ${hit.address}`} />
          <svg viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            {map.plot && map.plot.length > 3 && (
              <polygon className="est-scan__plot" points={pointsAttr(map.plot.map(px))} fill="none" stroke="#f8bc1e" strokeWidth={2.2 / (zoom?.k ?? 1)} strokeDasharray={`${7 / (zoom?.k ?? 1)} ${5 / (zoom?.k ?? 1)}`} strokeLinejoin="round" />
            )}
            {map.outline && (
              <>
                <path className="est-scan__dim" d={`M0,0H${MAP_SIZE}V${MAP_SIZE}H0Z M${map.outline.map((g) => { const q = px(g); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(' L')}Z`} fill="rgba(12,12,10,.4)" fillRule="evenodd" />
                <polygon className="est-scan__outline" points={pointsAttr(map.outline.map(px))} fill="none" stroke="#fff" strokeWidth={2.4 / (zoom?.k ?? 1)} strokeLinejoin="round" pathLength={1} />
              </>
            )}
            {planes.slice(0, facesOn).map((p, i) => {
              const d = [p.outer, ...p.holes].map((r) => `M${r.map((g) => { const q = px(g); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(' L')}Z`).join(' ');
              return <path key={i} className="est-scan__face" d={d} fillRule="evenodd" fill={p.panels > 0 ? 'rgba(248,188,30,.4)' : 'rgba(166,159,142,.4)'} stroke="#fffdf8" strokeWidth={2 / (zoom?.k ?? 1)} strokeLinejoin="round" />;
            })}
            {objectsOn &&
              objects.map((o, i) => {
                const pts = o.outline.map(px);
                return (
                  <g key={`o${i}`} className="est-scan__obj">
                    <polygon points={pointsAttr(pts)} fill="rgba(255,107,74,.22)" stroke="#ff6b4a" strokeWidth={2 / (zoom?.k ?? 1)} strokeDasharray={`${5 / (zoom?.k ?? 1)} ${3 / (zoom?.k ?? 1)}`} strokeLinejoin="round" />
                    <text x={Math.max(...pts.map((q) => q.x)) + 4 / (zoom?.k ?? 1)} y={pts.reduce((a, q) => a + q.y, 0) / pts.length + 4 / (zoom?.k ?? 1)} fontSize={12 / (zoom?.k ?? 1)} fontFamily="var(--mono), monospace" fill="#fff" stroke="#211f18" strokeWidth={3 / (zoom?.k ?? 1)} paintOrder="stroke">
                      {OBJECT_NAMES[o.kind] ?? o.kind}
                    </text>
                  </g>
                );
              })}
            {panelsOn &&
              map.panels.slice(0, hit.roof.maxPanels).map((p, i) => (
                <polygon key={`n${i}`} className="est-scan__pnl" style={{ animationDelay: `${Math.min(i * 40, 600)}ms` }} points={pointsAttr(panelPolygon({ lat: p.lat, lng: p.lng, orientation: p.o === 'p' ? 'portrait' : 'landscape', azimuth: p.az, pitch: p.pt }, map.panelW, map.panelH, map.centre))} fill="rgba(248,188,30,.85)" stroke="#211f18" strokeWidth={1.2 / (zoom?.k ?? 1)} />
              ))}
            {planes.slice(0, facesOn).map((p, i) => {
              const pts = p.outer.map(px);
              const cx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
              const cy = pts.reduce((a, q) => a + q.y, 0) / pts.length;
              const r = 12 / (zoom?.k ?? 1);
              return (
                <g key={`l${i}`} className="est-scan__face">
                  <circle cx={cx} cy={cy} r={r} fill="#211f18" stroke="#f8bc1e" strokeWidth={2 / (zoom?.k ?? 1)} />
                  <text x={cx} y={cy + r * 0.37} textAnchor="middle" fontSize={r * 1.08} fontFamily="var(--mono), monospace" fill="#fff">
                    {planeLetter(i)}
                  </text>
                </g>
              );
            })}
          </svg>
          </div>
          {!finished && <span className="est-scan__beam" aria-hidden="true" />}
        </div>
      )}
      <div className="est-scan__side">
        <ol className="est-scan__list" aria-live="polite">
          {lines.slice(0, Math.max(at, 0)).map((l) => (
            <li key={l.key} className={l.ai ? 'ai' : ''}>
              {l.ai && <i>AI</i>}
              {l.text}
            </li>
          ))}
          {!finished && <li className="est-scan__now">Showing what we found…</li>}
        </ol>
        {!finished && (
          <button type="button" className="est-link" onClick={() => setAt(lines.length)}>
            Show it all
          </button>
        )}
      </div>
    </div>
  );
}
