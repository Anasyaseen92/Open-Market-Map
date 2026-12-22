import type { MarketMap, Theme } from "../types.js";
import { layoutPoster, POSTER, type CategoryBox, type ChipBox } from "./layout.js";

/**
 * Poster palette. Deliberately neutral: white cards, hairline borders, one green accent for the
 * category numbers. Identity is carried by the category name and number, never by colour alone.
 */
export const THEMES: Record<
  Theme,
  {
    bg: string;
    text: string;
    muted: string;
    faint: string;
    card: string;
    cardHead: string;
    border: string;
    tile: string;
    tileBorder: string;
    mono: string;
    monoText: string;
    accent: string;
    accentSoft: string;
    good: string;
  }
> = {
  light: {
    bg: "#FFFFFF",
    text: "#111418",
    muted: "#5B6472",
    faint: "#8A929E",
    card: "#FFFFFF",
    cardHead: "#F7F8FA",
    border: "#E3E6EB",
    tile: "#FFFFFF",
    tileBorder: "#E3E6EB",
    mono: "#F1F3F6",
    monoText: "#4A5361",
    accent: "#0F7A52",
    accentSoft: "#EDF6F1",
    good: "#12A150",
  },
  dark: {
    bg: "#0E1014",
    text: "#F2F4F7",
    muted: "#A3ABB8",
    faint: "#7A8290",
    card: "#15181E",
    cardHead: "#1B1F26",
    border: "#2A2F38",
    tile: "#1B1F26",
    tileBorder: "#2D333D",
    mono: "#252A33",
    monoText: "#C9CFD8",
    accent: "#6FC3A0",
    accentSoft: "#16352A",
    good: "#3CCB7F",
  },
};

export const FONT = "Inter, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif";

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Rough text width for a sans-serif face; good enough to truncate names. */
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of s) {
    if ("il.,:;|!'`".includes(ch)) w += 0.28;
    else if ("mwMW@".includes(ch)) w += 0.86;
    else if (ch === " ") w += 0.3;
    else if (ch >= "A" && ch <= "Z") w += 0.66;
    else w += 0.55;
  }
  return w * size * (bold ? 1.06 : 1);
}

export function fitText(s: string, size: number, maxW: number, bold = false): string {
  if (textWidth(s, size, bold) <= maxW) return s;
  let out = s;
  while (out.length > 1 && textWidth(out + "…", size, bold) > maxW) out = out.slice(0, -1);
  return out.trimEnd() + "…";
}

export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

export const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso.slice(0, 10)
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

const f1 = (n: number) => n.toFixed(1);

