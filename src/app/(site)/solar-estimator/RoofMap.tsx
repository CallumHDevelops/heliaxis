'use client';

import { useMemo, useState } from 'react';
import { PLOT_ATTRIBUTION, PLOT_CONDITIONS_URL, type MapData, type RoofFound } from '@/lib/estimator/roof';
import { panelPolygon, pointsAttr, toPixel, MAP_SIZE } from '@/lib/estimator/overlay';
import { roofLines, roofLinesLabel, type RoofLine } from '@/lib/estimator/map-house';

export type RoofMap = MapData & { imageUrl: string; outline: { lat: number; lng: number }[] | null };
export type RoofHit = { address: string; roof: RoofFound; kwhPerKwp: number; monthly: number[] | null; imageryDate: string | null; map: RoofMap | null };

/** The fill of each roof plane in the "Roof planes" view: golds for the planes with panels, grey for planes we leave empty. */
const PLANE_FILLS = ['rgba(248,188,30,.45)', 'rgba(227,154,12,.42)', 'rgba(199,127,4,.38)', 'rgba(240,200,110,.4)'];
const UNUSED_FILL = 'rgba(166,159,142,.42)';
export const OBJECT_NAMES: Record<string, string> = { chimney: 'Chimney', vent: 'Vent or flue', dormer: 'Dormer', skylight: 'Skylight', panels: 'Existing panels', aerial: 'Aerial or dish', tree: 'Overhanging tree', raised: 'Higher part of the roof' };
/** A, B, C… for the planes, in the order the page lists them. */
export const planeLetter = (i: number) => String.fromCharCode(65 + i);

/** The roof from above, with the building outline and the panels of the suggested system drawn on it. */

export function SolarMap({ map, panels, address, plain = false, planes = false }: { map: RoofMap; panels: number; address: string; plain?: boolean; /** Colour each roof plane we found and number it. */ planes?: boolean }) {
  const [failed, setFailed] = useState(false);
  // The ridges, hips and valleys of the roof as the 3D view builds it, for the planes view.
  const lines = useMemo(() => (planes && !plain && map.planes?.length ? roofLines(map) : []), [map, planes, plain]);
  if (failed) return null;
  const outline = map.outline ? map.outline.map((g) => toPixel(g, map.centre)) : null;
  const shown = map.panels.slice(0, panels);
  return (
    <figure className="est-map">
      <div className="est-mapbox">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={map.imageUrl} alt={`Satellite picture of ${address}`} onError={() => setFailed(true)} />
        <svg viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          {map.plot && map.plot.length > 3 && (
            // The registered plot (Land Registry): the property's boundary, a dashed gold line round the land.
            <g className="est-plot">
              <polygon points={pointsAttr(map.plot.map((g) => toPixel(g, map.centre)))} fill="none" stroke="rgba(33,31,24,.75)" strokeWidth="5" strokeLinejoin="round" />
              <polygon points={pointsAttr(map.plot.map((g) => toPixel(g, map.centre)))} fill="rgba(248,188,30,.06)" stroke="#f8bc1e" strokeWidth="2.6" strokeDasharray="9 6" strokeLinejoin="round" />
            </g>
          )}
          {outline && (
            <>
              {/* The rest of the picture is dimmed a little, and the property lit with a light wash, so it is clear which building we mean. */}
              <path d={`M0,0H${MAP_SIZE}V${MAP_SIZE}H0Z M${outline.map((o) => `${o.x.toFixed(1)},${o.y.toFixed(1)}`).join(' L')}Z`} fill="rgba(12,12,10,.28)" fillRule="evenodd" />
              <polygon points={pointsAttr(outline)} fill="rgba(255,214,90,.2)" stroke={planes && !plain ? '#f8bc1e' : '#fff'} strokeWidth={planes && !plain ? 2.6 : 2} strokeDasharray={planes && !plain ? '7 4' : undefined} strokeLinejoin="round" />
            </>
          )}
          {!plain && planes && map.planes?.length ? (
            <>
              {map.planes.map((p, i) => {
                const d = [p.outer, ...p.holes].map((r) => `M${r.map((g) => { const q = toPixel(g, map.centre); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; }).join(' L')}Z`).join(' ');
                return <path key={`p${i}`} className="est-plane" d={d} fillRule="evenodd" fill={p.panels > 0 ? PLANE_FILLS[Math.min(i, PLANE_FILLS.length - 1)] : UNUSED_FILL} stroke="#fffdf8" strokeWidth="2.2" strokeLinejoin="round" />;
              })}
              {(map.objects ?? []).map((o, i) => (
                <polygon key={`o${i}`} className="est-obj" points={pointsAttr(o.outline.map((g) => toPixel(g, map.centre)))} fill="rgba(255,107,74,.18)" stroke="#ff6b4a" strokeWidth="2" strokeDasharray="5 3" strokeLinejoin="round" />
              ))}
            </>
          ) : null}
          {lines.length > 0 && <RoofLinesSvg lines={lines} centre={map.centre} />}
          {!plain && !(planes && map.planes?.length) && planes && map.faces?.map((f, i) => (
            <polygon key={`f${i}`} className="est-plane" points={pointsAttr(f.map((g) => toPixel(g, map.centre)))} fill={planes ? PLANE_FILLS[Math.min(i, PLANE_FILLS.length - 1)] : 'none'} stroke={planes ? '#fffdf8' : 'rgba(120,230,90,.9)'} strokeWidth={planes ? 2.2 : 1.6} strokeLinejoin="round" />
          ))}
          {shown.map((p, i) => (
            <polygon key={i} className="est-pnl" style={{ animationDelay: `${i * 60}ms` }} points={pointsAttr(panelPolygon({ lat: p.lat, lng: p.lng, orientation: p.o === 'p' ? 'portrait' : 'landscape', azimuth: p.az, pitch: p.pt }, map.panelW, map.panelH, map.centre))} fill="rgba(248,188,30,.82)" stroke="#211f18" strokeWidth="1.2" />
          ))}
          {!plain && planes && map.planes?.length ? (
            <g className="est-labels">
              {map.planes.map((p, i) => {
                const pts = p.outer.map((g) => toPixel(g, map.centre));
                const cx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
                const cy = pts.reduce((a, q) => a + q.y, 0) / pts.length;
                return (
                  <g key={`l${i}`}>
                    <circle cx={cx} cy={cy} r="13" fill="#211f18" stroke="#f8bc1e" strokeWidth="2" />
                    <text x={cx} y={cy + 4.5} textAnchor="middle" fontSize="13" fontFamily="var(--mono), monospace" fill="#fff">
                      {planeLetter(i)}
                    </text>
                  </g>
                );
              })}
              {(map.objects ?? []).map((o, i) => {
                const pts = o.outline.map((g) => toPixel(g, map.centre));
                const x = Math.max(...pts.map((q) => q.x)) + 5;
                const y = pts.reduce((a, q) => a + q.y, 0) / pts.length + 4;
                return (
                  <text key={`t${i}`} x={x} y={y} fontSize="12" fontFamily="var(--mono), monospace" fill="#fff" stroke="#211f18" strokeWidth="3" paintOrder="stroke">
                    {OBJECT_NAMES[o.kind] ?? o.kind}
                  </text>
                );
              })}
            </g>
          ) : null}
        </svg>
        {lines.length > 0 && <RoofLinesKey lines={lines} />}
      </div>
      {!plain && <figcaption>
        {shown.length} panels shown as an indicative layout{outline ? ', with the outline of the building' : ''}. A survey confirms what fits. Includes solar data and imagery from Google{outline ? '; building outline from Ordnance Survey data © Crown copyright and database rights, or © OpenStreetMap contributors' : ''}.{map.plot ? (
          <>
            {' '}Plot boundary (dashed): {PLOT_ATTRIBUTION.join(' ')}{' '}
            <a href={PLOT_CONDITIONS_URL} target="_blank" rel="noopener noreferrer">
              Conditions of use
            </a>
            .
          </>
        ) : null}
      </figcaption>}
    </figure>
  );
}

