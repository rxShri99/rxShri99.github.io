'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useIsMounted } from '@/hooks';

gsap.registerPlugin(ScrollTrigger);

type ArtLine = { text: string; top: number };

type Particle = {
  ch: string;
  /** Slot inside the portrait box. */
  localX: number;
  localY: number;
  /** Resting place, in page coordinates, spread over the whole document. */
  fromX: number;
  fromY: number;
  /** 0–1, when this glyph starts moving within the assemble. */
  delay: number;
  /** Drawn while scattered. The rest stay hidden until they fly into the portrait. */
  field: boolean;
  /** Scroll speed relative to the page. Below 1 lags behind; above 1 rushes ahead. */
  depth: number;
  /** Horizontal drift, in pixels of shift per pixel of scroll. */
  shiftX: number;
};

/** Share of glyphs that sit on the page. The rest only appear as they assemble. */
const FIELD_FRACTION = 0.055;

const ASSEMBLE_MS = 1400;
/** Share of the assemble spent staggering starts, so the cloud doesn't move as one block. */
const STAGGER = 0.45;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pageExtent() {
  const width = window.innerWidth;
  const height = Math.max(
    document.documentElement.scrollHeight,
    document.body.scrollHeight,
    window.innerHeight
  );
  return { width, height };
}

function buildParticles(
  lines: ArtLine[],
  columns: number,
  width: number
): Particle[] {
  const charW = width / columns;
  const page = pageExtent();
  const rand = mulberry32(0x51a7);
  const particles: Particle[] = [];

  for (let row = 0; row < lines.length; row++) {
    const text = lines[row].text;
    const y = lines[row].top;
    for (let col = 0; col < text.length; col++) {
      const ch = text[col];
      if (ch === ' ' || ch === '\t') continue;
      particles.push({
        ch,
        localX: col * charW,
        localY: y,
        fromX: rand() * page.width,
        fromY: rand() * page.height,
        delay: rand(),
        field: rand() < FIELD_FRACTION,
        depth: 0.18 + rand() * 1.25,
        shiftX: (rand() - 0.5) * 0.16,
      });
    }
  }
  return particles;
}

function easeOut(t: number) {
  return 1 - (1 - t) * (1 - t) * (1 - t);
}

type GlyphAtlas = {
  canvas: HTMLCanvasElement;
  sprites: Map<string, { x: number; w: number; h: number }>;
};

/** One white glyph per character, so the live cloud can blit instead of shaping text. */
function buildAtlas(px: number, family: string, glyphs: string[]): GlyphAtlas {
  const scratch = document.createElement('canvas').getContext('2d');
  const sprites = new Map<string, { x: number; w: number; h: number }>();
  const h = Math.ceil(px * 1.25);
  if (!scratch) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    return { canvas, sprites };
  }
  scratch.font = `${px}px ${family}`;
  let x = 0;
  const placed: { ch: string; w: number }[] = [];
  for (let i = 0; i < glyphs.length; i++) {
    const ch = glyphs[i];
    if (sprites.has(ch)) continue;
    const w = Math.max(1, Math.ceil(scratch.measureText(ch).width));
    sprites.set(ch, { x, w, h });
    placed.push({ ch, w });
    x += w + 1;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, x);
  canvas.height = h;
  const actx = canvas.getContext('2d');
  if (!actx) return { canvas, sprites };
  actx.font = `${px}px ${family}`;
  actx.textBaseline = 'top';
  actx.fillStyle = '#ffffff';
  for (let i = 0; i < placed.length; i++) {
    const slot = sprites.get(placed[i].ch)!;
    actx.fillText(placed[i].ch, slot.x, 0);
  }
  return { canvas, sprites };
}

interface AsciiPortraitProps {
  anchorRef: RefObject<HTMLDivElement | null>;
  lines: ArtLine[];
  columns: number;
  fontSize: number;
  width: number;
  height: number;
  /** True while About is the current page. The cloud assembles on each enter. */
  active: boolean;
}

/**
 * Portrait glyphs rest scattered over the whole page, then fly into the
 * anchor box once that box fits on screen.
 */
