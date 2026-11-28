'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import {
  layoutNextLine,
  prepareWithSegments,
  type LayoutCursor,
  type PreparedTextWithSegments,
} from '@chenglou/pretext';
import { about } from '@/data/portfolio';
import { useScroll } from '@/context/ScrollContext';
import Parallax from '@/components/Parallax';
import AsciiPortrait from '@/components/pages/AsciiPortrait';
import asciiArtRaw from '../../public/ascii-art.txt';

/** Matches PAGE_HEIGHTS_VH: Hero, Experience, Projects, Skills, Community, About. */
const ABOUT_PAGE_INDEX = 5;

const TYPE_SHADOW =
  '[text-shadow:0_0_14px_rgba(0,0,0,1),0_1px_3px_rgba(0,0,0,0.95)]';
const BODY = `text-base md:text-lg text-white/90 ${TYPE_SHADOW}`;

/** Gap between a bio line and the first glyph of the ASCII portrait. */
const GUTTER = 32;

const ASCII_ROWS = asciiArtRaw
  .replace(/\r\n/g, '\n')
  .replace(/\n$/, '')
  .split('\n');
const ASCII_COLS = ASCII_ROWS.reduce((max, row) => Math.max(max, row.length), 0);
/** First glyph column per row. `ASCII_COLS` means the row is blank. */
const ASCII_LEFT = ASCII_ROWS.map((row) => {
  const ink = row.search(/\S/);
  return ink === -1 ? ASCII_COLS : ink;
});
const ASCII = ASCII_ROWS.join('\n');

type Box = { left: number; top: number; width: number; height: number };
type PlacedLine = { text: string; top: number; width: number };

type AboutLayout = {
  lines: PlacedLine[];
  /** Pretext lines of the ASCII portrait, tops relative to the art box. */
  artLines: PlacedLine[];
  artFontSize: number;
  art: Box;
  highlightsTop: number;
  highlightsWidth: number;
  height: number;
};

/**
 * Stage x of the portrait's leftmost glyph at `y`.
 * `null` when that row is blank or `y` is outside the art.
 */
function artEdge(box: Box, y: number): number | null {
  if (box.height <= 0 || y < box.top || y >= box.top + box.height) return null;
  const row = Math.min(
    ASCII_ROWS.length - 1,
    Math.floor(((y - box.top) / box.height) * ASCII_ROWS.length)
  );
  const col = ASCII_LEFT[row];
  if (col >= ASCII_COLS) return null;
  return box.left + (col / ASCII_COLS) * box.width;
}

/** Narrowest width that keeps the whole line clear of the portrait's glyphs. */
function lineWidth(
  stageW: number,
  box: Box,
  top: number,
  lineHeight: number
): number {
  let width = stageW;
  for (const y of [top + 1, top + lineHeight / 2, top + lineHeight - 1]) {
    const edge = artEdge(box, y);
    if (edge !== null) width = Math.min(width, edge - GUTTER);
  }
  return Math.max(64, width);
}

function placeLines(
  prepared: PreparedTextWithSegments,
  stageW: number,
  box: Box,
  lineHeight: number,
  startTop: number
): { lines: PlacedLine[]; bottom: number } {
  const lines: PlacedLine[] = [];
  let cursor: LayoutCursor | undefined;
  let top = startTop;

  for (let i = 0; i < 80; i++) {
    const maxWidth = lineWidth(stageW, box, top, lineHeight);
    const line = layoutNextLine(prepared, maxWidth, cursor);
    if (!line) break;
    if (
      cursor &&
      line.end.segmentIndex === cursor.segmentIndex &&
      line.end.graphemeIndex === cursor.graphemeIndex
    ) {
      break;
    }
    lines.push({ text: line.text, top, width: Math.round(maxWidth) });
    cursor = line.end;
    top += lineHeight;
  }

  return { lines, bottom: top };
}

/** Height / width of the portrait when each row is one font-size tall. */
function artAspect(charRatio: number): number {
  return ASCII_ROWS.length / (ASCII_COLS * charRatio);
}