/** The ink of the roof's lines, on a pale edge so they read on the plane colours and on the picture alike. */
const LINE_INK = '#211f18';
const LINE_EDGE = 'rgba(255,253,248,.88)';

/** The ridges and hips of the roof as solid lines, its valleys dashed. */
function RoofLinesSvg({ lines, centre }: { lines: RoofLine[]; centre: { lat: number; lng: number } }) {
  const px = lines.map((l) => ({ a: toPixel(l.a, centre), b: toPixel(l.b, centre), kind: l.kind }));
  return (
    <g className="est-lines">
      {/* Every pale edge first, so where lines meet their dark cores join. */}
      {px.map((l, i) => (
        <line key={`e${i}`} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke={LINE_EDGE} strokeWidth="6" strokeLinecap="round" />
      ))}
      {px.map((l, i) => (
        <line key={`l${i}`} x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke={LINE_INK} strokeWidth={l.kind === 'ridge' ? 3 : 2.4} strokeLinecap={l.kind === 'valley' ? 'butt' : 'round'} strokeDasharray={l.kind === 'valley' ? '5 3.5' : undefined} />
      ))}
    </g>
  );
}

/** What the lines are, in the corner of the picture. */
function RoofLinesKey({ lines }: { lines: RoofLine[] }) {
  const solid = roofLinesLabel(lines.filter((l) => l.kind !== 'valley'));
  const dashed = roofLinesLabel(lines.filter((l) => l.kind === 'valley'));
  return (
    <div className="est-linekey" aria-hidden="true">
      {solid && (
        <span>
          <svg viewBox="0 0 24 8">
            <line x1="2" y1="4" x2="22" y2="4" stroke={LINE_INK} strokeWidth="2.6" strokeLinecap="round" />
          </svg>
          {solid}
        </span>
      )}
      {dashed && (
        <span>
          <svg viewBox="0 0 24 8">
            <line x1="1" y1="4" x2="23" y2="4" stroke={LINE_INK} strokeWidth="2.4" strokeDasharray="5 3.5" />
          </svg>
          {dashed}
        </span>
      )}
    </div>
  );
}
