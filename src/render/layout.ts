import type { Category, Company } from "../types.js";

/** Poster geometry. headerH is the title block above the grid; footerH the source line below it. */
export const POSTER = { width: 1600, height: 900, margin: 48, headerH: 158, footerH: 56, gap: 16 };

/** Height of each category card's header strip, and inner padding. */
export const CARD = { headerH: 40, pad: 12, gap: 8 };

export interface ChipBox {
  company: Company;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CategoryBox {
  category: Category;
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  headerH: number;
  chips: ChipBox[];
  /** Companies that did not fit (shown as "+N more"). */
  hidden: number;
  /** Where to draw "+N more" when companies overflow. */
  more?: { x: number; y: number; w: number; h: number };
}

export interface Layout {
  boxes: CategoryBox[];
  /** Base tile height the scale was chosen at (tiles may be taller to fill their card). */
  chipH: number;
  fontSize: number;
}

/** Base tile heights to try, largest first. Font size follows the base height. */
const SCALES = [36, 32, 29, 26, 23, 21, 19, 17, 15, 13];
/** Tiles hold a monogram plus the name, so they need more width than height. */
const TILE_RATIO = 5.4;
const weightOf = (c: Category) => Math.max(c.companies.length, 3);
const fontFor = (chipH: number) => Math.max(10, Math.round(chipH * 0.42));

/** Splits categories (already sorted) into `rows` consecutive groups with balanced weight. */
function partition(cats: Category[], rows: number): Category[][] {
  const total = cats.reduce((n, c) => n + weightOf(c), 0);
  const target = total / rows;
  const out: Category[][] = [];
  let cur: Category[] = [];
  let cum = 0;
  cats.forEach((c, i) => {
    cur.push(c);
    cum += weightOf(c);
    const rowsLeft = rows - out.length - 1;
    const catsLeft = cats.length - i - 1;
    if (rowsLeft > 0 && (cum >= target * (out.length + 1) || catsLeft === rowsLeft)) {
      out.push(cur);
      cur = [];
    }
  });
  if (cur.length) out.push(cur);
  return out;
}

interface Trial {
  rows: Category[][];
  chipH: number;
  rowHeights: number[];
  fits: boolean;
  slack: number;
}

const colsFor = (boxW: number, chipH: number) =>
  Math.max(1, Math.floor((boxW - 2 * CARD.pad + CARD.gap) / (chipH * TILE_RATIO + CARD.gap)));

function tryLayout(rows: Category[][], chipH: number, areaW: number, areaH: number): Trial {
  const rowHeights = rows.map((row) => {
    const sumW = row.reduce((n, c) => n + weightOf(c), 0);
    const usable = areaW - POSTER.gap * (row.length - 1);
    return Math.max(
      ...row.map((c) => {
        const boxW = (usable * weightOf(c)) / sumW;
        const lines = Math.max(1, Math.ceil(c.companies.length / colsFor(boxW, chipH)));
        return CARD.headerH + CARD.pad + lines * (chipH + CARD.gap) - CARD.gap + CARD.pad;
      }),
    );
  });
  const used = rowHeights.reduce((a, b) => a + b, 0) + POSTER.gap * (rows.length - 1);
  return { rows, chipH, rowHeights, fits: used <= areaH, slack: areaH - used };
}

export function layoutPoster(categories: Category[]): Layout {
  const cats = [...categories].sort((a, b) => b.companies.length - a.companies.length);
  const areaW = POSTER.width - 2 * POSTER.margin;
  const areaH = POSTER.height - POSTER.headerH - POSTER.footerH;
  if (cats.length === 0) return { boxes: [], chipH: 24, fontSize: 12 };

  // The largest scale at which some row arrangement fits. Among those, prefer a grid-like
  // arrangement (about 2-3 cards per row) over long single-card strips, then the fullest one.
  const targetRows = Math.min(5, Math.max(1, Math.round(cats.length / 2.6)));
  let best: Trial | undefined;
  for (const chipH of SCALES) {
    let bestAtScale: Trial | undefined;
    for (let r = 1; r <= Math.min(5, cats.length); r++) {
      const t = tryLayout(partition(cats, r), chipH, areaW, areaH);
      if (!t.fits) continue;
      const better =
        !bestAtScale ||
        Math.abs(r - targetRows) < Math.abs(bestAtScale.rows.length - targetRows) ||
        (Math.abs(r - targetRows) === Math.abs(bestAtScale.rows.length - targetRows) && t.slack < bestAtScale.slack);
      if (better) bestAtScale = t;
    }
    if (bestAtScale) {
      best = bestAtScale;
      break;
    }
  }
  // Nothing fits at the smallest scale: use it anyway and hide overflow behind "+N more".
  if (!best) {
    const chipH = SCALES[SCALES.length - 1];
    const trials = [1, 2, 3, 4, 5].filter((r) => r <= cats.length).map((r) => tryLayout(partition(cats, r), chipH, areaW, areaH));
    best = trials.sort((a, b) => b.slack - a.slack)[0];
  }

  // Rows share the area in proportion to their content, so the grid fills the poster.
  const sumRows = best.rowHeights.reduce((a, b) => a + b, 0);
  const scale = (areaH - POSTER.gap * (best.rows.length - 1)) / sumRows;
  const rowHeights = best.rowHeights.map((h) => Math.floor(h * scale));

  const chipH = best.chipH;
  // Plan every card first, then give all tiles one height: the tallest that every card can hold.
  // One tile size across the poster keeps the grid consistent; sparse maps get tall tiles with room
  // for a description.
  const MAX_TILE_H = 132;
  type Plan = { c: Category; x: number; y: number; w: number; h: number; cols: number; chipW: number; shown: Company[]; overflow: boolean; lines: number; inner: number };
  const plans: Plan[] = [];
  let y = POSTER.headerH;
  best.rows.forEach((row, ri) => {
    const h = rowHeights[ri];
    const sumW = row.reduce((n, c) => n + weightOf(c), 0);
    const usable = areaW - POSTER.gap * (row.length - 1);
    let x = POSTER.margin;
    row.forEach((c, ci) => {
      const w = ci === row.length - 1 ? POSTER.margin + areaW - x : Math.floor((usable * weightOf(c)) / sumW);
      const cols = colsFor(w, chipH);
      const chipW = (w - 2 * CARD.pad - (cols - 1) * CARD.gap) / cols;
      const inner = h - CARD.headerH - 2 * CARD.pad;
      const maxLines = Math.max(1, Math.floor((inner + CARD.gap) / (chipH + CARD.gap)));
      const capacity = cols * maxLines;
      const overflow = c.companies.length > capacity;
      const shown = overflow ? c.companies.slice(0, capacity - 1) : c.companies;
      const slots = shown.length + (overflow ? 1 : 0);
      plans.push({ c, x, y, w, h, cols, chipW, shown, overflow, lines: Math.max(1, Math.ceil(slots / cols)), inner });
      x += w + POSTER.gap;
    });
    y += h + POSTER.gap;
  });

  const fitH = (p: Plan) => Math.floor((p.inner - (p.lines - 1) * CARD.gap) / p.lines);
  const tileH = Math.max(Math.min(chipH, ...plans.map((p) => p.inner)), Math.min(MAX_TILE_H, ...plans.map(fitH)));
  const boxes: CategoryBox[] = plans.map((p, index) => {
    const top = p.y + CARD.headerH + CARD.pad;
    const h = Math.min(tileH, fitH(p)); // never taller than this card can hold
    const at = (i: number) => ({ x: p.x + CARD.pad + (i % p.cols) * (p.chipW + CARD.gap), y: top + Math.floor(i / p.cols) * (h + CARD.gap) });
    const chips: ChipBox[] = p.shown.map((company, i) => ({ company, ...at(i), w: p.chipW, h }));
    const more = p.overflow ? { ...at(p.shown.length), w: p.chipW, h } : undefined;
    return { category: p.c, index, x: p.x, y: p.y, w: p.w, h: p.h, headerH: CARD.headerH, chips, hidden: p.c.companies.length - p.shown.length, more };
  });
  return { boxes, chipH, fontSize: fontFor(chipH) };
}