export function renderSvg(m: MarketMap): string {
  const t = THEMES[m.theme] ?? THEMES.light;
  const { boxes, fontSize } = layoutPoster(m.categories);
  const total = m.categories.reduce((n, c) => n + c.companies.length, 0);
  const catCount = m.categories.filter((c) => c.companies.length).length;
  const W = POSTER.width;
  const H = POSTER.height;
  const L = POSTER.margin;
  const R = W - POSTER.margin;
  const dateLabel = m.refreshedAt ? `Refreshed ${fmtDate(m.refreshedAt)}` : `Generated ${fmtDate(m.generatedAt)}`;
  const out: string[] = [];

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}">`,
    `<rect width="${W}" height="${H}" fill="${t.bg}"/>`,
    // Title block
    `<text x="${L}" y="58" font-size="13" font-weight="600" letter-spacing="1.6" fill="${t.accent}">MARKET MAP</text>`,
    `<text x="${L}" y="104" font-size="40" font-weight="600" letter-spacing="-0.6" fill="${t.text}">${esc(fitText(m.query || m.title, 40, W - 2 * L - 520, true))}</text>`,
  );
  // Summary stats, top right: three figures a reader takes in at a glance.
  const stats: [string, string][] = [
    [String(total), "companies"],
    [String(catCount), "categories"],
    [dateLabel.split(" ").slice(1).join(" "), dateLabel.split(" ")[0].toLowerCase()],
  ];
  let sx = R;
  for (const [value, label] of [...stats].reverse()) {
    const w = Math.max(textWidth(value, 26, true), textWidth(label, 13)) + 4;
    out.push(
      `<text x="${f1(sx)}" y="88" font-size="26" font-weight="600" text-anchor="end" fill="${t.text}">${esc(value)}</text>`,
      `<text x="${f1(sx)}" y="108" font-size="13" text-anchor="end" fill="${t.muted}">${esc(label)}</text>`,
    );
    sx -= w + 36;
  }
  out.push(`<line x1="${L}" y1="132" x2="${R}" y2="132" stroke="${t.border}"/>`);

  for (const b of boxes) out.push(renderCard(b, fontSize, t));

  // Footer: legend on the left, provenance on the right.
  const fy = H - 22;
  out.push(`<line x1="${L}" y1="${H - POSTER.footerH + 12}" x2="${R}" y2="${H - POSTER.footerH + 12}" stroke="${t.border}"/>`);
  let lx = L;
  const legend = (svg: string, label: string) => {
    out.push(svg, `<text x="${lx + 22}" y="${fy}" font-size="13" fill="${t.muted}">${label}</text>`);
    lx += 22 + textWidth(label, 13) + 26;
  };
  legend(`<rect x="${lx}" y="${fy - 11}" width="16" height="13" rx="3" fill="${t.tile}" stroke="${t.faint}"/>`, "Company");
  legend(`<rect x="${lx}" y="${fy - 11}" width="16" height="13" rx="3" fill="none" stroke="${t.faint}" stroke-dasharray="3 2"/>`, "Low-confidence placement");
  legend(`<circle cx="${lx + 8}" cy="${fy - 4.5}" r="4" fill="${t.good}"/>`, "Open source");
  legend(`<rect x="${lx}" y="${fy - 11}" width="16" height="13" rx="3" fill="${t.tile}" stroke="${t.faint}" opacity="0.4"/>`, "Site could not be read");
  out.push(
    `<text x="${R}" y="${fy}" font-size="13" text-anchor="end" fill="${t.faint}">Sourced from the live web · every fact linked in companies.csv · Open Market Map</text>`,
    `</svg>`,
  );
  return out.filter(Boolean).join("\n");
}

function renderCard(b: CategoryBox, fontSize: number, t: (typeof THEMES)["light"]): string {
  const out: string[] = [];
  const { x, y, w, h } = b;
  const r = 12;
  const hh = b.headerH;
  const num = String(b.index + 1).padStart(2, "0");
  const count = b.category.companies.length;
  // Narrow cards show just the number so the category name keeps its room.
  const longCount = `${count} ${count === 1 ? "company" : "companies"}`;
  const countLabel = w - 50 - textWidth(longCount, 13) - 28 < 150 ? String(count) : longCount;
  const countW = textWidth(countLabel, 13) + 4;
  out.push(
    `<g>`,
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${t.card}" stroke="${t.border}"/>`,
    // Header strip with rounded top corners only.
    `<path d="M${x + 0.5} ${y + hh} V${y + r} a${r - 0.5} ${r - 0.5} 0 0 1 ${r - 0.5} ${-(r - 0.5)} H${x + w - r} a${r - 0.5} ${r - 0.5} 0 0 1 ${r - 0.5} ${r - 0.5} V${y + hh} Z" fill="${t.cardHead}"/>`,
    `<line x1="${x}" y1="${y + hh}" x2="${x + w}" y2="${y + hh}" stroke="${t.border}"/>`,
    `<rect x="${x + 12}" y="${y + hh / 2 - 10}" width="28" height="20" rx="5" fill="${t.accentSoft}"/>`,
    `<text x="${x + 26}" y="${y + hh / 2 + 4.5}" font-size="12" font-weight="700" text-anchor="middle" fill="${t.accent}">${num}</text>`,
    `<text x="${x + 50}" y="${y + hh / 2 + 5.5}" font-size="15.5" font-weight="600" fill="${t.text}">${esc(fitText(b.category.name, 15.5, w - 50 - countW - 24, true))}</text>`,
    `<text x="${x + w - 14}" y="${y + hh / 2 + 4.5}" font-size="13" text-anchor="end" fill="${t.muted}">${countLabel}</text>`,
  );
  if (count === 0) {
    out.push(`<text x="${x + 16}" y="${y + hh + 28}" font-size="${fontSize}" font-style="italic" fill="${t.muted}">No companies found: a possible gap in the market</text>`);
  }
  for (const c of b.chips) out.push(renderTile(c, fontSize, t));
  if (b.more && b.hidden > 0) {
    const m = b.more;
    out.push(
      `<rect x="${f1(m.x)}" y="${f1(m.y)}" width="${f1(m.w)}" height="${m.h}" rx="8" fill="none" stroke="${t.border}" stroke-dasharray="4 3"/>`,
      `<text x="${f1(m.x + m.w / 2)}" y="${f1(m.y + m.h / 2 + fontSize * 0.36)}" font-size="${fontSize}" font-weight="600" text-anchor="middle" fill="${t.muted}">+${b.hidden} more</text>`,
    );
  }
  out.push(`</g>`);
  return out.join("\n");
}

