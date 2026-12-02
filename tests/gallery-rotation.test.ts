// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initGalleryRotation } from '@/lib/cms-form-runtime';

const card = (src: string, loc: string, big = false) => `<div class="gcard${big ? ' big' : ''}"><img src="${src}" alt="" style="object-fit:cover;object-position:50% 50%"><span class="loc">${loc}</span></div>`;
const page = (cards: string, extra = '') => `<div class="pv-gallery"${extra}><div class="gallery">${cards}</div></div>`;
const five = [card('/a.jpg', 'A', true), card('/b.jpg', 'B'), card('/c.jpg', 'C'), card('/d.jpg', 'D'), card('/e.jpg', 'E')].join('');
const locs = () => Array.from(document.querySelectorAll('.loc')).map((l) => l.textContent);
const srcs = () => Array.from(document.querySelectorAll('img')).map((i) => i.getAttribute('src'));

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no matchMedia, IntersectionObserver or image decode: the code must cope.
  Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: false }) });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('initGalleryRotation', () => {
  it('moves each photo and its caption along one tile every few seconds, together', () => {
    document.body.innerHTML = page(five);
    const stop = initGalleryRotation(document, 1000);
    expect(locs()).toEqual(['A', 'B', 'C', 'D', 'E']);
    vi.advanceTimersByTime(1000 + 4 * 180 + 700);
    expect(locs()).toEqual(['B', 'C', 'D', 'E', 'A']);
    expect(srcs()).toEqual(['/b.jpg', '/c.jpg', '/d.jpg', '/e.jpg', '/a.jpg']);
    stop();
  });

  it('keeps the big tile first and does nothing under reduced motion', () => {
    Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: true }) });
    document.body.innerHTML = page(five);
    initGalleryRotation(document, 1000);
    vi.advanceTimersByTime(5000);
    expect(locs()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('leaves galleries with fewer than three photos, empty frames or an opt-out alone', () => {
    document.body.innerHTML = page(card('/a.jpg', 'A') + card('/b.jpg', 'B')) + page(five.replace('<img src="/c.jpg" alt="" style="object-fit:cover;object-position:50% 50%">', '')) + page(five, ' data-rotate="0"');
    initGalleryRotation(document, 1000);
    vi.advanceTimersByTime(5000);
    expect(document.querySelectorAll('[data-rot-bound]').length).toBe(0);
  });

  it('pauses while the visitor hovers over the gallery, and stops cleanly', () => {
    document.body.innerHTML = page(five);
    const g = document.querySelector('.gallery') as HTMLElement;
    const stop = initGalleryRotation(document, 1000);
    g.dispatchEvent(new Event('mouseenter'));
    vi.advanceTimersByTime(3000);
    expect(locs()).toEqual(['A', 'B', 'C', 'D', 'E']);
    g.dispatchEvent(new Event('mouseleave'));
    stop();
    vi.advanceTimersByTime(5000);
    expect(locs()).toEqual(['A', 'B', 'C', 'D', 'E']);
  });
});

describe('a bigger gallery', () => {
  const eight = [card('/a.jpg', 'A', true), ...['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((x) => card(`/${x}.jpg`, x.toUpperCase()))].join('');
  const shown = () => Array.from(document.querySelectorAll('.gcard:not(.gpool) .loc')).map((l) => l.textContent);

  it('shows five tiles and rotates the rest in from the pool', () => {
    document.body.innerHTML = page(eight);
    const stop = initGalleryRotation(document, 10000);
    expect(document.querySelectorAll('.gcard.gpool').length).toBe(3);
    expect(shown()).toEqual(['A', 'B', 'C', 'D', 'E']);
    vi.advanceTimersByTime(10000 + 4 * 180 + 700 - 10000 * 0);
    expect(shown()).toEqual(['B', 'C', 'D', 'E', 'F']);
    vi.advanceTimersByTime(10000);
    expect(shown()).toEqual(['C', 'D', 'E', 'F', 'G']);
    stop();
  });

  it('a pool frame with no photo yet does not stop the gallery', () => {
    document.body.innerHTML = page(eight.replace('<img src="/h.jpg" alt="" style="object-fit:cover;object-position:50% 50%">', ''));
    initGalleryRotation(document, 1000);
    expect(document.querySelectorAll('[data-rot-bound]').length).toBe(1);
  });
});
