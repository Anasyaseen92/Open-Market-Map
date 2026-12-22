// The map drawn as an atlas plate: the biggest categories side by side, each with its first companies as cards.
// Used on the app's home page and on the landing page. No DOM access at import time, so the site build can read HUES too.

/** One clear colour per category, only ever shown small or as a faint tint. Used for that category everywhere: map, table, details, charts. */
export const HUES = ["#16794f", "#2b62c4", "#0d7680", "#7650b8", "#a8620e", "#bd3d6a", "#4a63c9", "#55761c", "#b04a33", "#39708f", "#8b4aa0", "#2a7a68"];
export const hue = (i) => HUES[((i % HUES.length) + HUES.length) % HUES.length];

const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";
const GAP = 8;
const STAY = 9000;
const TILE = { h: 46, max: 56, gap: 6, col: 164 };

const PRICE = { free: "Free", freemium: "Free plan", paid: "Paid", "usage-based": "Pay as you go", "contact-sales": "Contact sales", "open-source": "Open source" };
/** The one line under a company's name: what is known about it, never a guess. */
export function factLine(co) {
  const facts = [co.open_source === "yes" && "Open source", PRICE[co.pricing]].filter(Boolean);
  if (facts.length) return [...new Set(facts)].join(", ");
  const who = String(co.audience ?? "").trim();
  if (who && !/^(unknown|not stated|n\/a|none)$/i.test(who)) return who[0].toUpperCase() + who.slice(1);
  return co.domain && co.domain !== co.name ? co.domain : "";
}
export const letter = (name) => (String(name).match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

/** An even grid: every edge lines up. */
function arrange(items, W, H) {
  const cols = W < 480 ? 1 : W < 900 ? 2 : 3;
  const rows = H < 400 ? 1 : W >= 480 && H < 580 ? 2 : 3;
  const w = (W - GAP * (cols - 1)) / cols;
  const h = (H - GAP * (rows - 1)) / rows;
  return items.slice(0, cols * rows).map((c, i) => ({ ...c, x: (i % cols) * (w + GAP), y: Math.floor(i / cols) * (h + GAP), w, h }));
}

const make = (cls, text) => {
  const e = document.createElement("span");
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function draw(stage, categories) {
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  const items = categories
    .map((c, i) => ({ name: c.name, companies: [...new Map(c.companies.map((co) => [co.name, co])).values()], hue: hue(i) }))
    .filter((c) => c.companies.length)
    .sort((a, b) => b.companies.length - a.companies.length);
  const lands = make("atlas-lands");
  const cells = make("atlas-cells");
  arrange(items, W, H).forEach((c) => {
    const box = `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;--hue:${c.hue}`;
    const land = make("atlas-land");
    land.style.cssText = box;
    lands.append(land);

    const cell = make("atlas-cell");
    cell.style.cssText = box;
    const head = make("atlas-head");
    head.append(make("atlas-title", c.name), make("atlas-count", c.companies.length));
    const pad = 24;
    const headH = 32;
    const cols = Math.max(1, Math.floor((c.w - pad + TILE.gap) / (TILE.col + TILE.gap)));
    const space = c.h - pad - headH + TILE.gap;
    const rows = Math.max(1, Math.floor(space / (TILE.h + TILE.gap)));
    const used = Math.ceil(Math.min(c.companies.length, cols * rows) / cols);
    const names = make("atlas-names");
    // Cards share the height that is left, so a territory looks full rather than half empty.
    names.style.gridAutoRows = `${Math.min(TILE.max, Math.floor(space / used) - TILE.gap)}px`;
    names.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    // The number beside the category name is the full count; the map itself shows the rest.
    for (const co of c.companies.slice(0, cols * rows)) {
      const tile = make("atlas-name");
      const text = make("atlas-text");
      text.append(make("atlas-label", co.name), make("atlas-fact", factLine(co)));
      tile.append(make("atlas-mark", letter(co.name)), text);
      names.append(tile);
    }
    cell.append(head, names);
    cells.append(cell);
  });
  stage.replaceChildren(lands, cells);
}

/** What the product does, in one move: names appear unsorted, then each one travels to its own territory. */
function sortIn(stage) {
  const names = [...stage.querySelectorAll(".atlas-name")];
  const at = names.map((n) => n.getBoundingClientRect());
  names.forEach((n, i) => {
    // A fixed shuffle: every name starts in some other name's place, so nothing starts off the plate.
    const from = at[(i * 7 + 5) % at.length];
    const away = `translate(${from.left - at[i].left}px, ${from.top - at[i].top}px)`;
    n.animate(
      [
        { transform: away, opacity: 0, easing: "ease-out" },
        { transform: away, opacity: 1, offset: 0.2 },
        { transform: away, opacity: 1, offset: 0.4, easing: EASE },
        { transform: "none", opacity: 1 },
      ],
      { duration: 1500, delay: i * 8, fill: "backwards" },
    );
  });
  stage.querySelectorAll(".atlas-land").forEach((l, i) =>
    l.animate([{ opacity: 0, transform: "scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: 600, delay: 620 + i * 60, easing: EASE, fill: "backwards" }),
  );
  stage.querySelectorAll(".atlas-head").forEach((h, i) => h.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 820 + i * 40, easing: "ease-out", fill: "backwards" }));
}

/**
 * Shows maps one after another in `stage` until paused.
 * It waits while the pointer or focus is on it, and never moves when the visitor prefers reduced motion.
 */
export function createAtlas(stage, { count, load, onShow = () => {}, onPlaying = () => {} }) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let current = null;
  let drawn = 0;
  let timer = null;
  let turn = 0;
  let playing = false; // not paused by the visitor
  let auto = true; // moves on by itself until the visitor picks a map or starts typing
  let intro = true;

  const paint = (animate) => {
    if (!current || !stage.clientWidth || !stage.clientHeight) return;
    drawn = stage.clientWidth;
    draw(stage, current);
    if (animate && !still.matches) sortIn(stage);
  };
  // Also covers a stage that was hidden when its data arrived.
  const watch = new ResizeObserver(() => {
    if (stage.clientWidth === drawn) return;
    paint(intro);
    intro = false;
  });

  const queue = () => {
    clearTimeout(timer);
    if (playing && auto && count > 1) timer = setTimeout(next, STAY);
  };
  const setPlaying = (on) => {
    playing = on && !still.matches;
    onPlaying(playing);
    queue();
  };
  async function next() {
    if (!stage.isConnected) return;
    if (document.hidden || !stage.clientWidth || stage.parentElement.matches(":hover, :focus-within")) return void (timer = setTimeout(next, 1500));
    await show((index + 1) % count);
    queue();
  }
  async function show(i) {
    const mine = ++turn;
    const data = await load(i);
    if (mine !== turn || !data) return;
    if (current && !still.matches && stage.clientWidth) {
      await stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-out" }).finished.catch(() => {});
      if (mine !== turn) return;
    }
    index = i;
    current = data;
    onShow(i);
    if (stage.clientWidth) {
      paint(true);
      intro = false;
    }
  }
  watch.observe(stage);
  show(0).then(() => setPlaying(true));
  return {
    show: (i) => ((auto = false), queue(), show(i)),
    toggle: () => ((auto = true), setPlaying(!playing)),
    /** Stay on this map: something else on the page needs attention. */
    hold: () => ((auto = false), queue()),
    destroy: () => (turn++, clearTimeout(timer), watch.disconnect()),
  };
}
