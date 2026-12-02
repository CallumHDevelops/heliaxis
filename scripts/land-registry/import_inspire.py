#!/usr/bin/env python3
"""
Load HM Land Registry INSPIRE Index Polygons into Supabase (public.land_parcels) for the solar estimator.

Download each council's zip from https://use-land-property-data.service.gov.uk/datasets/inspire/download (accepting the
licence there), then:

    pip install convertbng
    SUPABASE_URL=https://<ref>.supabase.co python3 scripts/land-registry/import_inspire.py Newport.zip Cardiff.zip ...

The polygons are in British National Grid; they are converted to WGS84 with OSTN15 (convertbng), so they line up with the
OS building outlines and Google's pictures to within centimetres. Each title's outer boundary is sent in batches to the
load_parcels() database function as an encoded polyline. Run again with a newer download to refresh: rows are updated in place.

The service role key is not read here: the request goes out without one and the environment's network secret for the host
adds it (set SUPABASE_SERVICE_KEY to send it yourself when running elsewhere).

Licence: the Open Government Licence (see the conditions PDF in each zip). Wherever the polygons are shown, both attribution
statements (PLOT_ATTRIBUTION in src/lib/estimator/roof.ts, with the year of supply in PLOT_DATA_YEAR) and a link to
https://use-land-property-data.service.gov.uk/datasets/inspire/#conditions.
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
import zipfile
import xml.etree.ElementTree as ET

from convertbng.cutil import convert_lonlat

BATCH = 4000


def encode(coords):
    """Google encoded polyline (lat, lng), precision 6, as PostGIS ST_LineFromEncodedPolyline reads it."""
    out = []
    plat = plng = 0
    for lat, lng in coords:
        ilat, ilng = round(lat * 1e6), round(lng * 1e6)
        for d in (ilat - plat, ilng - plng):
            v = ~(d << 1) if d < 0 else d << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plng = ilat, ilng
    return ''.join(out)


def parcels(path):
    """(inspire_id, [(e, n), ...]) for each title's outer ring in the zip's GML."""
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if n.lower().endswith('.gml'))
        with z.open(name) as f:
            # The ID and the outer ring can come in either order within a title's record: both are kept until it closes.
            ident, ring = None, None
            for ev, el in ET.iterparse(f, events=('end',)):
                tag = el.tag.split('}')[-1]
                if tag == 'INSPIREID':
                    ident = int(el.text)
                elif tag == 'exterior' and ring is None:
                    pos = next((x for x in el.iter() if x.tag.split('}')[-1] == 'posList'), None)
                    if pos is not None:
                        v = [float(x) for x in pos.text.split()]
                        ring = list(zip(v[0::2], v[1::2]))
                elif tag == 'PREDEFINED':
                    if ident is not None and ring:
                        yield ident, ring
                    ident, ring = None, None
                    el.clear()


def post(url, rows):
    req = urllib.request.Request(f'{url}/rest/v1/rpc/load_parcels', data=json.dumps({'batch': rows}).encode(), method='POST', headers={'Content-Type': 'application/json'})
    key = os.environ.get('SUPABASE_SERVICE_KEY')
    if key:
        req.add_header('apikey', key)
        req.add_header('Authorization', f'Bearer {key}')
    with urllib.request.urlopen(req, timeout=120) as r:
        return int(r.read() or 0)


def send(url, rows, skipped):
    """Post a batch; if the database refuses it (one outline it cannot make a polygon of), halve it until the bad one is found and left out."""
    try:
        return post(url, rows)
    except urllib.error.HTTPError as e:
        if e.code < 500:
            raise
        if len(rows) == 1:
            skipped.append(rows[0]['id'])
            return 0
        mid = len(rows) // 2
        return send(url, rows[:mid], skipped) + send(url, rows[mid:], skipped)


def main():
    url = os.environ.get('SUPABASE_URL', '').rstrip('/')
    files = sys.argv[1:]
    if not url or not files:
        sys.exit(__doc__)
    for path in files:
        council = re.sub(r'[_-]+', ' ', os.path.splitext(os.path.basename(path))[0]).strip()
        rows, sent, stored, skipped = [], 0, 0, []

        def flush():
            nonlocal rows, sent, stored
            if not rows:
                return
            flat_e = [p[0] for r in rows for p in r[1]]
            flat_n = [p[1] for r in rows for p in r[1]]
            lng, lat = convert_lonlat(flat_e, flat_n)
            batch, k = [], 0
            for ident, ring in rows:
                pts = [(lat[k + i], lng[k + i]) for i in range(len(ring))]
                k += len(ring)
                batch.append({'id': ident, 'c': council, 'p': encode(pts)})
            stored += send(url, batch, skipped)
            sent += len(batch)
            print(f'  {council}: {sent} sent, {stored} stored', flush=True)
            rows = []

        print(f'{council} ({path})')
        for ident, ring in parcels(path):
            rows.append((ident, ring))
            if len(rows) >= BATCH:
                flush()
        flush()
        if skipped:
            print(f'  {council}: left out {len(skipped)} outline(s) the database could not read: {skipped[:10]}')
    print('Done.')


if __name__ == '__main__':
    main()