/** Greedy word wrap using the width estimate; the last line gets an ellipsis if text remains. */
function wrap(text: string, size: number, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  let i = 0;
  for (; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (textWidth(next, size) <= maxW) cur = next;
    else {
      if (cur) lines.push(cur);
      if (lines.length === maxLines) break;
      cur = words[i];
    }
  }
  if (lines.length < maxLines && cur) {
    lines.push(cur);
    i = words.length;
  }
  if (i < words.length && lines.length) lines[lines.length - 1] = fitText(`${lines[lines.length - 1]} ${words.slice(i).join(" ")}`, size, maxW);
  return lines.slice(0, maxLines);
}

function renderTile(c: ChipBox, fontSize: number, t: (typeof THEMES)["light"]): string {
  // Tall, wide tiles (sparse maps) become small cards with the company's description.
  if (c.h >= 84 && c.w >= 200 && c.company.description.value) return renderRichTile(c, fontSize, t);
  const co = c.company;
  const low = co.confidence < 0.6;
  const faded = co.unreadable || co.status === "missing";
  const oss = co.openSource.value === "yes" || co.pricing.value === "open-source";
  const rx = Math.min(8, Math.round(c.h / 3.5));
  // Monogram square when the tile is tall enough to hold one legibly.
  const showMono = c.h >= 22 && c.w >= 90;
  const ms = showMono ? Math.min(c.h - 10, 30) : 0;
  const tx = c.x + (showMono ? 6 + ms + 8 : 10);
  const room = c.x + c.w - tx - (oss ? 16 : 8);
  // Two lines (name + domain) when there is height for both.
  const twoLine = c.h >= fontSize * 2.9;
  const small = Math.max(9, Math.round(fontSize * 0.8));
  const cy = c.y + c.h / 2;
  const out: string[] = [
    `<g${faded ? ' opacity="0.4"' : ""}>`,
    `<title>${esc(`${co.name} (${co.domain}): ${co.description.value}`)}</title>`,
    `<rect x="${f1(c.x)}" y="${f1(c.y)}" width="${f1(c.w)}" height="${f1(c.h)}" rx="${rx}" fill="${t.tile}" stroke="${low ? t.faint : t.tileBorder}"${low ? ' stroke-dasharray="4 3"' : ""}/>`,
  ];
  if (showMono) {
    out.push(
      `<rect x="${f1(c.x + 6)}" y="${f1(cy - ms / 2)}" width="${ms}" height="${ms}" rx="${Math.round(ms / 4.5)}" fill="${t.mono}"/>`,
      `<text x="${f1(c.x + 6 + ms / 2)}" y="${f1(cy + ms * 0.15)}" font-size="${f1(ms * 0.4)}" font-weight="700" text-anchor="middle" fill="${t.monoText}">${esc(initials(co.name))}</text>`,
    );
  }
  if (twoLine) {
    out.push(
      `<text x="${f1(tx)}" y="${f1(cy - 2)}" font-size="${fontSize}" font-weight="600" fill="${t.text}">${esc(fitText(co.name, fontSize, room, true))}</text>`,
      `<text x="${f1(tx)}" y="${f1(cy + small + 2)}" font-size="${small}" fill="${t.faint}">${esc(fitText(co.domain, small, room))}</text>`,
    );
  } else {
    out.push(`<text x="${f1(tx)}" y="${f1(cy + fontSize * 0.36)}" font-size="${fontSize}" font-weight="600" fill="${t.text}">${esc(fitText(co.name, fontSize, room, true))}</text>`);
  }
  if (oss) out.push(`<circle cx="${f1(c.x + c.w - 9)}" cy="${f1(c.y + 9)}" r="3.5" fill="${t.good}"/>`);
  out.push(`</g>`);
  return out.join("\n");
}