function artBox(
  stageW: number,
  maxH: number,
  charRatio: number,
  stacked: boolean
): { box: Box; fontSize: number } {
  const aspect = artAspect(charRatio);
  let width = stacked
    ? stageW
    : Math.min(stageW * 0.52, Math.max(160, stageW - GUTTER - 240));
  let height = width * aspect;
  const cap = stacked ? maxH * 0.62 : maxH;
  if (height > cap) {
    height = cap;
    width = height / aspect;
  }
  width = Math.round(width);
  height = Math.round(width * aspect);
  return {
    box: {
      left: Math.round(stageW - width),
      top: 0,
      width,
      height,
    },
    // One column of the mono face per character, line-height = font-size.
    fontSize: width / (ASCII_COLS * charRatio),
  };
}

function computeLayout(
  prepared: PreparedTextWithSegments,
  stageW: number,
  lineHeight: number,
  highlightsH: number,
  maxArtH: number,
  charRatio: number
): Omit<AboutLayout, 'artLines'> {
  const stacked = stageW < 680;
  const { box, fontSize } = artBox(stageW, maxArtH, charRatio, stacked);

  if (stacked) {
    const gap = Math.round(lineHeight * 0.9);
    const placed = placeLines(
      prepared,
      stageW,
      { left: 0, top: 0, width: 0, height: 0 },
      lineHeight,
      0
    );
    const highlightsTop = placed.bottom + gap;
    const artTop = highlightsTop + highlightsH + gap;
    return {
      lines: placed.lines,
      artFontSize: fontSize,
      art: {
        ...box,
        left: Math.round((stageW - box.width) / 2),
        top: artTop,
      },
      highlightsTop,
      highlightsWidth: stageW,
      height: artTop + box.height,
    };
  }

  // First pass measures the bio against the glyph contour, then a second
  // pass drops it so the paragraph sits on the portrait.
  const draft = placeLines(prepared, stageW, box, lineHeight, 0);
  const gap = Math.round(lineHeight * 0.85);
  const groupH = draft.bottom + gap + highlightsH;
  const offset = Math.max(0, Math.round((box.height - groupH) / 2));
  const placed =
    offset > 0
      ? placeLines(prepared, stageW, box, lineHeight, offset)
      : draft;

  const sideWidth = Math.max(0, box.left - GUTTER);
  let highlightsTop = placed.bottom + gap;
  let highlightsWidth = stageW;
  if (highlightsTop < box.height && sideWidth >= 240) {
    highlightsWidth = sideWidth;
  } else {
    highlightsTop = Math.max(placed.bottom, box.height) + gap;
    highlightsWidth = stageW;
  }

  return {
    lines: placed.lines,
    artFontSize: fontSize,
    art: box,
    highlightsTop,
    highlightsWidth,
    height: Math.max(box.height, highlightsTop + highlightsH),
  };
}

/**
 * Lay the portrait out with pretext, one source row per line. Falls back to
 * the file's own rows if a line's leading spaces don't survive measurement.
 */
function layoutArt(
  prepared: PreparedTextWithSegments,
  width: number,
  fontSize: number
): PlacedLine[] {
  const lines: PlacedLine[] = [];
  let cursor: LayoutCursor | undefined;
  let top = 0;
  const rowHeight = fontSize;

  for (let i = 0; i < ASCII_ROWS.length + 2; i++) {
    const line = layoutNextLine(prepared, width, cursor);
    if (!line) break;
    if (
      cursor &&
      line.end.segmentIndex === cursor.segmentIndex &&
      line.end.graphemeIndex === cursor.graphemeIndex
    ) {
      break;
    }
    lines.push({ text: line.text, top, width });
    cursor = line.end;
    top += rowHeight;
  }

  const intact =
    lines.length === ASCII_ROWS.length &&
    lines.every((line, index) => {
      const ink = line.text.search(/\S/);
      return (ink === -1 ? ASCII_COLS : ink) === ASCII_LEFT[index];
    });

  if (intact) return lines;
  return ASCII_ROWS.map((text, index) => ({
    text,
    top: index * rowHeight,
    width,
  }));
}

