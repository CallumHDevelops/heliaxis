'use client';

import { useState } from 'react';
import type { MapData, RoofFound } from '@/lib/estimator/roof';
import { panelPolygon, pointsAttr, toPixel, MAP_SIZE } from '@/lib/estimator/overlay';

export type RoofMap = MapData & { imageUrl: string; outline: { lat: number; lng: number }[] | null };
export type RoofHit = { address: string; roof: RoofFound; kwhPerKwp: number; monthly: number[] | null; imageryDate: string | null; map: RoofMap | null };

/** The roof from above, with the building outline and the panels of the suggested system drawn on it. */
/** The gold of each roof plane in the "Roof planes" view: the sunniest plane brightest. */
const PLANE_FILLS = ['rgba(248,188,30,.45)', 'rgba(227,154,12,.42)', 'rgba(199,127,4,.38)', 'rgba(166,159,142,.4)'];

export function SolarMap({ map, panels, address, plain = false, planes = false }: { map: RoofMap; panels: number; address: string; plain?: boolean; /** Colour each roof plane we found and number it. */ planes?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const outline = map.outline ? map.outline.map((g) => toPixel(g, map.centre)) : null;
  const shown = map.panels.slice(0, panels);
  return (
    <figure className="est-map">
      <div className="est-mapbox">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={map.imageUrl} alt={`Satellite picture of ${address}`} onError={() => setFailed(true)} />
        <svg viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          {outline && (
            <>
              {/* The rest of the picture is dimmed a little, and the property lit with a light wash, so it is clear which building we mean. */}
              <path d={`M0,0H${MAP_SIZE}V${MAP_SIZE}H0Z M${outline.map((o) => `${o.x.toFixed(1)},${o.y.toFixed(1)}`).join(' L')}Z`} fill="rgba(12,12,10,.28)" fillRule="evenodd" />
              <polygon points={pointsAttr(outline)} fill="rgba(255,214,90,.2)" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            </>
          )}
          {!plain && (planes || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug'))) && map.faces?.map((f, i) => (
            <polygon key={`f${i}`} className="est-plane" points={pointsAttr(f.map((g) => toPixel(g, map.centre)))} fill={planes ? PLANE_FILLS[Math.min(i, PLANE_FILLS.length - 1)] : 'none'} stroke={planes ? '#fffdf8' : 'rgba(120,230,90,.9)'} strokeWidth={planes ? 2.2 : 1.6} strokeLinejoin="round" />
          ))}
          {shown.map((p, i) => (
            <polygon key={i} className="est-pnl" style={{ animationDelay: `${i * 60}ms` }} points={pointsAttr(panelPolygon({ lat: p.lat, lng: p.lng, orientation: p.o === 'p' ? 'portrait' : 'landscape', azimuth: p.az, pitch: p.pt }, map.panelW, map.panelH, map.centre))} fill="rgba(248,188,30,.82)" stroke="#211f18" strokeWidth="1.2" />
          ))}
        </svg>
      </div>
      {!plain && <figcaption>
        {shown.length} panels shown as an indicative layout{outline ? ', with the outline of the building' : ''}. A survey confirms what fits. Includes solar data and imagery from Google{outline ? '; building outline from Ordnance Survey data © Crown copyright and database rights, or © OpenStreetMap contributors' : ''}.
      </figcaption>}
    </figure>
  );
}
