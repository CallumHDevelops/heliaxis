'use client';

import { useEffect, useRef, useState } from 'react';
import { metresPerPixel, MAP_SIZE } from '@/lib/estimator/overlay';
import type { MapPlane } from '@/lib/estimator/roof';
import { OBJECT_NAMES, planeLetter, type RoofMap } from './RoofMap';

type V2 = { x: number; y: number };

/** Inside a ring (x east, y north). */
function inside(p: V2, r: V2[]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c;
  }
  return c;
}
/** Distance from a point to a ring's edge. */
function toRing(p: V2, r: V2[]) {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return d;
}

const PLANE_TINTS = [0xf8bc1e, 0xe39a0c, 0xc77f04, 0xf0c86e];
const UNUSED_TINT = 0xa69f8e;

/**
 * The house in 3D from what we measured: walls raised from the building outline to the roof, every roof plane at its real pitch with
 * the aerial picture on it, chimneys and the like at their real height, and the suggested panels laid on the roof. Drag to turn it;
 * it turns slowly by itself until touched. "Planes" tints each plane and labels the objects. Three.js is loaded only when this shows.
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
      const lat0 = map.centre.lat;
      const lng0 = map.centre.lng;
      const mLat = 111320;
      const mLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
      const loc = (g: { lat: number; lng: number }): V2 => ({ x: (g.lng - lng0) * mLng, y: (g.lat - lat0) * mLat });
      // Three's axes: x east, y up, z south.
      const V = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y);
      const P = planes.map((p) => ({ ...p, o: p.outer.map(loc), h: p.holes.map((r) => r.map(loc)) }));
      const zOf = (p: (typeof P)[number], x: number, y: number) => p.plane.a * x + p.plane.b * y + p.plane.c;
      /** The roof height over a point: the highest plane that covers it (or comes within 60 cm of it). */
      // Never above the highest point any plane reaches (planes run on past a ridge or a gable when extended).
      const top = Math.max(...P.flatMap((p) => p.o.map((q) => zOf(p, q.x, q.y))));
      const roofAt = (q: V2) => {
        let best = -Infinity;
        for (const p of P) if (inside(q, p.o) || toRing(q, p.o) < 1) best = Math.max(best, zOf(p, q.x, q.y));
        return Math.min(best, top);
      };
      const eave = Math.max(1.5, Math.min(...P.flatMap((p) => p.o.map((q) => zOf(p, q.x, q.y)))));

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
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      el.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xfff8e8, 0x6b7a5a, 1.4));
      const sun = new THREE.DirectionalLight(0xfff1d0, 2.2);
      sun.position.set(-12, 24, 14);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18 });
      scene.add(sun);

      // The aerial picture: on the ground under the house, and draped on the roof planes from above.
      const size = MAP_SIZE * metresPerPixel(lat0);
      const tex = await new Promise<import('three').Texture | null>((res) => new THREE.TextureLoader().load(map.imageUrl, (t) => res(t), undefined, () => res(null)));
      if (stop) return;
      if (tex) tex.colorSpace = THREE.SRGBColorSpace;
      const uv = (x: number, y: number) => [x / size + 0.5, y / size + 0.5];
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tex ?? undefined, color: tex ? 0xffffff : 0x7d9466, roughness: 1 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      scene.add(ground);

      // Roof planes, triangulated with their holes, each point at its plane's height.
      const roofMats: { m: import('three').MeshStandardMaterial; tint: number }[] = [];
      P.forEach((p, i) => {
        const tris = THREE.ShapeUtils.triangulateShape(p.o.map((q) => new THREE.Vector2(q.x, q.y)), p.h.map((r) => r.map((q) => new THREE.Vector2(q.x, q.y))));
        const pts = [...p.o, ...p.h.flat()];
        const pos: number[] = [];
        const uvs: number[] = [];
        for (const t of tris) for (const k of t) {
          const q = pts[k];
          const v = V(q.x, q.y, zOf(p, q.x, q.y));
          pos.push(v.x, v.y, v.z);
          uvs.push(...uv(q.x, q.y));
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.computeVertexNormals();
        const m = new THREE.MeshStandardMaterial({ map: tex ?? undefined, color: tex ? 0xffffff : 0x5d5853, roughness: 0.85, side: THREE.DoubleSide });
        roofMats.push({ m, tint: p.panels > 0 ? PLANE_TINTS[Math.min(i, PLANE_TINTS.length - 1)] : UNUSED_TINT });
        const mesh = new THREE.Mesh(geo, m);
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
        for (const r of [p.o, ...p.h]) scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(r.map((q) => V(q.x, q.y, zOf(p, q.x, q.y) + 0.02))), new THREE.LineBasicMaterial({ color: 0xfffdf8 })));
      });

      // Walls: the building outline (or the roof's own edge without one), raised to meet the roof all the way along, gables included.
      let wallRing = map.outline?.length ? map.outline.map(loc) : null;
      if (!wallRing) {
        const all = P.flatMap((p) => p.o);
        const hull = (pts: V2[]) => {
          const s = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
          const cr = (o: V2, a: V2, b: V2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
          const lo: V2[] = [];
          for (const q of s) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
          const up: V2[] = [];
          for (const q of [...s].reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
          return lo.slice(0, -1).concat(up.slice(0, -1));
        };
        wallRing = hull(all);
      }
      const wallPos: number[] = [];
      for (let i = 0; i < wallRing.length; i++) {
        const a = wallRing[i];
        const b = wallRing[(i + 1) % wallRing.length];
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.4));
        for (let s = 0; s < steps; s++) {
          const p0 = { x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps };
          const p1 = { x: a.x + ((b.x - a.x) * (s + 1)) / steps, y: a.y + ((b.y - a.y) * (s + 1)) / steps };
          const h0 = Math.max(eave, roofAt(p0));
          const h1 = Math.max(eave, roofAt(p1));
          const q = [V(p0.x, p0.y, 0), V(p1.x, p1.y, 0), V(p1.x, p1.y, h1), V(p0.x, p0.y, h0)];
          for (const k of [0, 1, 2, 0, 2, 3]) wallPos.push(q[k].x, q[k].y, q[k].z);
        }
      }
      const wallGeo = new THREE.BufferGeometry();
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      wallGeo.computeVertexNormals();
      const walls = new THREE.Mesh(wallGeo, new THREE.MeshStandardMaterial({ color: 0xefe8d8, roughness: 0.95, side: THREE.DoubleSide }));
      walls.castShadow = walls.receiveShadow = true;
      scene.add(walls);

      // The houses joined on (a semi's other half, the rest of a terrace): their real roof tiles from the aerial picture, a shade darker,
      // and paler walls, so they look like the street but ours stays the house in focus.
      const greyWall = new THREE.MeshStandardMaterial({ color: 0xdcd7cc, roughness: 1, side: THREE.DoubleSide });
      const greyRoof = new THREE.MeshStandardMaterial({ map: tex ?? undefined, color: tex ? 0xc9c4ba : 0x9a948a, roughness: 0.95, side: THREE.DoubleSide });
      for (const nb of map.neighbours ?? []) {
        const NP = nb.planes.map((p) => ({ plane: p.plane, o: p.outer.map(loc) }));
        if (!NP.length) continue;
        const nz = (p: (typeof NP)[number], x: number, y: number) => p.plane.a * x + p.plane.b * y + p.plane.c;
        const ntop = Math.max(...NP.flatMap((p) => p.o.map((q) => nz(p, q.x, q.y))));
        const neave = Math.max(1.5, Math.min(...NP.flatMap((p) => p.o.map((q) => nz(p, q.x, q.y)))));
        // The wall top follows the roof: the highest plane that reaches the wall (within a metre), never above the ridge.
        const nAt = (q: V2) => {
          let best = -Infinity;
          for (const p of NP) if (inside(q, p.o) || toRing(q, p.o) < 1) best = Math.max(best, nz(p, q.x, q.y));
          return Math.min(Math.max(best, neave), ntop);
        };
        for (const p of NP) {
          const tris = THREE.ShapeUtils.triangulateShape(p.o.map((q) => new THREE.Vector2(q.x, q.y)), []);
          const pos: number[] = [];
          const uvs: number[] = [];
          for (const t of tris) for (const k of t) {
            const v = V(p.o[k].x, p.o[k].y, nz(p, p.o[k].x, p.o[k].y));
            pos.push(v.x, v.y, v.z);
            uvs.push(...uv(p.o[k].x, p.o[k].y));
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(geo, greyRoof);
          mesh.castShadow = mesh.receiveShadow = true;
          scene.add(mesh);
          scene.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(p.o.map((q) => V(q.x, q.y, nz(p, q.x, q.y) + 0.02))), new THREE.LineBasicMaterial({ color: 0xece6da })));
        }
        const ring = nb.outline.map(loc);
        const wp: number[] = [];
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i];
          const b = ring[(i + 1) % ring.length];
          const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5));
          for (let st = 0; st < steps; st++) {
            const p0 = { x: a.x + ((b.x - a.x) * st) / steps, y: a.y + ((b.y - a.y) * st) / steps };
            const p1 = { x: a.x + ((b.x - a.x) * (st + 1)) / steps, y: a.y + ((b.y - a.y) * (st + 1)) / steps };
            const q = [V(p0.x, p0.y, 0), V(p1.x, p1.y, 0), V(p1.x, p1.y, nAt(p1)), V(p0.x, p0.y, nAt(p0))];
            for (const k of [0, 1, 2, 0, 2, 3]) wp.push(q[k].x, q[k].y, q[k].z);
          }
        }
        const wg = new THREE.BufferGeometry();
        wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
        wg.computeVertexNormals();
        const nw = new THREE.Mesh(wg, greyWall);
        nw.castShadow = nw.receiveShadow = true;
        scene.add(nw);
      }

      // The boundary of the property: a gold line round the outline on the ground, and over the roof where it meets a neighbour's.
      if (map.outline?.length) {
        const gold = new THREE.MeshBasicMaterial({ color: 0xf8bc1e });
        const tube = (pts: import('three').Vector3[]) => {
          const path = new THREE.CurvePath<import('three').Vector3>();
          for (let i = 0; i < pts.length - 1; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
          scene.add(new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, pts.length * 2), 0.06, 6, false), gold));
        };
        const ring = map.outline.map(loc);
        const roofLine: import('three').Vector3[] = [];
        const groundLine: import('three').Vector3[] = [];
        for (let i = 0; i <= ring.length; i++) {
          const a = ring[i % ring.length];
          const b = ring[(i + 1) % ring.length];
          const steps = i === ring.length ? 1 : Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.4));
          for (let st = 0; st < steps; st++) {
            const q = i === ring.length ? a : { x: a.x + ((b.x - a.x) * st) / steps, y: a.y + ((b.y - a.y) * st) / steps };
            groundLine.push(V(q.x, q.y, 0.04));
            roofLine.push(V(q.x, q.y, Math.max(eave, roofAt(q)) + 0.08));
          }
        }
        tube(groundLine);
        if (map.neighbours?.length) tube(roofLine);
      }

      // Objects on the roof, at their real height above the plane they sit on.
      const tags: { el: HTMLSpanElement; at: import('three').Vector3 }[] = [];
      for (const o of map.objects ?? []) {
        const ring = o.outline.map(loc);
        const c = ring.reduce((s, q) => ({ x: s.x + q.x / ring.length, y: s.y + q.y / ring.length }), { x: 0, y: 0 });
        const base = roofAt(c);
        if (!Number.isFinite(base)) continue;
        const tall = o.kind === 'skylight' || o.kind === 'panels' ? 0.06 : Math.max(0.3, o.heightM);
        const shape = new THREE.Shape(ring.map((q) => new THREE.Vector2(q.x, q.y)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: tall + 0.4, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        const colour = o.kind === 'chimney' ? 0x8a5a44 : o.kind === 'skylight' ? 0x9fb4c4 : o.kind === 'panels' ? 0x1b2230 : o.kind === 'dormer' ? 0xefe8d8 : 0x3b3b3b;
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: colour, roughness: o.kind === 'skylight' ? 0.2 : 0.9 }));
        mesh.position.y = base - 0.4;
        mesh.castShadow = true;
        scene.add(mesh);
        const tag = document.createElement('span');
        tag.className = 'h3d-tag';
        tag.textContent = OBJECT_NAMES[o.kind] ?? o.kind;
        el.appendChild(tag);
        tags.push({ el: tag, at: V(c.x, c.y, base + tall + 0.6) });
      }
      // Plane letters, matching the cards on the page.
      P.forEach((p, i) => {
        const c = p.o.reduce((s, q) => ({ x: s.x + q.x / p.o.length, y: s.y + q.y / p.o.length }), { x: 0, y: 0 });
        const tag = document.createElement('span');
        tag.className = 'h3d-tag h3d-tag--plane';
        tag.textContent = planeLetter(i);
        el.appendChild(tag);
        tags.push({ el: tag, at: V(c.x, c.y, zOf(p, c.x, c.y) + 0.3) });
      });

      // The suggested panels, on the plane under each one, tilted with it.
      const panelGroup = new THREE.Group();
      const panelMat = new THREE.MeshStandardMaterial({ color: 0x1b2230, roughness: 0.25, metalness: 0.35 });
      const frameMat = new THREE.LineBasicMaterial({ color: 0xc9ccd2 });
      const all = map.panels.map((m, i) => {
        const q = loc(m);
        const az = (m.az * Math.PI) / 180;
        const pt = ((m.pt ?? 30) * Math.PI) / 180;
        const across = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
        const up = new THREE.Vector3(-Math.sin(az) * Math.cos(pt), Math.sin(pt), Math.cos(az) * Math.cos(pt));
        let normal = new THREE.Vector3().crossVectors(across, up).normalize();
        if (normal.y < 0) { across.negate(); normal = new THREE.Vector3().crossVectors(across, up).normalize(); }
        const [w, h] = m.o === 'p' ? [map.panelW, map.panelH] : [map.panelH, map.panelW];
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.04), panelMat);
        mesh.setRotationFromMatrix(new THREE.Matrix4().makeBasis(across, up, normal));
        const z = roofAt(q);
        mesh.position.copy(V(q.x, q.y, Number.isFinite(z) ? z : eave)).addScaledVector(normal, 0.09);
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), frameMat));
        mesh.castShadow = true;
        mesh.userData.delay = i * 60;
        mesh.scale.setScalar(0.001);
        panelGroup.add(mesh);
        return mesh;
      });
      scene.add(panelGroup);

      // Camera: round the house, a little above, framing all of it.
      const span = Math.max(8, ...P.flatMap((p) => p.o.map((q) => Math.hypot(q.x, q.y))));
      const ridge = Math.max(...P.flatMap((p) => p.o.map((q) => zOf(p, q.x, q.y))));
      const camera = new THREE.PerspectiveCamera(34, W() / H(), 0.1, 500);
      camera.position.set(span * 1.7, ridge + span * 1.3, span * 2.1);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, ridge * 0.55, 0);
      controls.enableDamping = true;
      controls.enablePan = false;
      controls.minDistance = span * 1.2;
      controls.maxDistance = span * 5;
      controls.maxPolarAngle = Math.PI * 0.47;
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      controls.autoRotate = !still;
      controls.autoRotateSpeed = 0.7;
      controls.addEventListener('start', () => (controls.autoRotate = false));

      let planesOn = planesView;
      let shownPanels = panels;
      const setPlanes = (on: boolean) => {
        planesOn = on;
        for (const r of roofMats) {
          r.m.map = on ? null : tex;
          r.m.color.setHex(on ? r.tint : tex ? 0xffffff : 0x5d5853);
          r.m.needsUpdate = true;
        }
      };
      setPlanes(planesView);
      api.current = { setPlanes, setPanels: (n: number) => (shownPanels = n) };

      let t0: number | null = null;
      const v = new THREE.Vector3();
      let raf = 0;
      const frame = (t: number) => {
        if (t0 === null) t0 = t;
        const e = t - t0;
        all.forEach((p, i) => {
          if (i >= shownPanels) { p.visible = false; return; }
          p.visible = true;
          const k = still ? 1 : Math.min(1, Math.max(0, (e - 500 - p.userData.delay) / 380));
          p.scale.setScalar(Math.max(0.001, 1 - Math.pow(1 - k, 3)));
        });
        controls.update();
        renderer.render(scene, camera);
        for (const tg of tags) {
          v.copy(tg.at).project(camera);
          tg.el.style.transform = `translate(-50%,-100%) translate(${((v.x + 1) / 2) * W()}px,${((1 - v.y) / 2) * H()}px)`;
          tg.el.style.opacity = planesOn && v.z < 1 ? '1' : '0';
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

  useEffect(() => api.current?.setPlanes(planesView), [planesView]);
  useEffect(() => api.current?.setPanels(panels), [panels]);

  if (!planes.length || failed) return null;
  return <div ref={box} className={`h3d ${className}`} role="img" aria-label={`Your home in 3D with ${panels} panels on the roof. Drag to turn it.`} />;
}