function sameLayout(a: AboutLayout | null, b: AboutLayout): boolean {
  if (!a || a.lines.length !== b.lines.length) return false;
  if (Math.abs(a.height - b.height) > 0.5) return false;
  if (Math.abs(a.highlightsTop - b.highlightsTop) > 0.5) return false;
  if (Math.abs(a.highlightsWidth - b.highlightsWidth) > 0.5) return false;
  if (Math.abs(a.art.left - b.art.left) > 0.5) return false;
  if (Math.abs(a.art.width - b.art.width) > 0.5) return false;
  if (Math.abs(a.artFontSize - b.artFontSize) > 0.05) return false;
  if (a.artLines.length !== b.artLines.length) return false;
  for (let i = 0; i < a.lines.length; i++) {
    if (a.lines[i].text !== b.lines[i].text) return false;
    if (Math.abs(a.lines[i].top - b.lines[i].top) > 0.5) return false;
    if (Math.abs(a.lines[i].width - b.lines[i].width) > 0.5) return false;
  }
  return true;
}

function Highlights({
  listRef,
  className,
  style,
}: {
  listRef: React.RefObject<HTMLUListElement | null>;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <ul ref={listRef} className={className} style={style}>
      {about.highlights.map((item) => (
        <li
          key={item}
          className={`flex items-center gap-2 whitespace-nowrap text-sm text-white/80 md:text-base ${TYPE_SHADOW}`}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" />
          {item}
        </li>
      ))}
    </ul>
  );
}

