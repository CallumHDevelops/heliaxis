'use client';

import { useEffect, useRef, useState } from 'react';
import { metresPerPixel, MAP_SIZE } from '@/lib/estimator/overlay';
import type { MapPlane } from '@/lib/estimator/roof';
import { doorWall, openings, pointIn, ringArea, ringDist, triangulate, wallClear, type HouseMesh, type RoofIn, type V2 } from '@/lib/estimator/house-mesh';
import { dormerMesh, type DormerMesh } from '@/lib/estimator/dormer';
import { buildNextDoor, drawnSeams, mapHouse, nextDoor } from '@/lib/estimator/map-house';
import { awayFrom, edgeFade, firstView, fitPlane, FLAT_ROOF, gableWindows, hexColour, movedStackDrawn, nextDoorInWay, panelGlass, panelSeat, panelsFace, roofColour, roofCovers, roofWindow, seatStack, sheetColour, squashed, stackDrawn, standing, stepFaces, stubOf, SUN_WAY, theirRoofColour, tiltedTo, viewDistance, type Away, type PanelSeat, type RGB, type Stub, type Turned } from './house-finish';
import { OBJECT_NAMES, planeLetter, type RoofMap } from './RoofMap';

const PLANE_TINTS = [0xf8bc1e, 0xe39a0c, 0xc77f04, 0xf0c86e];
const UNUSED_TINT = 0xa69f8e;
/** The ridges, hips and valleys in the planes view: the same dark as the lines on the roof from above. */
const LINE_INK = 0x211f18;
/** The tile texture covers 2.4 m of roof each way: eight courses of 300 mm tiles. */
const TILE_M = 2.4;
/** How deep the board along the roof's edge is (m): the fascia at the eaves, the barge board up a gable. */
const FASCIA_M = 0.18;
/** How far under the roof a wall's top stops (m): hidden behind the fascia and the soffit, or the band along the wall's top. */
const WALL_TUCK_M = 0.03;
/** How far out the camera stands, and how far above the ridge, in spans of the house; and the angle it sees, top to bottom (degrees). */
const VIEW_OUT = 2.7;
const VIEW_UP = 1.3;
const VIEW_ANGLE = 34;
/** How low the camera can be brought: to this angle from straight above the point it looks at (radians), a little short of level with it. */
const VIEW_LOWEST = Math.PI * 0.47;
/** The points our house is watched by, to see what next door hides of it: one every so many metres (m) of wall and of roof. */
const MARK_M = 2;

/** Roof tiles drawn on a canvas: courses with a shadow under each, staggered joints and a little variation from tile to tile. */
function tileCanvas(base: RGB, seed: number, slate = false): HTMLCanvasElement {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  let r = seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  // Slates are thinner and wider, in more courses; tiles are chunkier.
  const rows = slate ? 11 : 8;
  const cols = slate ? 6 : 8;
  const ch = S / rows;
  const cw = S / cols;
  for (let row = 0; row < rows; row++) {
    const off = row % 2 ? cw / 2 : 0;
    for (let c = -1; c <= cols; c++) {
      const x = c * cw + off;
      const y = row * ch;
      const k = 0.9 + rnd() * 0.2;
      const col = (f: number) => `rgb(${base.map((v) => Math.max(0, Math.min(255, Math.round(v * k * f)))).join(',')})`;
      const grad = g.createLinearGradient(0, y, 0, y + ch);
      grad.addColorStop(0, col(1.12));
      grad.addColorStop(0.75, col(0.98));
      grad.addColorStop(1, col(0.78));
      g.fillStyle = grad;
      g.fillRect(x, y, cw, ch);
      // The joint between two tiles.
      g.fillStyle = col(0.62);
      g.fillRect(x, y, 2, ch);
    }
    // The shadow where the course above overlaps this one.
    g.fillStyle = slate ? 'rgba(0,0,0,.25)' : 'rgba(0,0,0,.35)';
    g.fillRect(0, row * ch + ch - 4, S, 4);
  }
  // A fine grain, so it does not look printed.
  const img = g.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return cv;
}

/** A flat roof: felt or membrane, plain with a little grain. */
function feltCanvas(base: RGB): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = `rgb(${base.join(',')})`;
  g.fillRect(0, 0, 128, 128);
  const img = g.getImageData(0, 0, 128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return cv;
}