function renderRichTile(c: ChipBox, fontSize: number, t: (typeof THEMES)["light"]): string {
  const co = c.company;
  const low = co.confidence < 0.6;
  const faded = co.unreadable || co.status === "missing";
  const oss = co.openSource.value === "yes" || co.pricing.value === "open-source";
  const pad = 14;
  const ms = 34;
  const nameSize = Math.max(14, fontSize + 1);
  const small = Math.max(11, Math.round(fontSize * 0.82));
  const descSize = Math.max(11.5, Math.round(fontSize * 0.86 * 2) / 2);
  const lineH = descSize * 1.45;
  const tx = c.x + pad + ms + 10;
  const room = c.x + c.w - tx - pad - (oss ? 10 : 0);
  const descTop = c.y + pad + ms + 12;
  const maxLines = Math.max(0, Math.floor((c.y + c.h - pad - descTop + lineH * 0.25) / lineH));
  const lines = maxLines ? wrap(co.description.value, descSize, c.w - 2 * pad, maxLines) : [];
  const out: string[] = [
    `<g${faded ? ' opacity="0.4"' : ""}>`,
    `<title>${esc(`${co.name} (${co.domain}): ${co.description.value}`)}</title>`,
    `<rect x="${f1(c.x)}" y="${f1(c.y)}" width="${f1(c.w)}" height="${f1(c.h)}" rx="10" fill="${t.tile}" stroke="${low ? t.faint : t.tileBorder}"${low ? ' stroke-dasharray="4 3"' : ""}/>`,
    `<rect x="${f1(c.x + pad)}" y="${f1(c.y + pad)}" width="${ms}" height="${ms}" rx="8" fill="${t.mono}"/>`,
    `<text x="${f1(c.x + pad + ms / 2)}" y="${f1(c.y + pad + ms / 2 + 4.5)}" font-size="13" font-weight="700" text-anchor="middle" fill="${t.monoText}">${esc(initials(co.name))}</text>`,
    `<text x="${f1(tx)}" y="${f1(c.y + pad + 14)}" font-size="${nameSize}" font-weight="600" fill="${t.text}">${esc(fitText(co.name, nameSize, room, true))}</text>`,
    `<text x="${f1(tx)}" y="${f1(c.y + pad + 14 + small + 5)}" font-size="${small}" fill="${t.faint}">${esc(fitText(co.domain, small, room))}</text>`,
    ...lines.map(
      (l, i) => `<text x="${f1(c.x + pad)}" y="${f1(descTop + descSize + i * lineH)}" font-size="${descSize}" fill="${t.muted}">${esc(l)}</text>`,
    ),
  ];
  if (oss) out.push(`<circle cx="${f1(c.x + c.w - 12)}" cy="${f1(c.y + 12)}" r="4" fill="${t.good}"/>`);
  out.push(`</g>`);
  return out.join("\n");
}