export default function AsciiPortrait({
  anchorRef,
  lines,
  columns,
  fontSize,
  width,
  height,
  active,
}: AsciiPortraitProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  const kickRef = useRef<(() => void) | null>(null);
  const releaseRef = useRef<(() => void) | null>(null);
  const mounted = useIsMounted();

  useEffect(() => {
    activeRef.current = active;
    if (active) kickRef.current?.();
    else releaseRef.current?.();
  }, [active]);

  useEffect(() => {
    if (!mounted) return;
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0 || fontSize <= 0 || columns <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduce = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    const particles = buildParticles(lines, columns, width);
    const family = getComputedStyle(canvas).fontFamily;
    const fieldParticles: Particle[] = [];
    const glyphs: string[] = [];
    const seenGlyph = new Set<string>();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.field) fieldParticles.push(p);
      if (!seenGlyph.has(p.ch)) {
        seenGlyph.add(p.ch);
        glyphs.push(p.ch);
      }
    }
    // Live cloud is blitted from this sheet. The fullscreen canvas stays at
    // 1x; the settled portrait is a small retina buffer instead.
    const atlasPx = Math.max(8, Math.round(fontSize * 2));
    const atlas = buildAtlas(atlasPx, family, glyphs);

    let raf = 0;
    let progress = reduce ? 1 : 0;
    let running = false;
    let settled: HTMLCanvasElement | null = null;
    let settledKey = '';
    let viewMode: 'field' | 'portrait' = 'field';

    const anchorRect = () => anchorRef.current?.getBoundingClientRect();

    const anchorOnScreen = () => {
      const rect = anchorRect();
      if (!rect || rect.width < 2 || rect.height < 2) return false;
      return rect.bottom > 0 && rect.top < window.innerHeight;
    };

    /**
     * Play once the portrait has room, before the rings finish centering.
     * A little of the box may still cross the fold; the face already fits.
     */
    const portraitFits = () => {
      const rect = anchorRect();
      if (!rect || rect.width < 2 || rect.height < 2) return false;
      const viewH = window.innerHeight;
      if (rect.bottom <= 0 || rect.top >= viewH) return false;
      const overflowTop = Math.max(0, -rect.top);
      const overflowBottom = Math.max(0, rect.bottom - viewH);
      const slack = Math.max(36, rect.height * 0.2);
      if (rect.height >= viewH - 24) {
        return rect.top < viewH * 0.55 && rect.bottom > viewH * 0.35;
      }
      return overflowTop <= 12 && overflowBottom <= slack && rect.top < viewH * 0.72;
    };

    const settledDpr = Math.min(window.devicePixelRatio || 1, 2);
    const settledKeyTarget = `${settledDpr}|${width}|${height}|${fontSize}|${family}`;
    let bitmapCursor = 0;

    /** Spread the one-time portrait raster across frames so it never lands in one tick. */
    const stepBitmap = (budget: number) => {
      if (settled && settledKey === settledKeyTarget) return settled;
      const bitmap = settled ?? document.createElement('canvas');
      const btx = bitmap.getContext('2d');
      if (!btx) return bitmap;
      if (bitmapCursor === 0) {
        bitmap.width = Math.max(1, Math.round(width * settledDpr));
        bitmap.height = Math.max(1, Math.round(height * settledDpr));
        btx.clearRect(0, 0, bitmap.width, bitmap.height);
        btx.font = `${fontSize * settledDpr}px ${family}`;
        btx.textBaseline = 'top';
        btx.fillStyle = 'rgba(255,255,255,0.84)';
        settled = bitmap;
      }
      const end = Math.min(particles.length, bitmapCursor + budget);
      for (let i = bitmapCursor; i < end; i++) {
        const p = particles[i];
        btx.fillText(p.ch, p.localX * settledDpr, p.localY * settledDpr);
      }
      bitmapCursor = end;
      if (bitmapCursor >= particles.length) settledKey = settledKeyTarget;
      return bitmap;
    };

    const clearPlacement = () => {
      canvas.style.width = '';
      canvas.style.height = '';
      canvas.style.right = '';
      canvas.style.bottom = '';
      canvas.style.transform = '';
    };

    /** Fullscreen 1x surface for the scattered cloud. */
    const fitFieldSurface = () => {
      if (viewMode !== 'field') {
        clearPlacement();
        viewMode = 'field';
      }
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      if (Math.abs(canvas.width - w) > 2 || Math.abs(canvas.height - h) > 2) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    /**
     * Settled face: a canvas the size of the portrait, moved with a transform.
     * Scrolling then only updates the compositor, with no viewport clear.
     */
    const placeSettled = () => {
      const rect = anchorRect();
      if (!rect || rect.width < 2 || rect.height < 2) return;
      const bw = Math.max(1, Math.round(width * settledDpr));
      const bh = Math.max(1, Math.round(height * settledDpr));
      if (viewMode !== 'portrait' || canvas.width !== bw || canvas.height !== bh) {
        const bitmap = stepBitmap(particles.length);
        canvas.width = bw;
        canvas.height = bh;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(bitmap, 0, 0, bw, bh);
        viewMode = 'portrait';
      }
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.style.right = 'auto';
      canvas.style.bottom = 'auto';
      canvas.style.transform = `translate3d(${rect.left}px,${rect.top}px,0)`;
    };

    const drawField = () => {
      fitFieldSurface();
      if (canvas.width < 2 || canvas.height < 2) return;
      const rect = anchorRef.current?.getBoundingClientRect();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;

      const scrollX = window.scrollX;
      const scrollY = window.scrollY;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;
      const scale = 1 + (1 - progress) * 1.2;
      const drawScale = (fontSize * scale) / atlasPx;
      const flying = progress > 0;
      const list = flying ? particles : fieldParticles;

      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const local = flying
          ? (progress - p.delay * STAGGER) / (1 - STAGGER)
          : 0;
        const t = local <= 0 ? 0 : local >= 1 ? 1 : easeOut(local);
        if (!p.field && t <= 0) continue;
        const homeX = rect ? rect.left + p.localX : p.fromX - scrollX;
        const homeY = rect ? rect.top + p.localY : p.fromY - scrollY;
        const scatteredX = p.fromX - scrollX + scrollY * p.shiftX;
        const scatteredY = p.fromY - scrollY * p.depth;
        const x = scatteredX + (homeX - scatteredX) * t;
        const y = scatteredY + (homeY - scatteredY) * t;
        if (x < -48 || y < -48 || x > viewW + 48 || y > viewH + 48) continue;
        let alpha = p.field ? 0.42 + 0.42 * t : 0.84 * t;
        if (t <= 0) {
          const edge = Math.min(x, y, viewW - x, viewH - y, 40) / 40;
          alpha *= Math.max(0, edge);
          if (alpha <= 0.02) continue;
        }
        const slot = atlas.sprites.get(p.ch);
        if (!slot) continue;
        ctx.globalAlpha = alpha;
        ctx.drawImage(
          atlas.canvas,
          slot.x,
          0,
          slot.w,
          slot.h,
          x,
          y,
          slot.w * drawScale,
          slot.h * drawScale
        );
      }
      ctx.globalAlpha = 1;
    };

    const paint = () => {
      if (progress >= 1) placeSettled();
      else drawField();
    };

    const start = () => {
      if (reduce || running || progress >= 1) {
        paint();
        return;
      }
      running = true;
      const t0 = performance.now();
      const tick = (now: number) => {
        progress = Math.min(1, (now - t0) / ASSEMBLE_MS);
        if (progress < 1) stepBitmap(700);
        paint();
        if (progress < 1) raf = requestAnimationFrame(tick);
        else running = false;
      };
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };

    const release = () => {
      if (reduce || running || activeRef.current || anchorOnScreen()) return;
      if (progress < 1) return;
      progress = 0;
      drawField();
    };

    // Lenis emits once per frame, after ScrollTrigger has moved the page.
    // A window scroll listener would rasterize the cloud a second time first.
    const onScroll = () => {
      if (!running && progress < 1 && (activeRef.current || portraitFits()))
        start();
      if (running) return;
      if (progress >= 1) {
        // onLeave fires once; if About was still the active page that frame,
        // keep checking until the anchor has actually left.
        if (!anchorOnScreen()) release();
        if (progress >= 1) placeSettled();
        return;
      }
      drawField();
    };

    const trigger = ScrollTrigger.create({
      trigger: anchorRef.current ?? canvas,
      start: 'top bottom',
      end: 'bottom top',
      onLeave: release,
      onLeaveBack: release,
    });

    kickRef.current = start;
    releaseRef.current = release;

    if (reduce) paint();
    else if (activeRef.current || portraitFits()) start();
    else paint();

    const onResize = () => paint();
    window.addEventListener('resize', onResize);
    const lenis = window.__lenis;
    lenis?.on('scroll', onScroll);
    if (!lenis) window.addEventListener('scroll', onScroll, { passive: true });
    trigger.refresh();

    return () => {
      running = false;
      kickRef.current = null;
      releaseRef.current = null;
      cancelAnimationFrame(raf);
      trigger.kill();
      window.removeEventListener('resize', onResize);
      lenis?.off('scroll', onScroll);
      if (!lenis) window.removeEventListener('scroll', onScroll);
      clearPlacement();
    };
  }, [mounted, anchorRef, lines, columns, fontSize, width, height]);

  if (!mounted) return null;

    return createPortal(
    <canvas
      ref={canvasRef}
      data-ascii-particles=""
      className="pointer-events-none fixed inset-0 z-20 h-screen w-screen font-mono"
      aria-hidden
    />,
    document.body
  );
}