/** The ground picture's soft edge, as a picture of how much of it shows: white where all of it does, black where none. */
function fadeCanvas(): HTMLCanvasElement {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const a = Math.round(255 * edgeFade(((i + 0.5) / S) * 2 - 1, ((j + 0.5) / S) * 2 - 1));
      const k = (j * S + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = a;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}

/** The look of one house: ours is white render with dark trim; the houses joined on are a soft, single grey. */
type Look = { wall: number; plinth: number; trim: number; frame: number; glass: number; door: number; sill: number };
const OURS: Look = { wall: 0xffffff, plinth: 0x56585a, trim: 0x2f3133, frame: 0xffffff, glass: 0x33414c, door: 0x2f3a33, sill: 0xd9d4ca };
const NEXT_DOOR: Look = { wall: 0xcac7c1, plinth: 0xa9a49a, trim: 0xa29d94, frame: 0xe6e2da, glass: 0x7d848a, door: 0xa8a399, sill: 0xcdc8be };
/** How high the footprint left of a house next door stands when the house itself is out of the picture (metres). */
const SLAB_M = 0.25;
/** How often what stands in the way of the camera is looked for (milliseconds). */
const LOOK_EVERY_MS = 120;

/**
 * The house in 3D from what we measured: a clean roof over the whole outline (each plane at its real pitch, meeting its
 * neighbours along exact ridges and hips), tiled, with white walls, windows and doors; the houses joined on beside it in a quiet
 * grey; chimneys at their real height; and the suggested panels laid on the roof. Drag to turn it; it turns slowly by itself
 * until touched. "Planes" tints each plane and labels them. Three.js is loaded only when this shows.
 */
export function House3D({ map, panels, planesView = false, className = '' }: { map: RoofMap; panels: number; planesView?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ setPlanes: (on: boolean) => void; setPanels: (n: number) => void } | null>(null);
  const [failed, setFailed] = useState(false);
  const planes = (map.planes ?? []).filter((p): p is MapPlane & { plane: NonNullable<MapPlane['plane']> } => !!p.plane);

  useEffect(() => {
    const el = box.current;
    if (!el || !planes.length) return;
    let stop = false;
    let cleanup: (() => void) | null = null;
    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      if (stop) return;
      // Our house: the planes over our outline (or, without one, the hull of the planes), with the low roofs the faces missed (a small
      // flat-roofed extension, a lean-to) after them, in the 3D only, so the planes keep their letters and tints. The same house the
      // roof from above takes its ridges, hips and valleys from.
      const { loc, P, roofs, ring: ourRing, house } = mapHouse(map);
      // Three's axes: x east, y up, z south.
      const V = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y);
      /** A direction in the mesh's axes (x east, y north, z up), in Three's. */
      const D = (d: { x: number; y: number; z: number }) => new THREE.Vector3(d.x, d.z, -d.y);
      /** A flat box lying on the roof the way `seat` says: `w` across the slope, `l` up it and `t` thick, its underside `lift` off the roof. */
      const onRoof = (seat: PanelSeat, at: V2, w: number, l: number, t: number, lift: number, m: import('three').Material) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, l, t), m);
        const normal = D(seat.normal);
        mesh.setRotationFromMatrix(new THREE.Matrix4().makeBasis(D(seat.across), D(seat.up), normal));
        mesh.position.copy(V(at.x, at.y, seat.z)).addScaledVector(normal, lift + t / 2);
        return mesh;
      };

      // The houses joined on.
      const others = nextDoor(map, ourRing, loc);
      const theirHouses = others.map((nb) => buildNextDoor(nb, house.angle));
      const rings = [ourRing, ...others.map((o) => o.ring)];

      let renderer: import('three').WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        setFailed(true);
        return;
      }
      const W = () => el.clientWidth || 600;
      const H = () => el.clientHeight || 450;
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(W(), H());
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0xc4beb2, 1.7));
      const sun = new THREE.DirectionalLight(0xfff6e6, 2.0);
      sun.position.copy(D(SUN_WAY)).multiplyScalar(30);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.03;
      Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
      scene.add(sun);

      // The aerial picture on the ground; its colours also set the colour of each roof's tiles.
      const size = MAP_SIZE * metresPerPixel(map.centre.lat);
      const tex = await new Promise<import('three').Texture | null>((res) => new THREE.TextureLoader().load(map.imageUrl, (t) => res(t), undefined, () => res(null)));
      if (stop) return;
      if (tex) tex.colorSpace = THREE.SRGBColorSpace;
      let pixels: ImageData | null = null;
      try {
        const im = tex?.image as HTMLImageElement | undefined;
        if (im?.width) {
          const cv = document.createElement('canvas');
          cv.width = im.width;
          cv.height = im.height;
          const g = cv.getContext('2d')!;
          g.drawImage(im, 0, 0);
          pixels = g.getImageData(0, 0, im.width, im.height);
        }
      } catch {
        pixels = null;
      }
      /** The picture's colours at points over some roof outlines, 40 cm apart (none with no picture). */
      const seenOver = (outs: V2[][]): RGB[] => {
        const seen: RGB[] = [];
        if (!pixels) return seen;
        const px = pixels;
        for (const r of outs) {
          const xs = r.map((q) => q.x);
          const ys = r.map((q) => q.y);
          for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.4) {
            for (let y = Math.min(...ys); y <= Math.max(...ys); y += 0.4) {
              if (!pointIn({ x, y }, r)) continue;
              const i = Math.floor((x / size + 0.5) * px.width);
              const j = Math.floor((0.5 - y / size) * px.height);
              if (i < 0 || j < 0 || i >= px.width || j >= px.height) continue;
              const k = (j * px.width + i) * 4;
              seen.push([px.data[k], px.data[k + 1], px.data[k + 2]]);
            }
          }
        }
        return seen;
      };
      // The picture fades out towards its edges, into the page behind it: it does not end in a hard square.
      const fade = new THREE.CanvasTexture(fadeCanvas());
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tex ?? undefined, alphaMap: fade, transparent: true, color: tex ? 0xf2f0ea : 0x7d9466, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);

      const tileTex = (c: RGB, seed: number, slate = false) => {
        const t = new THREE.CanvasTexture(tileCanvas(c, seed, slate));
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = renderer.capabilities.getMaxAnisotropy();
        return t;
      };
      const feltTex = (c: RGB) => {
        const t = new THREE.CanvasTexture(feltCanvas(c));
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      // Our roof's colour and covering: the colour the AI check of the picture named when it ran, as it is; otherwise the colour
      // the picture shows over the main roof. A flat roof, and a lower roof the picture shows pale, are drawn plain in the colour
      // the picture shows over each (see roofCovers).
      const slopeOf = (p: RoofIn) => Math.hypot(p.plane.a, p.plane.b);
      const covers = roofCovers(
        roofs.map((p) => {
          const zs = p.outer.length ? p.outer.map((q) => p.plane.a * q.x + p.plane.b * q.y + p.plane.c) : [p.plane.c];
          return { slope: slopeOf(p), foot: Math.min(...zs), top: Math.max(...zs), area: Math.abs(ringArea(p.outer)), seen: seenOver([p.outer]) };
        }),
      );
      const ourSeen = { ai: hexColour(map.review?.colour), picture: covers.tone };
      const ourColour = roofColour(ourSeen);
      // Next door's roofs from the picture over each; one the picture shows as ours is takes the AI check's colour with ours.
      const theirColours = others.map((o) => theirRoofColour(seenOver(o.planes.map((p) => p.outer)), ourSeen));
      const ourTiles = tileTex(ourColour, 7, map.review?.material === 'slate');
      const theirTiles = theirColours.map((c) => tileTex(c, 11));
      const ourFelt = feltTex(sheetColour(null));
      const ourSheets = covers.own.map((c) => (c ? feltTex(c) : null));
      const theirFelt = feltTex([128, 126, 122]);
      const disposables: { dispose: () => void }[] = [ourTiles, ...theirTiles, ourFelt, ...ourSheets.filter((t) => !!t), theirFelt, fade];

      /** The roof of one house: a mesh per plane in its covering (`cover`), the tiles running along its eaves. */
      const roofMeshes = (h: HouseMesh, pls: RoofIn[], cover: (i: number) => import('three').Texture) =>
        pls.map((p, i) => {
          const tri = h.roof[i];
          const g = slopeOf(p);
          const down = g > 1e-6 ? { x: -p.plane.a / g, y: -p.plane.b / g } : { x: 0, y: -1 };
          const along = { x: -down.y, y: down.x };
          const slope = Math.sqrt(1 + g * g);
          const pos: number[] = [];
          const uvs: number[] = [];
          for (let k = 0; k < tri.length; k += 3) {
            const v = V(tri[k], tri[k + 1], tri[k + 2]);
            pos.push(v.x, v.y, v.z);
            const q = { x: tri[k], y: tri[k + 1] };
            uvs.push((q.x * along.x + q.y * along.y) / TILE_M, (-(q.x * down.x + q.y * down.y) * slope) / TILE_M);
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          geo.computeVertexNormals();
          const m = new THREE.MeshStandardMaterial({ map: cover(i), roughness: 0.9, side: THREE.DoubleSide });
          const mesh = new THREE.Mesh(geo, m);
          mesh.castShadow = mesh.receiveShadow = true;
          scene.add(mesh);
          return m;
        });
      // What each house next door is made of, as it is added: one standing between the camera and our house is taken out.
      const theirParts: import('three').Object3D[][] = others.map(() => []);
      const theirs = (n: number, make: () => unknown) => {
        const from = scene.children.length;
        make();
        theirParts[n].push(...scene.children.slice(from));
      };
      const ourRoofMats = roofMeshes(house, roofs, (i) => ourSheets[i] ?? ourTiles);
      theirHouses.forEach((h, n) => theirs(n, () => roofMeshes(h, others[n].planes, (i) => (slopeOf(others[n].planes[i]) < FLAT_ROOF ? theirFelt : theirTiles[n]))));

      /** The lines of a roof: half-round tiles along its ridges and hips, a lead-grey line down each valley. */
      const rod = new THREE.CylinderGeometry(1, 1, 1, 12);
      const knob = new THREE.SphereGeometry(1, 12, 8);
      const Y = new THREE.Vector3(0, 1, 0);
      const toHex = (c: RGB, f: number) => (Math.round(c[0] * f) << 16) | (Math.round(c[1] * f) << 8) | Math.round(c[2] * f);
      /** One run of ridge tiles (on the roof) or a valley's lead (in it), from a to b, as thick as r. */
      const rodFrom = (a: import('three').Vector3, b: import('three').Vector3, mat: import('three').Material, valley: boolean, r = valley ? 0.055 : 0.1) => {
        const mesh = new THREE.Mesh(rod, mat);
        mesh.scale.set(r, a.distanceTo(b), r);
        mesh.quaternion.setFromUnitVectors(Y, b.clone().sub(a).normalize());
        mesh.position.copy(a).add(b).multiplyScalar(0.5).add(new THREE.Vector3(0, valley ? 0 : 0.03, 0));
        mesh.castShadow = !valley;
        mesh.receiveShadow = true;
        scene.add(mesh);
      };
      const roofLines = (h: HouseMesh, capColour: number) => {
        const cap = new THREE.MeshStandardMaterial({ color: capColour, roughness: 0.85 });
        const lead = new THREE.MeshStandardMaterial({ color: 0x4f565c, roughness: 0.6, metalness: 0.2 });
        const seams = drawnSeams(h);
        // Where two or more ridges and hips meet, a round end so the tiles join cleanly.
        const ends: { p: import('three').Vector3; n: number }[] = [];
        for (const s of seams) {
          const a = V(s.a.x, s.a.y, s.a.z);
          const b = V(s.b.x, s.b.y, s.b.z);
          const valley = s.kind === 'valley';
          rodFrom(a, b, valley ? lead : cap, valley);
          if (valley) continue;
          for (const p of [a, b]) {
            const e = ends.find((q) => q.p.distanceTo(p) < 0.05);
            if (e) e.n++;
            else ends.push({ p, n: 1 });
          }
        }
        for (const e of ends) {
          if (e.n < 2) continue;
          const ball = new THREE.Mesh(knob, cap);
          ball.scale.setScalar(0.1);
          ball.position.copy(e.p).add(new THREE.Vector3(0, 0.03, 0));
          ball.castShadow = true;
          scene.add(ball);
        }
        disposables.push(cap, lead);
        return { cap, lead };
      };
      // Ours a shade darker than the tiles, as ridge tiles usually are; in the planes view, dark, to mark where the planes meet.
      const ourCapColour = toHex(ourColour, 0.72);
      const ourLines = roofLines(house, ourCapColour);
      theirHouses.forEach((h, n) => theirs(n, () => roofLines(h, toHex(theirColours[n], 0.8))));
      disposables.push(rod, knob);

      /** Walls, the band along their tops, a plinth, and windows and doors on the walls that face out. */
      const box3 = new THREE.BoxGeometry(1, 1, 1);
      const build = (h: HouseMesh, ring: V2[], look: Look, pls: RoofIn[], dormers: V2[][] = []) => {
        const mat = (c: number, rough = 0.9, metal = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });
        const wallMat = new THREE.MeshStandardMaterial({ color: look.wall, roughness: 0.95, side: THREE.DoubleSide });
        const trimMat = new THREE.MeshStandardMaterial({ color: look.trim, roughness: 0.7, side: THREE.DoubleSide });
        const plinthMat = mat(look.plinth);
        const frameMat = mat(look.frame, 0.5);
        const glassMat = mat(look.glass, 0.15, 0.3);
        const doorMat = mat(look.door, 0.6);
        const sillMat = mat(look.sill);
        const wallPos: number[] = [];
        const trimPos: number[] = [];
        const plinthPos: number[] = [];
        const quad = (out: number[], a: import('three').Vector3, b: import('three').Vector3, c: import('three').Vector3, d: import('three').Vector3) => {
          for (const q of [a, b, c, a, c, d]) out.push(q.x, q.y, q.z);
        };
        // A wall is a party wall when the next building is right behind it: no windows or trim there.
        const party = (w: HouseMesh['walls'][number]) => {
          const m = { x: (w.a.x + w.b.x) / 2 + w.out.x * 0.6, y: (w.a.y + w.b.y) / 2 + w.out.y * 0.6 };
          return rings.some((r) => r !== ring && pointIn(m, r));
        };
        const outside = h.walls.filter((w) => !party(w));
        const lenOf = (w: HouseMesh['walls'][number]) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        // Front and back: the walls under the eaves of the main roof (its biggest sloping plane), facing the way it slopes or the
        // opposite way. They get windows all along. The sides (gable ends, the end of a terrace) get a few, where there is room.
        const slopes = pls.filter((p) => Math.hypot(p.plane.a, p.plane.b) > Math.tan((8 * Math.PI) / 180));
        const area = (r: V2[]) => Math.abs(r.reduce((s2, q, i) => s2 + q.x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * q.y, 0) / 2);
        const main = slopes.reduce<RoofIn | null>((a, p) => (!a || area(p.outer) > area(a.outer) ? p : a), null);
        const axis = main ? { x: -main.plane.a, y: -main.plane.b } : (() => { const w = [...h.walls].sort((p, q) => lenOf(q) - lenOf(p))[0]; return w ? w.out : { x: 0, y: -1 }; })();
        const al = Math.hypot(axis.x, axis.y) || 1;
        const facing = (w: HouseMesh['walls'][number]) => (w.out.x * axis.x + w.out.y * axis.y) / al;
        const faces = outside.filter((w) => Math.abs(facing(w)) > 0.7);
        // A door each way, the front door and the back door: on the longest wall that way with room for one.
        const front = doorWall(faces.filter((w) => facing(w) > 0), lenOf, wallClear);
        const back = doorWall(faces.filter((w) => facing(w) < 0), lenOf, wallClear);
        const frontOpenings = new Map(faces.map((w) => [w, openings(lenOf(w), (t0, t1) => wallClear(w, t0, t1), w === front || w === back)] as const));
        // As many rows of windows as the fronts have: a side wall gets no more (no window in the roof space of a gable).
        const rows = Math.max(1, new Set([...frontOpenings.values()].flat().filter((op) => op.kind === 'window').map((op) => op.h)).size);
        // Where the roof stands out past the walls (its eaves and verges), the fascia and barge boards hang from the roof's edge and
        // the soffit runs back from their foot to the wall. Where it stops at the wall they are a band along the top of the wall.
        const roofEdge = (h.edge ?? []).map((e) => e.a);
        const oversails = (q: V2) => roofEdge.length >= 3 && ringDist(q, roofEdge) > 0.03;
        for (const e of h.edge ?? []) {
          const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
          if (len < 1e-6) continue;
          const at = (t: number) => ({ x: e.a.x + ((e.b.x - e.a.x) * t) / len, y: e.a.y + ((e.b.y - e.a.y) * t) / len });
          // How far the roof stands out along here: nothing along a party wall or the front of a dormer built out over the wall.
          const d = ringDist(at(len / 2), ring);
          if (d < 0.03) continue;
          const back = { x: -e.out.x * d, y: -e.out.y * d };
          for (let k = 0; k < e.tops.length - 1; k++) {
            const p = e.tops[k];
            const q = e.tops[k + 1];
            if (q.t - p.t < 1e-4) continue;
            const A = at(p.t);
            const B = at(q.t);
            quad(trimPos, V(A.x, A.y, p.h - FASCIA_M), V(B.x, B.y, q.h - FASCIA_M), V(B.x, B.y, q.h + 0.012), V(A.x, A.y, p.h + 0.012));
            quad(trimPos, V(A.x, A.y, p.h - FASCIA_M), V(A.x + back.x, A.y + back.y, p.h - FASCIA_M), V(B.x + back.x, B.y + back.y, q.h - FASCIA_M), V(B.x, B.y, q.h - FASCIA_M));
          }
        }
        for (const w of h.walls) {
          const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
          const dir = { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len };
          const at = (t: number) => ({ x: w.a.x + dir.x * t, y: w.a.y + dir.y * t });
          const isParty = !outside.includes(w);
          for (let k = 0; k < w.tops.length - 1; k++) {
            const p = w.tops[k];
            const q = w.tops[k + 1];
            const A = at(p.t);
            const B = at(q.t);
            // The wall stops just under the roof: a top edge lying in the roof's own surface shows through the tiles as a pale
            // broken line a little in from the roof's edge.
            quad(wallPos, V(A.x, A.y, 0), V(B.x, B.y, 0), V(B.x, B.y, Math.max(0, q.h - WALL_TUCK_M)), V(A.x, A.y, Math.max(0, p.h - WALL_TUCK_M)));
            if (isParty || q.t - p.t < 1e-4) continue;
            // The band along the top of a wall the roof stops at; none along the wall under a dormer built out over it (its front
            // and cheeks stand straight up from the wall, so the eaves stop either side of it).
            const m = at((p.t + q.t) / 2);
            if (oversails(m)) continue;
            if (dormers.some((r) => pointIn({ x: m.x - w.out.x * 0.05, y: m.y - w.out.y * 0.05 }, r))) continue;
            const o = { x: w.out.x * 0.015, y: w.out.y * 0.015 };
            quad(trimPos, V(A.x + o.x, A.y + o.y, p.h - 0.2), V(B.x + o.x, B.y + o.y, q.h - 0.2), V(B.x + o.x, B.y + o.y, q.h + 0.02), V(A.x + o.x, A.y + o.y, p.h + 0.02));
          }
          if (isParty) continue;
          const o = { x: w.out.x * 0.01, y: w.out.y * 0.01 };
          quad(plinthPos, V(w.a.x + o.x, w.a.y + o.y, 0), V(w.b.x + o.x, w.b.y + o.y, 0), V(w.b.x + o.x, w.b.y + o.y, 0.28), V(w.a.x + o.x, w.a.y + o.y, 0.28));
          const turn = Math.atan2(w.out.x, -w.out.y);
          const put = (m: import('three').Material, t: number, hgt: number, sx: number, sy: number, sz: number, outBy: number) => {
            const c = at(t);
            const mesh = new THREE.Mesh(box3, m);
            mesh.scale.set(sx, sy, sz);
            mesh.position.copy(V(c.x + w.out.x * outBy, c.y + w.out.y * outBy, hgt));
            mesh.rotation.y = turn;
            mesh.castShadow = true;
            scene.add(mesh);
          };
          // A side wall's few windows: under its own roof line (the rake of a gable, a lean-to's roof), and not where the next
          // building stands against it.
          const ops =
            frontOpenings.get(w) ??
            gableWindows(len, (t0, t1) => wallClear(w, t0, t1), { rows }).filter((op) => {
              const c = at(op.t);
              return !rings.some((r) => r !== ring && pointIn({ x: c.x + w.out.x * 0.6, y: c.y + w.out.y * 0.6 }, r));
            });
          // Set into the wall: the frame stands 2 cm proud, the glass and door sit just behind its face.
          for (const op of ops) {
            put(frameMat, op.t, op.h, op.w + 0.12, op.tall + (op.kind === 'door' ? 0.06 : 0.12), 0.06, -0.01);
            if (op.kind === 'door') {
              put(doorMat, op.t, op.h - 0.03, op.w - 0.08, op.tall - 0.08, 0.06, -0.005);
              put(glassMat, op.t, op.h + op.tall / 2 - 0.32, op.w - 0.36, 0.3, 0.06, 0.0);
            } else {
              put(glassMat, op.t, op.h, op.w - 0.06, op.tall - 0.06, 0.06, -0.008);
              if (op.w > 0.7) put(frameMat, op.t, op.h, 0.05, op.tall - 0.06, 0.06, -0.005);
              put(frameMat, op.t, op.h + 0.18, op.w - 0.06, 0.04, 0.06, -0.005);
              put(sillMat, op.t, op.h - op.tall / 2 - 0.07, op.w + 0.22, 0.06, 0.1, 0.03);
            }
          }
        }
        // The step walls inside the outline, where one roof stands above another: wall, with the roof's edge in a band along its
        // top as the outside walls have. A step that is low all along is all roof edge: as wall it is a white sliver on the tiles.
        const stepQuads = stepFaces(h.steps);
        for (const [s, out] of [[stepQuads.wall, wallPos], [stepQuads.edge, trimPos]] as const) {
          for (let k = 0; k < s.length; k += 12) quad(out, V(s[k], s[k + 1], s[k + 2]), V(s[k + 3], s[k + 4], s[k + 5]), V(s[k + 6], s[k + 7], s[k + 8]), V(s[k + 9], s[k + 10], s[k + 11]));
        }
        for (const [arr, m] of [[wallPos, wallMat], [trimPos, trimMat], [plinthPos, plinthMat]] as const) {
          if (!arr.length) continue;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, m);
          mesh.castShadow = mesh.receiveShadow = true;
          scene.add(mesh);
        }
      };
      build(house, ourRing, OURS, P, (map.objects ?? []).filter((o) => o.kind === 'dormer').map((o) => o.outline.map(loc)));
      theirHouses.forEach((h, n) => theirs(n, () => build(h, others[n].ring, NEXT_DOOR, others[n].planes)));

      // The boundary of the property: a gold line round the outline on the ground, and over the roof where it meets a neighbour's.
      if (map.outline?.length) {
        const gold = new THREE.MeshBasicMaterial({ color: 0xf8bc1e });
        const tube = (pts: import('three').Vector3[]) => {
          const path = new THREE.CurvePath<import('three').Vector3>();
          for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
          scene.add(new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, pts.length * 2), 0.05, 6, false), gold));
        };
        tube([...ourRing, ourRing[0]].map((q) => V(q.x, q.y, 0.04)));
        // Over the roof: along each party wall, at the roof's own height there.
        if (others.length) {
          for (const w of house.walls) {
            const m = { x: (w.a.x + w.b.x) / 2 + w.out.x * 0.6, y: (w.a.y + w.b.y) / 2 + w.out.y * 0.6 };
            if (!others.some((o) => pointIn(m, o.ring))) continue;
            const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
            tube(w.tops.map((p) => V(w.a.x + ((w.b.x - w.a.x) * p.t) / len, w.a.y + ((w.b.y - w.a.y) * p.t) / len, p.h + 0.07)));
          }
        }
      }
      // The registered plot (Land Registry): a dashed gold line round the land, on the ground.
      if (map.plot && map.plot.length > 3) {
        const gold = new THREE.MeshBasicMaterial({ color: 0xf8bc1e });
        const pts = map.plot.map(loc);
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          for (let t = 0; t < len; t += 1.3) {
            const e = Math.min(len, t + 0.8);
            const p0 = V(a.x + ((b.x - a.x) * t) / len, a.y + ((b.y - a.y) * t) / len, 0.05);
            const p1 = V(a.x + ((b.x - a.x) * e) / len, a.y + ((b.y - a.y) * e) / len, 0.05);
            scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(p0, p1), 1, 0.06, 6, false), gold));
          }
        }
      }

      // A window: a white frame and the glass in it, in a wall facing `out`, its middle at (p, z).
      const frameWin = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
      const glassWin = new THREE.MeshStandardMaterial({ color: 0x33414c, roughness: 0.15, metalness: 0.3 });
      disposables.push(frameWin, glassWin);
      const addWindow = (p: V2, z: number, out: V2, w: number, hgt: number) => {
        const turn = Math.atan2(out.x, -out.y);
        for (const [m, sx, sy, sz] of [[frameWin, w + 0.1, hgt + 0.1, 0.05], [glassWin, w - 0.06, hgt - 0.06, 0.06]] as const) {
          const win = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m);
          win.position.copy(V(p.x + out.x * 0.01, p.y + out.y * 0.01, z));
          win.rotation.y = turn;
          scene.add(win);
        }
      };
      // Dormers come out of the slope: walls the light colour of a dormer's cheeks and front, its roof in our tiles (felt on a flat
      // one), its ridge and valleys drawn as the main roof's are, and a window in its front.
      // Drawn over the house's wall where it stands in line with it (a dormer built out over the wall), so the two do not flicker.
      const dormerWall = new THREE.MeshStandardMaterial({ color: 0xf6f3ec, roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      const dormerRoofs: import('three').MeshStandardMaterial[] = [];
      disposables.push(dormerWall);
      const addDormer = (dm: DormerMesh, flat: boolean) => {
        const inScene = (xs: number[]) => {
          const out: number[] = [];
          for (let k = 0; k < xs.length; k += 3) { const v = V(xs[k], xs[k + 1], xs[k + 2]); out.push(v.x, v.y, v.z); }
          return out;
        };
        const wallGeo = new THREE.BufferGeometry();
        wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(inScene(dm.walls), 3));
        wallGeo.computeVertexNormals();
        const roofGeo = new THREE.BufferGeometry();
        roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(inScene(dm.roof), 3));
        roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dm.roofUv.map((x) => x / TILE_M), 2));
        roofGeo.computeVertexNormals();
        const roofMat = new THREE.MeshStandardMaterial({ map: flat ? ourFelt : ourTiles, roughness: 0.9, side: THREE.DoubleSide });
        dormerRoofs.push(roofMat);
        disposables.push(roofMat);
        for (const mesh of [new THREE.Mesh(wallGeo, dormerWall), new THREE.Mesh(roofGeo, roofMat)]) {
          mesh.castShadow = mesh.receiveShadow = true;
          scene.add(mesh);
        }
        if (dm.ridge) rodFrom(V(dm.ridge.a.x, dm.ridge.a.y, dm.ridge.a.z), V(dm.ridge.b.x, dm.ridge.b.y, dm.ridge.b.z), ourLines.cap, false, 0.07);
        for (const s of dm.valleys) rodFrom(V(s.a.x, s.a.y, s.a.z), V(s.b.x, s.b.y, s.b.z), ourLines.lead, true, 0.045);
        if (dm.window) addWindow(dm.window.at, dm.window.at.z, dm.window.out, dm.window.w, dm.window.h);
        return dm.top;
      };

      // Objects on the roof: chimneys and vents at their real height; skylights and old panels flat on the roof.
      // Each label: where it is drawn, and the point that must be in sight for it to show (the thing it names, just above its top).
      const tags: { el: HTMLSpanElement; at: import('three').Vector3; seen: import('three').Vector3; hidden?: boolean }[] = [];
      // A dormer that has to be moved onto the roof keeps about 20 cm clear of the walls of the others (where they were found).
      const dormerRings = new Map((map.objects ?? []).filter((o) => o.kind === 'dormer').map((o) => [o, o.outline.map(loc)] as const));
      const grown = new Map([...dormerRings].map(([o, r]) => {
        const m = r.reduce((s, q) => ({ x: s.x + q.x / r.length, y: s.y + q.y / r.length }), { x: 0, y: 0 });
        return [o, r.map((q) => { const l = Math.hypot(q.x - m.x, q.y - m.y) || 1; return { x: q.x + ((q.x - m.x) / l) * 0.28, y: q.y + ((q.y - m.y) / l) * 0.28 }; })] as const;
      }));
      const otherDormers = (o: NonNullable<RoofMap['objects']>[number]) => [...grown].filter(([k]) => k !== o).map(([, r]) => r);
      // A panel's glass: painted in a colour of its own making, the same from every side (see panelGlass), not lit as the roof is.
      // One material to each way panels face.
      const glass = new Map<number, import('three').MeshBasicMaterial>();
      const glassFor = (normal: { x: number; y: number; z: number }) => {
        const colour = toHex(panelGlass(normal), 1);
        let m = glass.get(colour);
        if (!m) {
          m = new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide });
          glass.set(colour, m);
          disposables.push(m);
        }
        return m;
      };
      const skyFrame = new THREE.MeshStandardMaterial({ color: 0x41464a, roughness: 0.6, metalness: 0.2 });
      const skyGlass = new THREE.MeshStandardMaterial({ color: 0x6f8798, roughness: 0.2, metalness: 0.3 });
      disposables.push(skyFrame, skyGlass);
      const drawOn = (o: NonNullable<RoofMap['objects']>[number]) => {
        if (!stackDrawn(o, !!map.review)) return;
        const ring = o.outline.map(loc);
        let c = ring.reduce((s, q) => ({ x: s.x + q.x / ring.length, y: s.y + q.y / ring.length }), { x: 0, y: 0 });
        const base = house.heightAt(c);
        if (!Number.isFinite(base)) return;
        let topH = base;
        if (o.kind === 'skylight') {
          // A roof window: a rectangle square to the slope it is in, a dark frame round the glass, however skewed it was traced.
          const win = roofWindow(ring, house.heightAt, (q) => pointIn(q, ourRing));
          if (!win) return;
          c = win.at;
          for (const mesh of [onRoof(win.seat, c, win.across, win.along, 0.06, 0, skyFrame), onRoof(win.seat, c, win.across - 0.12, win.along - 0.12, 0.02, 0.05, skyGlass)]) {
            mesh.castShadow = mesh.receiveShadow = true;
            scene.add(mesh);
          }
          topH = win.seat.z + 0.1;
        } else if (o.kind === 'panels') {
          const pos: number[] = [];
          for (const t of triangulate(ring)) for (const q of t) { const v = V(q.x, q.y, house.heightAt(q) + 0.04); pos.push(v.x, v.y, v.z); }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          geo.computeVertexNormals();
          // Glass as the suggested panels' is, facing the way the roof under it does (straight up where that cannot be told).
          const lie = fitPlane(ring.map((q) => ({ x: q.x, y: q.y, z: house.heightAt(q) })).filter((q) => Number.isFinite(q.z)));
          const steep = lie ? Math.hypot(lie.a, lie.b, 1) : 1;
          scene.add(new THREE.Mesh(geo, glassFor(lie ? { x: -lie.a / steep, y: -lie.b / steep, z: 1 / steep } : { x: 0, y: 0, z: 1 })));
          topH = base + 0.1;
        } else {
          const dormer = o.kind === 'dormer';
          // A higher part of the roof is not a box on it: keep its label, draw nothing.
          if (o.kind === 'raised' || o.kind === 'tree') {
            const tag = document.createElement('span');
            tag.className = 'h3d-tag';
            tag.textContent = OBJECT_NAMES[o.kind] ?? o.kind;
            el.appendChild(tag);
            tags.push({ el: tag, at: V(c.x, c.y, base + 0.5), seen: V(c.x, c.y, base + 0.06) });
            return;
          }
          // A dormer comes out of the slope, all of it on the roof as drawn: where it was found (the house is drawn out under one
          // built out over the wall), or moved onto it a little if it has to be. One that cannot be is left out rather than left
          // hanging in the air; only on a flat roof is a dormer a box.
          const dm = dormer ? dormerMesh(ring, house.heightAt, { heightM: o.heightM, top: o.top, on: (q) => pointIn(q, ourRing) && !otherDormers(o).some((r) => pointIn(q, r)) }) : null;
          const zs = ring.map((q) => house.heightAt(q));
          if (dm) {
            topH = addDormer(dm, o.top === 'flat');
            c = dm.centre;
          } else if (dormer && !(Math.max(...zs) - Math.min(...zs) < 0.35)) return;
          else if (dormer) {
            const low = Math.min(...zs) - 0.1;
            // A dormer's flat top clears the slope behind it (it meets the roof at the back).
            const top = Math.max(base + Math.min(o.heightM, 2.4), Math.max(...zs) + 0.08);
            const shape = new THREE.Shape(ring.map((q) => new THREE.Vector2(q.x, q.y)));
            const geo = new THREE.ExtrudeGeometry(shape, { depth: top - low, bevelEnabled: false });
            geo.rotateX(-Math.PI / 2);
            const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf6f3ec, roughness: 0.9 }));
            mesh.position.y = low;
            mesh.castShadow = mesh.receiveShadow = true;
            scene.add(mesh);
            {
              // A dark flat roof, a little over the walls, and a window in its front (the side facing down the slope).
              const lip = ring.map((q) => new THREE.Vector2(q.x + Math.sign(q.x - c.x) * 0.08, q.y + Math.sign(q.y - c.y) * 0.08));
              const cap = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(lip), { depth: 0.12, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x3a3c3e, roughness: 0.8 }));
              cap.geometry.rotateX(-Math.PI / 2);
              cap.position.y = top;
              cap.castShadow = true;
              scene.add(cap);
              let front: { a: V2; b: V2; h: number } | null = null;
              for (let k = 0; k < ring.length; k++) {
                const a = ring[k];
                const b = ring[(k + 1) % ring.length];
                const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
                const h = house.heightAt(mid);
                if (Math.hypot(b.x - a.x, b.y - a.y) > 1 && (!front || h < front.h)) front = { a, b, h };
              }
              if (front) {
                const len = Math.hypot(front.b.x - front.a.x, front.b.y - front.a.y);
                const face = top - front.h;
                const w = Math.min(1.4, len - 0.6);
                const hgt = Math.min(1.1, face - 0.35);
                if (w > 0.4 && hgt > 0.3) {
                  const mid = { x: (front.a.x + front.b.x) / 2, y: (front.a.y + front.b.y) / 2 };
                  // Outward: away from the dormer's middle.
                  let out = { x: (front.b.y - front.a.y) / len, y: -(front.b.x - front.a.x) / len };
                  if (out.x * (mid.x - c.x) + out.y * (mid.y - c.y) < 0) out = { x: -out.x, y: -out.y };
                  addWindow(mid, front.h + 0.2 + hgt / 2, out, w, hgt);
                }
              }
            }
            topH = top;
          } else {
            // A chimney, a vent or an aerial is seated in the roof: its sides start below the roof under it, and it is moved
            // inside the outline, or off a step between two roofs, if it has to be. One that is not on this roof at all is left
            // out. It stands at most 1.8 m above the roof in the drawing (taller readings are usually the roof behind it).
            const seat = seatStack(ring, ourRing, house.heightAt, Math.min(1.8, Math.max(0.3, o.heightM)));
            if (!seat || (seat.moved && !movedStackDrawn(o))) return;
            c = seat.centre;
            const geo = new THREE.ExtrudeGeometry(new THREE.Shape(seat.ring.map((q) => new THREE.Vector2(q.x, q.y))), { depth: seat.top - seat.base, bevelEnabled: false });
            geo.rotateX(-Math.PI / 2);
            const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: o.kind === 'chimney' ? 0x8a5a44 : 0x3b3b3b, roughness: 0.9 }));
            mesh.position.y = seat.base;
            mesh.castShadow = mesh.receiveShadow = true;
            scene.add(mesh);
            if (o.kind === 'chimney') {
              // A cap on the stack.
              const cap = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(seat.ring.map((q) => new THREE.Vector2(q.x + (q.x - c.x) * 0.15, q.y + (q.y - c.y) * 0.15))), { depth: 0.08, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x6b6762, roughness: 0.9 }));
              cap.geometry.rotateX(-Math.PI / 2);
              cap.position.y = seat.top;
              cap.castShadow = true;
              scene.add(cap);
            }
            topH = seat.top;
          }
        }
        const tag = document.createElement('span');
        tag.className = 'h3d-tag';
        tag.textContent = OBJECT_NAMES[o.kind] ?? o.kind;
        el.appendChild(tag);
        // Just above the glass of a skylight; just above the cap of a chimney or the top of anything else that stands up.
        tags.push({ el: tag, at: V(c.x, c.y, topH + 0.5), seen: V(c.x, c.y, o.kind === 'panels' ? base + 0.06 : topH + 0.12) });
      };
      // One thing on the roof that cannot be drawn is left out: the house is still shown.
      for (const o of map.objects ?? []) {
        try {
          drawOn(o);
        } catch {
          // Left out.
        }
      }
      // Plane letters, matching the cards on the page.
      P.forEach((p, i) => {
        const c = p.outer.reduce((s, q) => ({ x: s.x + q.x / p.outer.length, y: s.y + q.y / p.outer.length }), { x: 0, y: 0 });
        const tag = document.createElement('span');
        tag.className = 'h3d-tag h3d-tag--plane';
        tag.textContent = planeLetter(i);
        el.appendChild(tag);
        tags.push({ el: tag, at: V(c.x, c.y, house.heightAt(c) + 0.3), seen: V(c.x, c.y, house.heightAt(c) + 0.06) });
      });

      // The suggested panels, each lying on the roof as drawn under it: tilted with that, or as it was measured where its
      // footprint is over a fold of the drawn roof. One with no roof under it at all is not drawn (it keeps its place in the order).
      const panelGroup = new THREE.Group();
      const frameMat = new THREE.LineBasicMaterial({ color: 0xc9ccd2 });
      const all = map.panels.map((m, i) => {
        const q = loc(m);
        const [w, h] = m.o === 'p' ? [map.panelW, map.panelH] : [map.panelH, map.panelW];
        const seat = panelSeat(house.heightAt, q, { az: m.az, pt: m.pt ?? 30 }, { across: w, along: h });
        if (!seat) return null;
        // On its rails: 25 mm clear of the tiles.
        const mesh = onRoof(seat, q, w, h, 0.04, 0.025, glassFor(seat.normal));
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), frameMat));
        mesh.castShadow = true;
        mesh.userData.delay = i * 60;
        mesh.scale.setScalar(0.001);
        panelGroup.add(mesh);
        return mesh;
      });
      scene.add(panelGroup);

      // Camera: round the house, a little above, framing all of it. It turns about the middle of our house, not of the picture: the
      // point the address gave can be metres to one side of the house, which then sat at the edge of the view behind next door.
      const xs = ourRing.map((q) => q.x);
      const ys = ourRing.map((q) => q.y);
      const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      const radius = Math.max(...ourRing.map((q) => Math.hypot(q.x - mid.x, q.y - mid.y)));
      const span = Math.max(8, radius);
      const ridge = Math.max(...ourRing.map((q) => house.heightAt(q)), ...P.flatMap((p) => p.outer.map((q) => house.heightAt(q))));
      const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, W() / H(), 0.1, 500);
      const lookAt = V(mid.x, mid.y, ridge * 0.55);
      /**
       * Where the camera stands to look at the house from a compass bearing (degrees): out and up by the house's span, and further
       * along that line where a tall house would otherwise have its foot or its chimneys out of the picture.
       */
      const standAt = (bearing: number) => {
        const r = (bearing * Math.PI) / 180;
        const off = V(mid.x + Math.sin(r) * span * VIEW_OUT, mid.y + Math.cos(r) * span * VIEW_OUT, ridge + span * VIEW_UP).sub(lookAt);
        const far = off.length();
        const up = (VIEW_ANGLE * Math.PI) / 360;
        const need = viewDistance({ radius, height: ridge + 1, aim: lookAt.y, pitch: Math.asin(off.y / far), up, across: Math.atan(Math.tan(up) * camera.aspect) });
        return lookAt.clone().addScaledVector(off, Math.max(far, need) / far);
      };

      // What there is to see of our house: points over its walls and its roof, each with the way it faces, the area it stands for,
      // and whether it is on a wall shared with next door (nothing on that to see, but it is ours all the same).
      const marks: { at: import('three').Vector3; out: import('three').Vector3; weight: number; shared: boolean }[] = [];
      for (const w of house.walls) {
        const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
        const top = wallClear(w);
        if (len < 0.5 || top < 0.5) continue;
        const m = { x: (w.a.x + w.b.x) / 2 + w.out.x * 0.6, y: (w.a.y + w.b.y) / 2 + w.out.y * 0.6 };
        const shared = others.some((o) => pointIn(m, o.ring));
        const n = Math.max(1, Math.round(len / MARK_M));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          for (const f of [0.3, 0.8]) marks.push({ at: V(w.a.x + (w.b.x - w.a.x) * t, w.a.y + (w.b.y - w.a.y) * t, top * f), out: D({ x: w.out.x, y: w.out.y, z: 0 }), weight: ((len / n) * top) / 2, shared });
        }
      }
      for (const p of roofs) {
        const out = D({ x: -p.plane.a, y: -p.plane.b, z: 1 }).normalize();
        const weight = MARK_M * MARK_M * Math.hypot(p.plane.a, p.plane.b, 1);
        const px = p.outer.map((q) => q.x);
        const py = p.outer.map((q) => q.y);
        for (let x = Math.min(...px) + MARK_M / 2; x < Math.max(...px); x += MARK_M) {
          for (let y = Math.min(...py) + MARK_M / 2; y < Math.max(...py); y += MARK_M) {
            if (pointIn({ x, y }, p.outer)) marks.push({ at: V(x, y, house.heightAt({ x, y }) + 0.05), out, weight, shared: false });
          }
        }
      }
      // The walls and roofs of each house next door (not its windows and ridge tiles): what can stand in the way. Copies that are
      // never drawn and never moved, so that a house hides what it stands in front of also while it is let down out of the picture.
      const theirShells = theirParts.map((parts) =>
        parts.flatMap((o) => {
          const { geometry: g, material: m } = o as import('three').Mesh;
          return g && g !== box3 && g !== rod && g !== knob ? [new THREE.Mesh(g, m)] : [];
        }),
      );
      // Each house next door in a group of its own, to be let down into its footprint and stood up again as one.
      const theirGroups = theirParts.map((parts) => {
        const g = new THREE.Group();
        g.add(...parts);
        scene.add(g);
        return g;
      });
      const theirTops = theirGroups.map((g) => Math.max(SLAB_M, new THREE.Box3().setFromObject(g).max.y));
      // A house joined to ours, pressed back against the wall we share (see stubOf), and what it is then in the way of: copies of
      // its walls and roofs pressed back so, never drawn.
      const stubs = others.map((o, n) =>
        stubOf(
          o.ring,
          house.walls
            .filter((w) => pointIn({ x: (w.a.x + w.b.x) / 2 + w.out.x * 0.6, y: (w.a.y + w.b.y) / 2 + w.out.y * 0.6 }, o.ring))
            .map((w) => ({ ...w, clear: wallClear(w) })),
          theirTops[n],
        ),
      );
      /** The move squashed makes to a house pressed back to `deep` of its depth and `tall` of its height, in the picture's axes. */
      const pressed = (st: Stub, deep: number, tall: number) => {
        const o = squashed(st, deep, { x: 0, y: 0 });
        const ex = squashed(st, deep, { x: 1, y: 0 });
        const ey = squashed(st, deep, { x: 0, y: 1 });
        const [ax, ay, bx, by] = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y];
        // Metres (x east, y north) are the picture's (x, -z).
        return new THREE.Matrix4().set(ax, 0, -bx, o.x, 0, tall, 0, 0, -ay, 0, by, -o.y, 0, 0, 0, 1);
      };
      const stubShells = theirShells.map((shell, n) => {
        const st = stubs[n];
        if (!st) return null;
        const g = new THREE.Group();
        g.add(...shell.map((m) => new THREE.Mesh(m.geometry, m.material)));
        g.matrixAutoUpdate = false;
        g.matrix.copy(pressed(st, 0, st.tall));
        g.updateMatrixWorld(true);
        return g.children;
      });
      const sight = new THREE.Raycaster();
      const toMark = new THREE.Vector3();
      /**
       * What there is of our house on the side of a camera at `cam` (`seen`), and what each house next door hides of that (`hid`),
       * and its slice against our wall (`stubHid`, for a house joined to ours). A house next door hides what it stands in front of
       * whether or not it is drawn just now.
       */
      const hiddenFrom = (cam: import('three').Vector3) => {
        const turned = marks.map((m) => ({ m, facing: toMark.copy(cam).sub(m.at).normalize().dot(m.out) })).filter((s2) => s2.facing > 0.05);
        const sum = (of: typeof turned): Turned => ({
          outside: of.reduce((t, s2) => t + (s2.m.shared ? 0 : s2.m.weight * s2.facing), 0),
          shared: of.reduce((t, s2) => t + (s2.m.shared ? s2.m.weight * s2.facing : 0), 0),
        });
        const behind = (shell: import('three').Object3D[]) =>
          turned.filter((s2) => {
            toMark.copy(s2.m.at).sub(cam);
            const d = toMark.length();
            sight.set(cam, toMark.normalize());
            sight.far = Math.max(0, d - 0.3);
            return sight.intersectObjects(shell, false).length > 0;
          });
        return {
          seen: sum(turned),
          hid: theirShells.map((shell) => sum(shell.length ? behind(shell) : [])),
          stubHid: stubShells.map((shell) => (shell ? sum(shell.length ? behind(shell) : []) : null)),
        };
      };
      /**
       * What next door does to the view from a compass bearing: looked at from where the camera would first stand, and again from
       * as low as it can be brought. The first thing people do is tilt the picture down to look at the walls, and a place from
       * which next door then has to be taken out is a poor place to start.
       */
      const inTheWayFrom = (bearing: number) => {
        const high = standAt(bearing);
        const low = tiltedTo(bearing, high.distanceTo(lookAt), VIEW_LOWEST);
        return nextDoorInWay([high, lookAt.clone().add(V(low.x, low.y, low.z))].map(hiddenFrom));
      };
      // The first view: from the side the panels shown face (those drawn, of the number asked for), see firstView.
      const first = firstView(panelsFace(map.panels.slice(0, panels).flatMap((m, i) => (all[i] ? [{ az: m.az, pt: m.pt ?? 30 }] : []))), inTheWayFrom);
      camera.position.copy(standAt(first.bearing));
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(lookAt);
      controls.enableDamping = true;
      controls.enablePan = false;
      controls.minDistance = span * 1.2;
      controls.maxDistance = Math.max(span * 5, camera.position.distanceTo(lookAt) * 1.5);
      controls.maxPolarAngle = VIEW_LOWEST;
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      controls.autoRotate = !still;
      // For a speed above nought, three carries the camera round the house as a compass is read.
      controls.autoRotateSpeed = 0.7 * first.turn;
      controls.addEventListener('start', () => (controls.autoRotate = false));

      let planesOn = planesView;
      // Frames since the labels were last checked against what hides them; 0 checks on the next frame.
      let tick = 0;
      let shownPanels = panels;
      const setPlanes = (on: boolean) => {
        planesOn = on;
        tick = 0;
        ourRoofMats.forEach((m, i) => {
          m.color.setHex(on ? (i < planes.length && planes[i].panels > 0 ? PLANE_TINTS[Math.min(i, PLANE_TINTS.length - 1)] : UNUSED_TINT) : 0xffffff);
          m.needsUpdate = true;
        });
        // A dormer's roof is not one of the planes: the tint of a plane without panels.
        dormerRoofs.forEach((m) => {
          m.color.setHex(on ? UNUSED_TINT : 0xffffff);
          m.needsUpdate = true;
        });
        ourLines.cap.color.setHex(on ? LINE_INK : ourCapColour);
        ourLines.lead.color.setHex(on ? LINE_INK : 0x4f565c);
      };
      setPlanes(planesView);
      api.current = { setPlanes, setPanels: (n: number) => (shownPanels = n) };

      // Next door, taken out of the picture while it stands in the way (see inTheWay) and put back when it no longer does. What
      // is left of a house joined to ours is a slice of it against the wall we share, unless that slice is in the way too (see
      // awayFrom); of the rest, its footprint, a low slab on the ground in the grey of the foot of its walls. Checked several times a
      // second by the clock, not every so many frames: on a slow machine a house would otherwise stand in the way for a second
      // or more.
      const slabMat = new THREE.MeshStandardMaterial({ color: NEXT_DOOR.plinth, roughness: 0.95, side: THREE.DoubleSide });
      disposables.push(slabMat);
      const slabs = others.map((o) => {
        const pos: number[] = [];
        const add = (...pts: import('three').Vector3[]) => pts.forEach((q) => pos.push(q.x, q.y, q.z));
        for (const t of triangulate(o.ring)) add(...t.map((q) => V(q.x, q.y, SLAB_M)));
        o.ring.forEach((a, i) => {
          const b = o.ring[(i + 1) % o.ring.length];
          add(V(a.x, a.y, 0), V(b.x, b.y, 0), V(b.x, b.y, SLAB_M), V(a.x, a.y, 0), V(b.x, b.y, SLAB_M), V(a.x, a.y, SLAB_M));
        });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.computeVertexNormals();
        const slab = new THREE.Mesh(geo, slabMat);
        slab.receiveShadow = true;
        slab.visible = false;
        scene.add(slab);
        return slab;
      });
      stubs.forEach((st, n) => {
        if (st) theirGroups[n].matrixAutoUpdate = false;
      });
      const away: Away[] = theirParts.map(() => 'up');
      let looked = -Infinity;
      const clearTheWay = (now: number) => {
        if (!theirParts.length || now - looked < LOOK_EVERY_MS) return;
        looked = now;
        const { seen, hid, stubHid } = hiddenFrom(camera.position);
        hid.forEach((h, n) => (away[n] = awayFrom(seen, h, stubHid[n], away[n])));
      };
      // How much of each stands (see standing), and how much of its depth is left (pressed back to its slice). A house going down
      // is pressed flat into its footprint, never thinner than the slab, which takes its place once it is down; one pressed back
      // to its slice goes down as far as the slice does.
      const stands = theirParts.map(() => 1);
      const deep = theirParts.map(() => 1);
      const letDown = (ms: number) => {
        stands.forEach((was, n) => {
          const to = away[n] === 'down' ? 0 : away[n] === 'stub' ? stubs[n]!.tall : 1;
          const next = was > to ? Math.max(to, standing(was, true, ms)) : Math.min(to, standing(was, false, ms));
          const depth = standing(deep[n], away[n] !== 'up', ms);
          if (next === was && depth === deep[n]) return;
          stands[n] = next;
          deep[n] = depth;
          const tall = Math.max(next, SLAB_M / theirTops[n]);
          const st = stubs[n];
          if (st) {
            theirGroups[n].matrix.copy(pressed(st, depth, tall));
            theirGroups[n].matrixWorldNeedsUpdate = true;
          } else theirGroups[n].scale.y = tall;
          theirGroups[n].visible = next > 0;
          slabs[n].visible = next === 0;
        });
      };

      let t0: number | null = null;
      const v = new THREE.Vector3();
      // A label shows only while what it names can be seen: not the letter of a plane at the back through the roof in front of it.
      // Everything drawn but the ground and the panels can hide one; checked a few times a second (the labels fade in and out anyway).
      const blockers = scene.children.filter((o) => o !== ground && o !== panelGroup);
      const ray = new THREE.Raycaster();
      const look = new THREE.Vector3();
      let raf = 0;
      let before: number | null = null;
      const frame = (t: number) => {
        if (t0 === null) t0 = t;
        const e = t - t0;
        // The time since the frame before. At the first frame, and for someone who has asked for no motion, no time is taken
        // over anything: all is put straight where it belongs.
        const since = still || before === null ? Infinity : t - before;
        before = t;
        all.forEach((p, i) => {
          if (!p) return;
          if (i >= shownPanels) { p.visible = false; return; }
          p.visible = true;
          const k = still ? 1 : Math.min(1, Math.max(0, (e - 500 - p.userData.delay) / 380));
          p.scale.setScalar(Math.max(0.001, 1 - Math.pow(1 - k, 3)));
        });
        controls.update();
        clearTheWay(t);
        letDown(since);
        renderer.render(scene, camera);
        const check = planesOn && tick++ % 6 === 0;
        for (const tg of tags) {
          v.copy(tg.at).project(camera);
          tg.el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2) * W()}px,${((1 - v.y) / 2) * H()}px)`;
          if (check) {
            look.copy(tg.seen).sub(camera.position);
            const d = look.length();
            ray.set(camera.position, look.normalize());
            ray.far = Math.max(0, d - 0.02);
            tg.hidden = ray.intersectObjects(blockers.filter((o) => o.visible), true).length > 0;
          }
          tg.el.style.opacity = planesOn && v.z < 1 && !tg.hidden ? '1' : '0';
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
      const ro = new ResizeObserver(() => {
        renderer.setSize(W(), H());
        camera.aspect = W() / H();
        camera.updateProjectionMatrix();
      });
      ro.observe(el);
      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        controls.dispose();
        renderer.dispose();
        scene.traverse((o) => {
          const m = o as import('three').Mesh;
          m.geometry?.dispose?.();
        });
        tex?.dispose();
        disposables.forEach((d) => d.dispose());
        tags.forEach((tg) => tg.el.remove());
        renderer.domElement.remove();
        api.current = null;
      };
    })().catch(() => setFailed(true));
    return () => {
      stop = true;
      cleanup?.();
    };
    // Built once per roof; the panel count and the planes view change in place below.
  }, [map]); // eslint-disable-line react-hooks/exhaustive-deps

  // Braces: an effect may only return a clean-up, and setPanels returns how many it drew.
  useEffect(() => { api.current?.setPlanes(planesView); }, [planesView]);
  useEffect(() => { api.current?.setPanels(panels); }, [panels]);

  if (!planes.length || failed) return null;
  return (
    <div ref={box} className={`h3d ${className}`} role="img" aria-label={`Your home in 3D with ${panels} panels on the roof. Drag to turn it.`}>
      <span className="h3d-note">For illustration only</span>
    </div>
  );
}
