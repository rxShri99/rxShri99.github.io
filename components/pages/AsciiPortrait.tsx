'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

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
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    activeRef.current = active;
    if (active) kickRef.current?.();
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

    let raf = 0;
    let progress = reduce ? 1 : 0;
    let running = false;
    let settled: HTMLCanvasElement | null = null;
    let settledKey = '';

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

    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (Math.abs(canvas.width - w) > 2 || Math.abs(canvas.height - h) > 2) {
        canvas.width = w;
        canvas.height = h;
      }
      return dpr;
    };

    const portraitBitmap = (dpr: number) => {
      const key = `${dpr}|${width}|${height}|${fontSize}|${family}`;
      if (settled && settledKey === key) return settled;
      const bitmap = settled ?? document.createElement('canvas');
      bitmap.width = Math.max(1, Math.round(width * dpr));
      bitmap.height = Math.max(1, Math.round(height * dpr));
      const btx = bitmap.getContext('2d');
      if (!btx) return bitmap;
      btx.clearRect(0, 0, bitmap.width, bitmap.height);
      btx.font = `${fontSize * dpr}px ${family}`;
      btx.textBaseline = 'top';
      btx.fillStyle = 'rgba(255,255,255,0.84)';
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        btx.fillText(p.ch, p.localX * dpr, p.localY * dpr);
      }
      settled = bitmap;
      settledKey = key;
      return bitmap;
    };

    const draw = () => {
      if (canvas.clientWidth < 2 || canvas.clientHeight < 2) return;
      const dpr = fit();
      const rect = anchorRef.current?.getBoundingClientRect();
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (progress >= 1) {
        if (!rect || rect.width < 2 || rect.height < 2) return;
        const bitmap = portraitBitmap(dpr);
        ctx.drawImage(
          bitmap,
          rect.left * dpr,
          rect.top * dpr,
          rect.width * dpr,
          rect.height * dpr
        );
        return;
      }

      const scrollX = window.scrollX;
      const scrollY = window.scrollY;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;
      const scale = 1 + (1 - progress) * 1.2;
      ctx.font = `${fontSize * scale * dpr}px ${family}`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#ffffff';

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const local =
          progress <= 0
            ? 0
            : (progress - p.delay * STAGGER) / (1 - STAGGER);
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
        }
        ctx.globalAlpha = alpha;
        ctx.fillText(p.ch, x * dpr, y * dpr);
      }
      ctx.globalAlpha = 1;
    };

    const start = () => {
      if (reduce || running || progress >= 1) {
        draw();
        return;
      }
      running = true;
      const t0 = performance.now();
      const tick = (now: number) => {
        progress = Math.min(1, (now - t0) / ASSEMBLE_MS);
        draw();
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
      settled = null;
      settledKey = '';
      draw();
    };

    const onScroll = () => {
      if (!running && progress < 1 && (activeRef.current || portraitFits()))
        start();
      draw();
    };

    const trigger = ScrollTrigger.create({
      trigger: anchorRef.current ?? canvas,
      start: 'top bottom',
      end: 'bottom top',
      onUpdate: () => {
        if (progress >= 1 || running) draw();
      },
      onLeave: release,
      onLeaveBack: release,
    });

    kickRef.current = start;

    if (reduce) draw();
    else if (activeRef.current || portraitFits()) start();
    else draw();

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', draw);
    window.__lenis?.on('scroll', onScroll);
    trigger.refresh();

    return () => {
      running = false;
      kickRef.current = null;
      cancelAnimationFrame(raf);
      trigger.kill();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', draw);
      window.__lenis?.off('scroll', onScroll);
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