export default function About() {
  const { currentPage } = useScroll();
  const stageRef = useRef<HTMLDivElement>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const monoRef = useRef<HTMLSpanElement>(null);
  const highlightsRef = useRef<HTMLUListElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<AboutLayout | null>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const probe = probeRef.current;
    const mono = monoRef.current;
    const highlights = highlightsRef.current;
    if (!stage || !probe || !mono || !highlights) return;

    let cancelled = false;
    let prepared: PreparedTextWithSegments | null = null;
    let preparedKey = '';
    let artPrepared: PreparedTextWithSegments | null = null;
    let artKey = '';

    const run = () => {
      if (cancelled) return;
      const cs = getComputedStyle(probe);
      const fontSize = Number.parseFloat(cs.fontSize);
      if (!Number.isFinite(fontSize) || fontSize <= 0) return;
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const letterSpacing =
        cs.letterSpacing === 'normal' ? 0 : Number.parseFloat(cs.letterSpacing);
      // Looser than body copy so each line can take its own step along the
      // portrait contour instead of stacking into a flat block.
      const lineHeight = Math.round(fontSize * 1.8);
      const stageW = stage.clientWidth;
      if (stageW <= 0) return;

      const monoCs = getComputedStyle(mono);
      const charRatio = mono.getBoundingClientRect().width / 20;
      if (!Number.isFinite(charRatio) || charRatio <= 0) return;

      try {
        // Keep "e-commerce" and "scroll-driven" on one line. A normal hyphen
        // is a break opportunity, and Pretext will take it on a short measure.
        const bio = about.bio.replaceAll('-', '\u2011');
        const key = `${font}|${letterSpacing}|${bio}`;
        if (!prepared || preparedKey !== key) {
          prepared = prepareWithSegments(bio, font, {
            letterSpacing: Number.isFinite(letterSpacing) ? letterSpacing : 0,
          });
          preparedKey = key;
        }
        const placed = computeLayout(
          prepared,
          stageW,
          lineHeight,
          highlights.offsetHeight,
          window.innerHeight * 0.7,
          charRatio
        );
        const artFont = `normal 400 ${placed.artFontSize}px ${monoCs.fontFamily}`;
        const artCacheKey = `${artFont}|${placed.art.width}`;
        if (!artPrepared || artKey !== artCacheKey) {
          artPrepared = prepareWithSegments(ASCII, artFont, {
            whiteSpace: 'pre-wrap',
          });
          artKey = artCacheKey;
        }
        const next: AboutLayout = {
          ...placed,
          artLines: layoutArt(
            artPrepared,
            // A hair wider than the box so a full row stays one line and the
            // hard breaks in the file are the only breaks.
            placed.art.width + placed.artFontSize,
            placed.artFontSize
          ),
        };
        setLayout((prev) => (sameLayout(prev, next) ? prev : next));
      } catch {
        setLayout(null);
      }
    };

    let observer: ResizeObserver | undefined;
    const start = () => {
      if (cancelled) return;
      run();
      observer = new ResizeObserver(run);
      observer.observe(stage);
      observer.observe(highlights);
    };

    const cs = getComputedStyle(probe);
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const monoFont = `normal 400 20px ${getComputedStyle(mono).fontFamily}`;
    document.fonts
      .load(font)
      .then(() => document.fonts.load(monoFont))
      .then(() => document.fonts.ready)
      .then(start)
      .catch(start);

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, []);

  return (
    <section
      className="relative flex min-h-screen items-center px-6"
      aria-label="About"
    >
      <div className="mx-auto w-full max-w-5xl">
        <Parallax speed={0.35}>
          <h2
            className={`text-4xl font-bold tracking-tight text-white md:text-5xl ${TYPE_SHADOW}`}
          >
            About Me
          </h2>
        </Parallax>

        <Parallax speed={0.15}>
          <div
            ref={stageRef}
            className={
              layout
                ? 'relative mt-8'
                : 'relative mt-8 flex flex-col gap-8 md:flex-row md:items-center'
            }
            style={layout ? { height: layout.height } : undefined}
          >
            <span
              ref={probeRef}
              className={`${BODY} invisible absolute top-0 left-0 -z-10 whitespace-nowrap`}
              aria-hidden
            >
              Mg
            </span>
            <span
              ref={monoRef}
              className="font-mono invisible absolute top-0 left-0 -z-10"
              style={{ fontSize: 20 }}
              aria-hidden
            >
              0
            </span>

            <div
              ref={artRef}
              aria-hidden
              className={
                layout
                  ? 'absolute overflow-hidden'
                  : 'order-2 mx-auto max-h-[46vh] w-full shrink-0 overflow-hidden md:w-[min(48%,520px)]'
              }
              style={
                layout
                  ? {
                      left: layout.art.left,
                      top: layout.art.top,
                      width: layout.art.width,
                      height: layout.art.height,
                    }
                  : undefined
              }
            >
              {layout ? (
                <AsciiPortrait
                  anchorRef={artRef}
                  lines={layout.artLines}
                  columns={ASCII_COLS}
                  fontSize={layout.artFontSize}
                  width={layout.art.width}
                  height={layout.art.height}
                  active={currentPage === ABOUT_PAGE_INDEX}
                />
              ) : (
                <pre className="m-0 font-mono text-[3.5px] leading-none whitespace-pre text-white/80 md:text-[5px]">
                  {ASCII}
                </pre>
              )}
            </div>

            <div className={layout ? undefined : 'min-w-0 flex-1'}>
              {layout ? (
                <div aria-hidden>
                  {layout.lines.map((line, index) => (
                    <div
                      key={index}
                      className={`${BODY} absolute left-0 whitespace-nowrap`}
                      style={{ top: line.top, lineHeight: '1.15' }}
                    >
                      {line.text}
                    </div>
                  ))}
                </div>
              ) : (
                <p className={`${BODY} leading-relaxed`}>{about.bio}</p>
              )}

              {layout && <p className="sr-only">{about.bio}</p>}

              <Highlights
                listRef={highlightsRef}
                className={
                  layout
                    ? 'absolute flex flex-wrap gap-x-5 gap-y-2'
                    : 'mt-8 flex flex-wrap gap-x-5 gap-y-2'
                }
                style={
                  layout
                    ? {
                        top: layout.highlightsTop,
                        width: layout.highlightsWidth,
                      }
                    : undefined
                }
              />
            </div>
          </div>
        </Parallax>
      </div>
    </section>
  );
}
