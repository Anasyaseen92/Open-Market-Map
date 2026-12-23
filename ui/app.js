// Open Market Map UI: plain JS, no build step. Talks to the local server in src/server/server.ts.

import { createAtlas, factLine, hue, letter } from "./atlas.js";
import { createBackdrop } from "./backdrop.js";
import { arrive, grow, rearrange, slideLine } from "./motion.js";

// ---------------------------------------------------------------- helpers
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nf = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const plural = (n, one, many = `${one}s`) => `${nf.format(n)} ${n === 1 ? one : many}`;

function fmtDuration(ms) {
  if (ms === undefined || ms === null) return "–";
  if (ms < 100) return "<0.1s";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${(ms / 1000).toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function fmtAgo(iso) {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.round(diff / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "";
}
const isTyping = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

// ---------------------------------------------------------------- icons
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  sort: '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
  up: '<path d="m7 14 5-5 5 5"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  crowded: '<path d="M12 4 3 20h18L12 4zM12 10v4M12 17v.01"/>',
  thin: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="m8.2 13.2 7.6 4.1M15.8 6.7l-7.6 4.1"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  compare: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  folder: '<path d="M4 18V6a1 1 0 0 1 1-1h5l2 2.5h7a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
};
const icon = (name) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
function hydrateIcons(root = document) {
  for (const el of $$("[data-icon]:not([data-iconed])", root)) {
    el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
    el.dataset.iconed = "";
  }
}

// ---------------------------------------------------------------- constants
const STEPS = [
  { key: "discover", name: "Search", desc: "Find companies on the web" },
  { key: "filter", name: "Shortlist", desc: "Remove directories and duplicates" },
  { key: "read", name: "Read sites", desc: "Scrape homepages and key pages" },
  { key: "extract", name: "Extract", desc: "Pull out the facts with AI" },
  { key: "cluster", name: "Categorise", desc: "Group into categories" },
  { key: "render", name: "Render", desc: "Draw poster and reports" },
];
const PRICING = {
  free: "Free",
  freemium: "Freemium",
  paid: "Paid",
  "usage-based": "Usage-based",
  "contact-sales": "Contact sales",
  "open-source": "Open source",
  unknown: "Not stated",
};
const OSS = { yes: "Yes", partial: "Partly", no: "No", unknown: "Not stated" };
const LOW_CONF = 0.6;
const FILES = [
  ["map.png", "Poster", "PNG"],
  ["map.svg", "Poster", "SVG"],
  ["companies.csv", "Companies", "CSV"],
  ["map.yaml", "Editable map", "YAML"],
  ["gaps.md", "Gap report", "Markdown"],
  ["run.json", "Run report", "JSON"],
];

// ---------------------------------------------------------------- state
const state = {
  info: null,
  maps: [],
  jobs: [], // running/recent jobs from the server
  slug: null,
  data: null, // server copy {map, stats, run, gaps}
  draft: null, // edited copy of map (yaml shape)
  dirty: 0,
  tab: "map",
  sort: { key: null, dir: 1 },
  tags: [],
  job: null, // job followed on the home view
  homeMode: "map", // "map" | "check"
  checks: [], // saved company checks
  check: null, // the open check report
};

// ---------------------------------------------------------------- api
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `${res.status} ${res.statusText}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

// ---------------------------------------------------------------- toasts
function toast(message, { error = false, action, timeout } = {}) {
  const el = document.createElement("div");
  el.className = `toast${error ? " error" : ""}`;
  el.setAttribute("role", error ? "alert" : "status");
  el.innerHTML = `<span class="toast-icon">${icon(error ? "alert" : "check")}</span><span class="toast-msg"></span>`;
  $(".toast-msg", el).textContent = message;
  const close = () => {
    clearTimeout(timer);
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 160);
  };
  if (action) {
    const b = document.createElement("button");
    b.className = "btn btn-sm";
    b.type = "button";
    b.textContent = action.label;
    b.onclick = () => {
      action.run();
      close();
    };
    el.append(b);
  }
  const x = document.createElement("button");
  x.className = "toast-close";
  x.type = "button";
  x.setAttribute("aria-label", "Dismiss");
  x.innerHTML = icon("x");
  x.onclick = close;
  el.append(x);
  $("#toasts").append(el);
  // Keep at most three on screen; the oldest goes first.
  const all = $$(".toast:not(.leaving)", $("#toasts"));
  all.slice(0, Math.max(0, all.length - 3)).forEach((t) => t.remove());
  const timer = setTimeout(close, timeout ?? (error ? 9000 : action ? 7000 : 3500));
  return close;
}

// ---------------------------------------------------------------- dialog
function confirmDialog({ title, body, ok = "Continue", danger = false }) {
  const dlg = $("#dialog");
  $("#dlgTitle").textContent = title;
  $("#dlgBody").textContent = body;
  const okBtn = $("#dlgOk");
  okBtn.textContent = ok;
  okBtn.className = `btn ${danger ? "btn-danger" : "btn-primary"}`;
  dlg.returnValue = "";
  dlg.showModal();
  okBtn.focus();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

// ---------------------------------------------------------------- tooltip
const tip = $("#tooltip");
function placeTip(x, y) {
  const r = tip.getBoundingClientRect();
  let left = x + 14;
  let top = y + 14;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > innerHeight - 8) top = y - r.height - 14;
  tip.style.left = `${Math.max(8, left)}px`;
  tip.style.top = `${Math.max(8, top)}px`;
}
document.addEventListener("mouseover", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (!t) return;
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  placeTip(e.clientX, e.clientY);
});
document.addEventListener("mousemove", (e) => {
  if (!tip.hidden && e.target.closest?.("[data-tip]")) placeTip(e.clientX, e.clientY);
});
document.addEventListener("mouseout", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (t && !t.contains(e.relatedTarget)) tip.hidden = true;
});
document.addEventListener("focusin", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (!t) return;
  tip.innerHTML = t.dataset.tip;
  tip.hidden = false;
  const r = t.getBoundingClientRect();
  placeTip(r.left + r.width / 2, r.bottom);
});
document.addEventListener("focusout", () => (tip.hidden = true));

// ---------------------------------------------------------------- menus
function setupMenu(btn, menu) {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !menu.classList.contains("open");
    closeMenus();
    menu.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", String(open));
    if (open) menu.querySelector("a,button")?.focus();
  });
  menu.addEventListener("keydown", (e) => {
    const items = $$("a,button", menu);
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") items[(i + 1) % items.length]?.focus(), e.preventDefault();
    if (e.key === "ArrowUp") items[(i - 1 + items.length) % items.length]?.focus(), e.preventDefault();
  });
}
function closeMenus() {
  $$(".menu.open").forEach((m) => m.classList.remove("open"));
  $$("[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
}
document.addEventListener("click", closeMenus);

// ---------------------------------------------------------------- routing
let lastHash = location.hash;
let suppressHash = false;
const parseHash = (h) => {
  const m = h.match(/^#\/map\/([a-z0-9-]+)(?:\/(\w+))?/);
  if (m) return { view: "map", slug: m[1], tab: m[2] };
  if (h.startsWith("#/about")) return { view: "about" };
  const c = h.match(/^#\/check\/([a-z0-9][a-z0-9.-]*)/);
  if (c) return { view: "check", domain: c[1] };
  if (h.startsWith("#/check")) return { view: "home", mode: "check" };
  return h.startsWith("#/maps") ? { view: "maps" } : { view: "home" };
};
window.addEventListener("hashchange", async () => {
  if (suppressHash) {
    suppressHash = false;
    return;
  }
  const target = parseHash(location.hash);
  if (state.dirty && state.slug && target.slug !== state.slug) {
    const ok = await confirmDialog({
      title: "Discard unsaved changes?",
      body: `You have ${plural(state.dirty, "unsaved change")} on “${state.draft.title}”. Leaving now discards them.`,
      ok: "Discard changes",
      danger: true,
    });
    if (!ok) {
      suppressHash = true;
      location.hash = lastHash;
      return;
    }
    setDirty(0);
  }
  lastHash = location.hash;
  route();
});
function route() {
  const r = parseHash(location.hash);
  if (r.view === "map") openMap(r.slug, r.tab);
  else if (r.view === "maps") showMaps();
  else if (r.view === "about") showAbout();
  else if (r.view === "check") openCheck(r.domain);
  else showHome(r.mode ?? "map");
}
/** Shows one top-level view and marks the matching nav link. */
function showView(id) {
  for (const v of ["homeView", "mapsView", "mapView", "aboutView", "checkView"]) $(`#${v}`).classList.toggle("hidden", v !== id);
  document.body.dataset.view = id;
  markNav(id === "mapsView" || id === "mapView" ? "maps" : id === "aboutView" ? "about" : id === "checkView" ? "check" : state.homeMode === "check" ? "check" : "home");
  $("#newMapBtn").classList.toggle("hidden", id === "homeView");
  closeDrawer();
  $("#main").scrollTop = 0;
  window.scrollTo(0, 0);
}
function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

// ---------------------------------------------------------------- sidebar
async function loadMaps() {
  state.maps = await api("/api/maps");
  renderSidebar();
  if (!$("#aboutView").classList.contains("hidden")) renderAbout();
  renderRecent();
}
async function loadJobs() {
  state.jobs = await api("/api/jobs").catch(() => []);
  renderSidebar();
}
/** A saved map: its name, its three biggest categories, and how much of the market each one holds. */
function mapCard(m) {
  const sizes = [...(m.sizes ?? [])].filter((c) => c.count).sort((a, b) => b.count - a.count);
  const rest = sizes.slice(3);
  const left = rest.reduce((n, c) => n + c.count, 0);
  const parts = [...sizes.slice(0, 3), ...(rest.length ? [{ name: plural(rest.length, "more category", "more categories"), count: left }] : [])];
  return `<a class="map-card" href="#/map/${m.slug}">
    <div>
      <h2 class="map-card-title">${esc(m.query || m.title)}</h2>
      <p class="map-card-meta">${m.error ? "Could not read map.yaml" : `${plural(m.companies, "company", "companies")} · ${fmtAgo(m.updatedAt)}`}</p>
    </div>
    <div class="share-bar" aria-hidden="true">${parts.map((c) => `<i style="flex-grow:${c.count}"></i>`).join("")}</div>
    <ul class="share-list">${parts.map((c) => `<li><span>${esc(c.name)}</span><b>${nf.format(c.count)}</b></li>`).join("")}</ul></a>`;
}
function renderSidebar() {
  $("#mapCount").textContent = state.maps.length ? nf.format(state.maps.length) : "";
  // Running job indicator in the top bar.
  const running = state.jobs.find((j) => j.status === "running");
  const nj = $("#navJob");
  nj.classList.toggle("hidden", !running);
  if (running) {
    const pct = running.last?.progress !== undefined ? ` ${Math.round(running.last.progress * 100)}%` : "";
    nj.innerHTML = `<span class="spinner spinner-sm"></span>${running.kind === "refresh" ? "Refreshing" : running.kind === "check" ? "Checking" : "Generating"}${pct}`;
    nj.title = running.query;
  }
  // Maps page grid.
  const q = $("#mapSearch").value.trim().toLowerCase();
  const maps = state.maps.filter((m) => !q || `${m.title} ${m.query}`.toLowerCase().includes(q));
  $("#mapsSub").textContent = state.info && state.maps.length ? state.info?.hosted ? `Example maps and your own. Yours are private to this browser and kept for ${state.info.hosted.keepDays} days.` : `${plural(state.maps.length, "map")} saved in your maps folder` : "";
  $("#mapList").innerHTML = maps.length
    ? maps.map(mapCard).join("")
    : `<div class="empty empty-wide"><strong>${state.maps.length ? "No maps match your search" : "No maps yet"}</strong>${
        state.maps.length ? "Try another word, or clear the search." : 'Type a market and its companies are sorted into a map for you.<a class="btn btn-primary" href="#/">Create your first map</a>'
      }</div>`;
}
function showMaps() {
  state.slug = null;
  showView("mapsView");
  document.title = "Maps · Open Market Map";
  renderSidebar();
  arrive($$("#mapList .map-card"));
  grow($$("#mapList .share-bar i"));
}
$("#mapSearch").addEventListener("input", renderSidebar);

function renderEnv() {
  const info = state.info;
  if (!info) return;
  const h = info.hosted;
  $("#hostedBanner").classList.toggle("hidden", !h || h.live);
  if (!h) return;
  // On the public site a run has a size limit: offer only the sizes it accepts.
  for (const [sel, max] of [["#max", h.maxCompanies], ["#checkCount", h.maxCompetitors]]) {
    const el = $(sel);
    for (const opt of [...el.options]) if (Number(opt.value) > max) opt.remove();
    el.value = el.options[el.options.length - 1].value;
  }
  form.querySelector('[name="depth"][value="20"]').closest("label").remove();
}
/** The public site: how many free live runs this visitor has left today. */
function runsLeftHtml(time) {
  const h = state.info.hosted;
  if (!h.live) return "<span>Live runs are not switched on yet.</span>";
  if (!h.left) return "<span>No free live runs left today. They reset at midnight UTC.</span>";
  return `<span><b>${h.left} of ${h.perVisitor}</b> free live runs left today</span><span><b>${time}</b></span>`;
}
async function refreshRunsLeft() {
  if (!state.info?.hosted) return;
  state.info = await api("/api/info").catch(() => state.info);
  renderEstimate();
  renderCheckEstimate();
}

// ---------------------------------------------------------------- about
function showAbout() {
  state.slug = null;
  showView("aboutView");
  document.title = "About · Open Market Map";
  renderAbout();
  grow($$("#aboutView :is(.flow-line, .pv-gaps i)"));
}
/** Fills in the live parts of the About page: version, model and this install's setup. */
function renderAbout() {
  const info = state.info;
  if (!info) return;
  if (info.hosted) {
    const h = info.hosted;
    const mode = info.fake ? "Demo: made-up companies, no API calls" : h.live ? "Live web" : "Example maps only";
    $("#aboutSetup").innerHTML = [
      ["Mode", mode],
      ["Free live runs", `${h.perVisitor} per visitor per day (${h.left} left today). Making a map, refreshing one, checking a company and "Where do I fit?" each use one.`],
      ["Largest map", `${h.maxCompanies} companies here, 150 when you run it yourself`],
      ["Your maps", `Private to this browser and kept for ${h.keepDays} days`],
    ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
    return;
  }
  const AI_NAMES = { gemini: "Gemini", groq: "Groq", anthropic: "Claude" };
  const status = (ok, yes, no) => `<span class="about-status ${ok ? "ok" : "missing"}">${icon(ok ? "check" : "alert")}${ok ? yes : no}</span>`;
  const rows = [
    ["Mode", info.fake ? '<span class="about-status demo">Demo: made-up companies, no API calls</span>' : status(true, "Live web", "")],
    ["Olostep API key", info.fake ? '<span class="muted">Not needed in demo mode</span>' : status(info.keys?.olostep, "Found", "Missing: set OLOSTEP_API_KEY")],
    ["AI model", info.fake ? '<span class="muted">Not needed in demo mode</span>' : info.ai?.length ? status(true, info.ai.map((p) => AI_NAMES[p] ?? p).join(", then "), "") : '<span class="muted">No key in the environment. Set GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY, or sign in with ant auth login.</span>'],
    ["Maps folder", `<code>${esc(info.outDir || "")}</code>`],
    ["Maps saved", nf.format(state.maps.length)],
  ];
  $("#aboutSetup").innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}

// ---------------------------------------------------------------- home
function showHome(mode) {
  state.slug = null;
  showView("homeView");
  setHomeMode(mode ?? state.homeMode ?? "map");
  // A job still running (started earlier, or before a reload): show its progress.
  const running = !state.job && state.jobs.find((j) => j.status === "running");
  if (running) return followJob(running);
  renderSidebar();
  renderRecent();
  if (!state.job) $(state.homeMode === "check" ? "#checkUrl" : "#query").focus();
}

function renderRecent() {
  if ($("#homeView").classList.contains("booting")) return;
  const maps = state.maps.filter((m) => !m.error);
  renderShowcase(maps.slice(0, 3));
}

/** Drawn on the home page before any map exists: real companies, clearly labelled as an example. */
const EXAMPLE_MAP = {
  categories: [
    ["Purpose-built vector databases", ["Pinecone", "Qdrant", "Weaviate", "Milvus", "Chroma", "Vespa"], [1, 2, 3, 4, 5]],
    ["Databases with vector search", ["Redis", "MongoDB", "Elastic", "SingleStore"], []],
    ["Postgres-based", ["pgvector", "Supabase", "Neon", "Timescale"], [0, 1, 2]],
    ["Libraries", ["Faiss", "Annoy", "ScaNN"], [0, 1, 2]],
  ].map(([name, names, oss]) => ({ name, companies: names.map((n, i) => ({ name: n, domain: n, confidence: 1, open_source: oss.includes(i) ? "yes" : "no" })) })),
};
createBackdrop($("#backdrop"), $("#motionBtn"));
let showcase = null;
let showcaseKey = null;
/** The home page shows the three newest maps in turn. It is set up once per set of maps, so coming back never replays it. */
function renderShowcase(maps) {
  const key = maps.map((m) => `${m.slug}:${m.updatedAt}`).join() || "example";
  if (key === showcaseKey) return;
  showcaseKey = key;
  showcase?.destroy();
  const list = maps.length ? maps : [{ query: "Vector databases" }];
  const link = $("#previewLink");
  const pause = $("#previewPause");
  pause.hidden = true;
  const loaded = [];
  showcase = createAtlas($("#previewBody"), {
    count: list.length,
    load: async (i) => (loaded[i] ??= maps.length ? await api(`/api/maps/${list[i].slug}`).then((d) => d.map.categories, () => null) : EXAMPLE_MAP.categories),
    onShow: (i) => {
      const m = list[i];
      const name = m.query || m.title;
      const title = $("#previewTitle");
      title.innerHTML = `<strong>${esc(name)}</strong><span>${maps.length ? plural(m.companies, "company", "companies") : "An example"}</span>`;
      if (!maps.length) return;
      title.href = link.href = `#/map/${m.slug}`;
      link.setAttribute("aria-label", `Open the ${name} map`);
    },
    onPlaying: (on) => {
      if (on) pause.hidden = false;
      pause.classList.toggle("paused", !on);
      pause.setAttribute("aria-label", on ? "Pause" : "Play");
    },
  });
}
$("#previewPause").addEventListener("click", () => showcase.toggle());
// Nothing should move beside someone who is typing.
$("#query").addEventListener("input", () => showcase?.hold());

const form = $("#genForm");
const maxInput = $("#max");
form.addEventListener("change", renderEstimate);
$("#advanced").addEventListener("change", renderEstimate);
function setOptions(open) {
  $("#advanced").classList.toggle("hidden", !open);
  $("#optionsBtn").setAttribute("aria-expanded", String(open));
  $("#optionsBtn").classList.toggle("open", open);
}
$("#optionsBtn").addEventListener("click", () => setOptions($("#advanced").classList.contains("hidden")));
/** Hides the composer while a job's progress is shown, and brings it back after. */
function setComposer(visible) {
  $("#homeView").classList.toggle("running", !visible);
}
$$("[data-example]").forEach((b) =>
  b.addEventListener("click", () => {
    $("#query").value = b.dataset.example;
    $("#query").focus();
    validateQuery(false);
  }),
);
$("#query").addEventListener("input", () => validateQuery(false));

function validateQuery(show) {
  const ok = $("#query").value.trim().length >= 2;
  if (ok || show) {
    $("#query").setAttribute("aria-invalid", String(!ok));
    $("#queryError").classList.toggle("hidden", ok);
  }
  return ok;
}

/** Rough cost and time, calibrated on live runs (a 10-company map: ~77 credits, ~1 min). */
function estimate({ max, queries, keyPages }) {
  // Mirrors the pipeline: searches, list pages, a screening call, homepages (40 at a time,
  // capped at 150 s), linked pricing/about pages (capped at 60 s), extraction (12 calls at a time).
  const candidates = Math.ceil(max * 1.25);
  const listPages = Math.min(20, queries * 7);
  const keyPageCount = keyPages ? Math.ceil(candidates * 1.2) : 0;
  const credits = queries * 14 + listPages + candidates + keyPageCount;
  const secs =
    Math.ceil(queries / 10) * 8 +
    25 +
    10 +
    Math.min(150, Math.ceil(candidates / 40) * 15) +
    (keyPages ? Math.min(60, Math.ceil(keyPageCount / 40) * 15) : 0) +
    Math.ceil(Math.ceil(candidates / 5) / 12) * 20 +
    20;
  return { credits, secs };
}
function formValues() {
  return {
    query: $("#query").value.trim(),
    max: Number(maxInput.value),
    queries: Number(form.querySelector('[name="depth"]:checked').value),
    categories: state.tags.length ? state.tags.join(", ") : "auto",
    region: $("#region").value,
    theme: $('[name="theme"]:checked').value,
    keyPages: $("#keyPages").checked,
  };
}
function renderEstimate() {
  const v = formValues();
  if (state.info?.fake) {
    $("#estimate").innerHTML = ""; // demo data spends nothing; About names the mode
    return;
  }
  const { credits, secs } = estimate(v);
  const mins = secs < 90 ? "about 1 min" : `about ${Math.round(secs / 60)} min`;
  if (state.info?.hosted) return void ($("#estimate").innerHTML = runsLeftHtml(mins));
  $("#estimate").innerHTML = `<span>Estimated <b>~${nf.format(Math.round(credits / 10) * 10)}</b> Olostep credits</span><span><b>${mins}</b></span>`;
}

// category tags
function renderTags() {
  $("#tagList").innerHTML = state.tags
    .map((t, i) => `<span class="tag">${esc(t)}<button type="button" data-i="${i}" aria-label="Remove ${esc(t)}">${icon("x")}</button></span>`)
    .join("");
  const bad = state.tags.length === 1;
  $("#catError").classList.toggle("hidden", !bad);
  $("#tagInput").classList.toggle("invalid", bad);
}
function addTag(raw) {
  for (const t of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (state.tags.length >= 12) return toast("Up to 12 categories", { error: true });
    if (!state.tags.some((x) => x.toLowerCase() === t.toLowerCase())) state.tags.push(t);
  }
  renderTags();
}
$("#catInput").addEventListener("keydown", (e) => {
  const input = e.target;
  if ((e.key === "Enter" || e.key === ",") && input.value.trim()) {
    e.preventDefault();
    addTag(input.value);
    input.value = "";
  } else if (e.key === "Enter") {
    e.preventDefault();
  } else if (e.key === "Backspace" && !input.value && state.tags.length) {
    state.tags.pop();
    renderTags();
  }
});
$("#catInput").addEventListener("blur", (e) => {
  if (e.target.value.trim()) addTag(e.target.value), (e.target.value = "");
});
$("#catInput").addEventListener("paste", (e) => {
  const text = e.clipboardData.getData("text");
  if (text.includes(",")) e.preventDefault(), addTag(text);
});
$("#tagList").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (!b) return;
  state.tags.splice(Number(b.dataset.i), 1);
  renderTags();
  $("#catInput").focus();
});
$("#tagInput").addEventListener("click", (e) => e.target === e.currentTarget && $("#catInput").focus());

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("#catInput").value.trim()) addTag($("#catInput").value), ($("#catInput").value = "");
  if (!validateQuery(true)) return $("#query").focus();
  if (state.tags.length === 1) {
    setOptions(true);
    return $("#catInput").focus();
  }
  const body = { kind: "generate", ...formValues() };
  const btn = $("#genBtn");
  btn.disabled = true;
  try {
    const { jobId, slug } = await api("/api/jobs", { method: "POST", body: JSON.stringify(body) });
    refreshRunsLeft();
    followJob({ id: jobId, slug, query: body.query, kind: "generate", startedAt: new Date().toISOString() });
  } catch (err) {
    if (err.status === 409 && err.body?.jobId) {
      toast(state.info?.hosted ? err.message : "A map for this market is already being generated. Showing its progress.");
      const j = state.jobs.find((x) => x.id === err.body.jobId);
      followJob(j ?? { id: err.body.jobId, slug: "", query: body.query, kind: "generate", startedAt: new Date().toISOString() });
    } else toast(err.message, { error: true });
  } finally {
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- job progress
let jobSource = null;
let jobTimer = null;

function followJob(job) {
  jobSource?.close();
  clearInterval(jobTimer);
  state.job = job;
  if (!state.jobs.some((j) => j.id === job.id)) state.jobs.unshift({ ...job, status: "running", last: null });
  renderSidebar();
  const isCheck = job.kind === "check";
  const steps = isCheck ? CHECK_STEPS : STEPS;
  if (parseHash(location.hash).view !== "home") go(isCheck ? "#/check" : "#/");
  else showHome(isCheck ? "check" : "map");

  const panel = $("#jobPanel");
  panel.className = "panel job";
  setComposer(false);
  $("#jobKind").textContent = job.kind === "refresh" ? "Refreshing" : isCheck ? "Checking" : "Generating";
  $("#jobErrorTitle").textContent = isCheck ? "The check could not be finished" : "The map could not be generated";
  $("#jobTitle").textContent = job.query;
  $("#jobError").classList.add("hidden");
  $("#jobLog").textContent = "";
  $("#jobActivity").textContent = "Starting…";
  setJobProgress(0);
  $("#stepper").innerHTML = steps.map(
    (s) => `<li class="step" data-step="${s.key}">
      <span class="step-name"><span class="step-state"></span>${s.name}</span><span class="step-desc">${s.desc}</span></li>`,
  ).join("");

  const started = new Date(job.startedAt).getTime();
  const tick = () => ($("#jobElapsed").textContent = fmtClock(Date.now() - started));
  tick();
  jobTimer = setInterval(tick, 1000);

  let current = -1;
  const es = new EventSource(`/api/jobs/${job.id}/events`);
  jobSource = es;
  let drops = 0;
  // A reconnected stream replays every event from the start.
  es.onopen = () => ($("#jobLog").textContent = "");
  es.onmessage = (msg) => {
    const ev = JSON.parse(msg.data);
    const log = $("#jobLog");
    log.textContent += `${new Date().toLocaleTimeString()}  ${ev.step.padEnd(8)}  ${ev.message}\n`;
    log.scrollTop = log.scrollHeight;
    const sj = state.jobs.find((j) => j.id === job.id);
    if (sj) sj.last = ev;
    if (ev.progress !== undefined) setJobProgress(ev.progress);
    const idx = steps.findIndex((s) => s.key === ev.step);
    if (idx >= 0) {
      if (idx !== current) {
        current = idx;
        $$("#stepper .step").forEach((li, i) => {
          li.className = `step ${i < idx ? "done" : i === idx ? "active" : ""}`;
          $(".step-state", li).innerHTML = i < idx ? icon("check") : i === idx ? '<span class="spinner"></span>' : "";
        });
      }
      $("#jobActivity").textContent = sentence(ev.message);
      renderSidebar();
    }
    if (ev.step === "done") finishJob(job, ev);
    if (ev.step === "error") failJob(job, ev);
  };
  es.onerror = () => {
    // The server closes the stream after done/error; a drop while running means the server went away.
    if (state.job?.id === job.id && !panel.classList.contains("finished") && !panel.classList.contains("failed")) {
      const hosted = !!state.info?.hosted;
      // On the public site the run carries on without us, so let the browser reconnect.
      if (hosted && es.readyState !== EventSource.CLOSED && ++drops < 6) return;
      es.close();
      failJob(job, {
        message: hosted ? "Lost connection. Your run may still finish: reload the page to check." : "Lost connection to the local server. Check that it is still running, then reload.",
      });
    }
  };
}
const sentence = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
function setJobProgress(p) {
  const pct = Math.round(p * 100);
  $("#jobBar > div").style.transform = `scaleX(${p})`;
  $("#jobBar").setAttribute("aria-valuenow", String(pct));
  $("#jobPct").textContent = `${pct}%`;
}
function endJob(job, status) {
  jobSource?.close();
  clearInterval(jobTimer);
  const sj = state.jobs.find((j) => j.id === job.id);
  if (sj) sj.status = status;
  refreshRunsLeft();
  renderSidebar();
}
function finishJob(job, ev) {
  endJob(job, "done");
  const panel = $("#jobPanel");
  panel.classList.add("finished");
  $("#jobKind").textContent = "Done";
  setJobProgress(1);
  $$("#stepper .step").forEach((li) => {
    li.className = "step done";
    $(".step-state", li).innerHTML = icon("check");
  });
  $("#jobActivity").textContent = sentence(ev.message);
  if (job.kind === "check") {
    loadChecks().then(() => {
      state.job = null;
      panel.classList.add("hidden");
      setComposer(true);
      if (parseHash(location.hash).view === "home") go(`#/check/${job.slug}`);
      else toast(sentence(ev.message), { action: { label: "Open report", run: () => go(`#/check/${job.slug}`) } });
    });
    return;
  }
  loadMaps().then(() => {
    const slug = job.slug || state.maps.find((m) => m.query?.toLowerCase() === job.query.toLowerCase())?.slug;
    state.data = null;
    state.job = null;
    panel.classList.add("hidden");
    setComposer(true);
    if (slug) {
      // Jump to the map only if the user is still watching the progress; otherwise offer it.
      if (parseHash(location.hash).view === "home") {
        toast(sentence(ev.message));
        go(`#/map/${slug}`);
      } else toast(sentence(ev.message), { action: { label: "Open map", run: () => go(`#/map/${slug}`) } });
    }
  });
}
function failJob(job, ev) {
  endJob(job, "error");
  const panel = $("#jobPanel");
  panel.classList.add("failed");
  $("#jobKind").textContent = "Failed";
  $$("#stepper .step.active").forEach((li) => {
    li.className = "step error";
    $(".step-state", li).innerHTML = icon("alert");
  });
  $("#jobActivity").textContent = "";
  $("#jobErrorMsg").textContent = ev.message;
  $("#jobError").classList.remove("hidden");
  state.job = null;
}
$("#jobRetry").addEventListener("click", () => {
  $("#jobPanel").classList.add("hidden");
  setComposer(true);
  $(state.homeMode === "check" ? "#checkUrl" : "#query").focus();
});

// ---------------------------------------------------------------- map view
async function openMap(slug, tab) {
  const fresh = state.slug !== slug;
  if (state.slug !== slug || !state.data) {
    if (state.slug !== slug) {
      $("#poster").innerHTML = '<div class="skeleton sk-poster"></div>';
      state.tab = "map";
      board.find = "";
      board.pill = null;
      $("#boardFind").value = "";
    }
    // The skeleton shows at once, so a slow connection never looks like a dead click.
    showView("mapView");
    $("#mapView").classList.add("loading");
    const left = () => parseHash(location.hash).slug !== slug;
    try {
      const data = await api(`/api/maps/${slug}`);
      if (left()) return;
      state.data = data;
    } catch (err) {
      if (left()) return;
      toast(err.status === 404 ? "That map no longer exists." : err.message, { error: true });
      go("#/");
      return;
    }
    state.slug = slug;
    state.sort = { key: null, dir: 1 };
    $("#filter").value = "";
    $("#lowOnly").checked = false;
    $("#addForm").classList.add("hidden");
    resetDraft();
  }
  $("#mapView").classList.remove("loading");
  showView("mapView");
  if (tab === "run") tab = "build"; // run details moved into "How it was built"
  switchTab(tab && $(`[data-panel="${tab}"]`) ? tab : state.tab);
  renderSidebar();
  renderHeader();
  renderPoster();
  renderAll();
  $("#main").scrollTop = 0;
  if (fresh) {
    arrive($$("#board .block"));
    grow($$("#mapView .bar-fill"));
  }
}

function resetDraft() {
  state.draft = structuredClone(state.data.map);
  state.draft.categories.forEach((c) => c.companies.forEach((co) => (co._orig = c.name)));
  $("#catFilter").value = "";
  $("#pricingFilter").value = "";
  setDirty(0);
}
function setDirty(n) {
  state.dirty = n;
  $("#dirtyCount").textContent = nf.format(n);
  $("#dirtyNoun").textContent = n === 1 ? "change" : "changes";
  $("#savebar").hidden = n === 0;
}
const bump = () => setDirty(state.dirty + 1);

function renderHeader() {
  const m = state.data.map;
  const total = m.categories.reduce((n, c) => n + c.companies.length, 0);
  const low = m.categories.reduce((n, c) => n + c.companies.filter((co) => co.confidence < LOW_CONF).length, 0);
  document.title = `${m.query || m.title} · Open Market Map`;
  $("#mapTitle").textContent = m.title;
  $("#crumbTitle").textContent = m.query || m.title;
  const parts = [
    `<span>${plural(total, "company", "companies")}</span>`,
    `<span>${plural(m.categories.length, "category", "categories")}</span>`,
    `<span>Generated ${fmtDate(m.generated_at)}</span>`,
  ];
  if (m.refreshed_at) parts.push(`<span>Refreshed ${fmtDate(m.refreshed_at)}</span>`);
  if (low) parts.push(`<button type="button" class="badge badge-warn badge-btn" data-review>${plural(low, "placement")} to review</button>`);
  $("#mapMeta").innerHTML = parts.join("");
  $("#dlMenu").innerHTML = FILES.map(
    ([f, label, kind]) => `<a role="menuitem" href="/api/maps/${state.slug}/${f}?download">${label}<span class="menu-sub">${kind}</span></a>`,
  ).join("");
  $("#posterOpen").href = `/api/maps/${state.slug}/map.svg`;
}

function renderPoster() {
  const slug = state.slug;
  // Inline the SVG (our own escaped output) so each company's <title> tooltip works on hover.
  fetch(`/api/maps/${slug}/map.svg?t=${Date.now()}`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error("Poster not found"))))
    .then((svg) => slug === state.slug && ($("#poster").innerHTML = svg))
    .catch(() => slug === state.slug && ($("#poster").innerHTML = `<div class="empty"><strong>No poster yet</strong>Save the map to render it.</div>`));
}

function renderAll() {
  renderBoard();
  renderCompanies();
  renderCategories();
  renderGaps();
  renderRun();
  renderBuild();
  renderFit();
  renderCounts();
}
function renderCounts() {
  $("#tabCountCompanies").textContent = nf.format(allCompanies().length);
  $("#tabCountCategories").textContent = nf.format(state.draft.categories.length);
}

function switchTab(tab) {
  if (tab !== state.tab) closeDrawer();
  state.tab = tab;
  const from = $("#tabs [aria-selected='true']");
  $$("#tabs [role=tab]").forEach((b) => {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  $$(".tab-panel").forEach((p) => p.classList.toggle("hidden", p.dataset.panel !== tab));
  // On a phone the tab row scrolls sideways: bring the open tab into view.
  const row = $("#tabs");
  const on = $("#tabs [aria-selected='true']");
  slideLine(from, on);
  const centre = () => on && (row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
  centre();
  // Counts and the font arrive after the first layout and make the tabs wider.
  document.fonts.ready.then(() => requestAnimationFrame(centre));
}
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]");
  if (!b) return;
  history.replaceState(null, "", `#/map/${state.slug}/${b.dataset.tab}`);
  lastHash = location.hash;
  switchTab(b.dataset.tab);
});
$("#tabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const tabs = $$("#tabs [role=tab]");
  const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
  const next = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
  next.click();
  next.focus();
});

// ---------------------------------------------------------------- the map itself
/** One hue per category, used for that category everywhere: map, table, details and gap chart. */
const hueOf = (name) => hue(state.draft.categories.findIndex((c) => c.name === name));

const board = { find: "", pill: null };
const PILLS = [
  { key: "oss", label: "Open source", test: (co) => co.open_source === "yes" },
  { key: "free", label: "Free to start", test: (co) => ["free", "freemium", "open-source"].includes(co.pricing) },
  { key: "sales", label: "Contact sales", test: (co) => co.pricing === "contact-sales" },
  { key: "review", label: "To review", test: (co) => co.confidence < LOW_CONF },
];

/** Category blocks sized by how many companies they hold. */
function boardHtml(categories, { interactive = true, match = null } = {}) {
  return categories
    .map((c, i) => {
      const n = c.companies.length;
      const tiles = c.companies
        .map((co) => {
          const cls = ["tile", co.confidence < LOW_CONF && "low", co.unreadable && "faded", match && !match(co) && "dim"].filter(Boolean).join(" ");
          const notes = [co.open_source === "yes" && "open source", co.confidence < LOW_CONF && "placement to review"].filter(Boolean).join(", ");
          const body = `<span class="tile-mark" aria-hidden="true">${esc(letter(co.name))}</span><span class="tile-text"><span class="tile-name">${esc(co.name)}</span><span class="tile-fact">${esc(factLine(co))}</span></span>`;
          return interactive
            ? `<button type="button" class="${cls}" draggable="true" data-domain="${esc(co.domain)}" title="${esc(co.description || co.name)}" aria-label="${esc(co.name)}${notes ? `, ${notes}` : ""}">${body}</button>`
            : `<span class="${cls}">${body}</span>`;
        })
        .join("");
      return `<section class="block" style="--hue:${hue(i)};--n:${Math.max(n, 2)}" data-cat="${i}" aria-label="${esc(c.name)}">
        <header class="block-head"><h3 title="${esc(c.description || c.name)}">${esc(c.name)}</h3><span class="num">${nf.format(n)}</span></header>
        <div class="tiles">${tiles || `<span class="block-empty">${interactive ? "Drop a company here" : "Empty"}</span>`}</div>
      </section>`;
    })
    .join("");
}

function boardMatch() {
  const q = board.find.trim().toLowerCase();
  const pill = PILLS.find((p) => p.key === board.pill);
  if (!q && !pill) return null;
  return (co) =>
    (!q || `${co.name} ${co.domain} ${co.description} ${co.audience} ${co.product_type}`.toLowerCase().includes(q)) && (!pill || pill.test(co));
}
function renderBoard() {
  const all = allCompanies();
  const match = boardMatch();
  const html = state.draft.categories.length
    ? boardHtml(state.draft.categories, { match })
    : `<div class="empty"><strong>No categories yet</strong>Companies are grouped by category, so add one first.<a class="btn" href="#/map/${encodeURIComponent(state.slug)}/categories">Add a category</a></div>`;
  rearrange($("#board"), () => ($("#board").innerHTML = html));
  $("#boardPills").innerHTML = PILLS.map((p) => {
    const n = all.filter(({ co }) => p.test(co)).length;
    return n ? `<button type="button" class="pill" data-pill="${p.key}" aria-pressed="${board.pill === p.key}">${p.label}<span class="num">${nf.format(n)}</span></button>` : "";
  }).join("");
  $("#boardCount").textContent = match ? `${nf.format(all.filter(({ co }) => match(co)).length)} of ${nf.format(all.length)} highlighted` : "";
  markOpenTile();
}
/** Search and filters only change which companies stand out, so the board stays and the rest fade back. */
function highlight() {
  const match = boardMatch();
  const all = allCompanies();
  const hit = new Set(all.filter(({ co }) => !match || match(co)).map(({ co }) => co.domain));
  $$("#board .tile").forEach((t) => t.classList.toggle("dim", !hit.has(t.dataset.domain)));
  $$("#boardPills .pill").forEach((p) => p.setAttribute("aria-pressed", String(p.dataset.pill === board.pill)));
  $("#boardCount").textContent = match ? `${nf.format(hit.size)} of ${nf.format(all.length)} highlighted` : "";
}
const markOpenTile = () => $$("#board .tile").forEach((t) => t.classList.toggle("open", t.dataset.domain === drawer.domain));

$("#boardFind").addEventListener("input", (e) => {
  board.find = e.target.value;
  highlight();
});
$("#boardFind").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const first = $("#board .tile:not(.dim)");
  if (first && board.find.trim()) openDrawer(first.dataset.domain);
});
$("#boardPills").addEventListener("click", (e) => {
  const key = e.target.closest("[data-pill]")?.dataset.pill;
  if (!key) return;
  board.pill = board.pill === key ? null : key;
  highlight();
});
$("#mapMeta").addEventListener("click", (e) => {
  if (!e.target.closest("[data-review]")) return;
  board.pill = "review";
  highlight();
  $('[data-tab="map"]').click();
});
$("#board").addEventListener("click", (e) => {
  const t = e.target.closest(".tile");
  if (t) openDrawer(t.dataset.domain);
});

/** Moves a company to another category. A person chose it, so the placement becomes certain. */
function moveCompany(domain, catName) {
  const hit = findCompany(domain);
  const to = state.draft.categories.find((c) => c.name === catName);
  if (!hit || !to || to === hit.cat) return false;
  const before = structuredClone(state.draft);
  const dirtyBefore = state.dirty;
  hit.cat.companies.splice(hit.i, 1);
  hit.co.confidence = 1;
  to.companies.push(hit.co);
  afterEdit();
  toast(`Moved ${hit.co.name} to ${to.name}`, { action: { label: "Undo", run: () => restoreDraft(before, dirtyBefore) } });
  return true;
}
function restoreDraft(before, dirty) {
  state.draft = before;
  setDirty(dirty);
  renderAll();
  refreshDrawer();
}

// Drag a company onto another category.
let dragging = null;
const clearDrop = () => $$("#board .block.drop").forEach((b) => b.classList.remove("drop"));
$("#board").addEventListener("dragstart", (e) => {
  const t = e.target.closest?.(".tile");
  if (!t) return;
  dragging = t.dataset.domain;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragging);
  t.classList.add("dragging");
});
$("#board").addEventListener("dragover", (e) => {
  const b = dragging && e.target.closest(".block");
  if (!b) return;
  e.preventDefault();
  if (b.classList.contains("drop")) return;
  clearDrop();
  b.classList.add("drop");
});
$("#board").addEventListener("drop", (e) => {
  const b = dragging && e.target.closest(".block");
  if (!b) return;
  e.preventDefault();
  const domain = dragging;
  dragging = null;
  clearDrop();
  moveCompany(domain, state.draft.categories[Number(b.dataset.cat)].name);
});
$("#board").addEventListener("dragend", () => {
  dragging = null;
  clearDrop();
  $$("#board .dragging").forEach((t) => t.classList.remove("dragging"));
});

// ---------------------------------------------------------------- company details
const drawer = { domain: null, back: null };
function openDrawer(domain) {
  if (!findCompany(domain)) return;
  if (!drawer.domain) drawer.back = domain;
  drawer.domain = domain;
  refreshDrawer();
  $("#drawer").hidden = false;
  document.body.classList.add("drawer-open");
  $("#drawer").focus({ preventScroll: true });
  // The map narrows to make room for the panel, so keep the open company in view.
  $("#board .tile.open")?.scrollIntoView({ block: "nearest" });
}
function closeDrawer() {
  if (!drawer.domain) return;
  const domain = drawer.domain;
  drawer.domain = null;
  $("#drawer").hidden = true;
  document.body.classList.remove("drawer-open");
  markOpenTile();
  // Give focus back to the company that was open.
  const t = $$("#board .tile, #rows .co-name").find((el) => el.offsetParent && (el.dataset.domain ?? el.closest("tr")?.dataset.domain) === domain);
  t?.focus({ preventScroll: true });
}
function stepDrawer(dir) {
  const match = boardMatch();
  let list = allCompanies().map(({ co }) => co);
  if (match && state.tab === "map") list = list.filter(match);
  const i = list.findIndex((co) => co.domain === drawer.domain);
  if (list.length) openDrawer(list[(i + dir + list.length) % list.length].domain);
}
function refreshDrawer() {
  if (!drawer.domain) return;
  const hit = findCompany(drawer.domain);
  if (!hit) return closeDrawer();
  const { co, cat } = hit;
  const known = (v) => v && !unknownVal(v);
  const fact = (label, value, key) =>
    `<div><dt>${label}</dt><dd>${known(value) ? esc(value) : '<span class="muted">Not stated</span>'}${known(value) ? srcLink(co, key) : ""}</dd></div>`;
  const pages = co.unreadable ? [] : [...new Set(co.pages ?? [])];
  const low = co.confidence < LOW_CONF;
  $("#drawer").innerHTML = `
    <div class="drawer-bar">
      <button type="button" class="btn btn-ghost btn-icon" data-d="prev" aria-label="Previous company" title="Previous (left arrow)">${icon("left")}</button>
      <button type="button" class="btn btn-ghost btn-icon" data-d="next" aria-label="Next company" title="Next (right arrow)">${icon("right")}</button>
      <span class="spacer"></span>
      <button type="button" class="btn btn-ghost btn-icon" data-d="close" aria-label="Close" title="Close (Esc)">${icon("x")}</button>
    </div>
    <div class="drawer-body" style="--hue:${hueOf(cat.name)}">
      <header class="drawer-head">
        <span class="tile-mark tile-mark-lg" aria-hidden="true">${esc(letter(co.name))}</span>
        <div><h2 id="drawerTitle">${esc(co.name)}</h2><a href="${esc(co.url || `https://${co.domain}`)}" target="_blank" rel="noopener">${esc(co.domain)}</a></div>
      </header>
      ${co.unreadable ? "" : `<p class="drawer-desc">${esc(co.description) || '<span class="muted">No description.</span>'}${co.description ? srcLink(co, "description") : ""}</p>`}
      ${co.unreadable ? `<p class="note note-warn">${icon("alert")}<span>This site could not be read, so its facts are missing.</span></p>` : ""}
      <label class="field"><span>Category</span><select class="input" id="drawerCat">${state.draft.categories
        .map((c) => `<option value="${esc(c.name)}" ${c === cat ? "selected" : ""}>${esc(c.name)}</option>`)
        .join("")}</select></label>
      ${
        low
          ? `<p class="note note-warn">${icon("alert")}<span>The app was unsure about this category (${Math.round(co.confidence * 100)}% confident).</span><button type="button" class="btn btn-sm" data-d="confirm">It's right</button></p>`
          : ""
      }
      <dl class="facts">
        ${fact("Product", co.product_type, "product_type")}
        ${fact("Pricing", co.pricing === "unknown" ? "" : (PRICING[co.pricing] ?? co.pricing), "pricing")}
        ${fact("Audience", co.audience, "audience")}
        ${fact("Open source", co.open_source === "unknown" ? "" : (OSS[co.open_source] ?? co.open_source), "open_source")}
      </dl>
      ${
        pages.length
          ? `<div class="drawer-pages"><h3>Pages read</h3>${pages.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a>`).join("")}</div>`
          : ""
      }
      <button type="button" class="btn btn-ghost drawer-remove" data-d="remove">${icon("trash")}Remove from map</button>
    </div>`;
  markOpenTile();
}
$("#drawer").tabIndex = -1;
$("#drawer").addEventListener("change", (e) => {
  if (e.target.id !== "drawerCat") return;
  moveCompany(drawer.domain, e.target.value);
  refreshDrawer();
  $("#drawerCat")?.focus();
});
$("#drawer").addEventListener("click", (e) => {
  const act = e.target.closest("[data-d]")?.dataset.d;
  if (act === "close") closeDrawer();
  else if (act === "prev") stepDrawer(-1);
  else if (act === "next") stepDrawer(1);
  else if (act === "remove") removeCompany(drawer.domain);
  else if (act === "confirm") {
    const hit = findCompany(drawer.domain);
    if (!hit) return;
    hit.co.confidence = 1;
    afterEdit();
    refreshDrawer();
    $("#drawer").focus({ preventScroll: true });
  }
});

// ---------------------------------------------------------------- companies
function allCompanies() {
  return state.draft.categories.flatMap((c) => c.companies.map((co) => ({ co, cat: c })));
}
function srcLink(co, key) {
  const u = co.sources?.[key];
  return u ? `<a class="src-link" href="${esc(u)}" target="_blank" rel="noopener" title="Source: ${esc(u)}" aria-label="Source">${icon("link")}</a>` : "";
}
const SORTERS = {
  name: (a, b) => a.co.name.localeCompare(b.co.name),
  category: (a, b) => a.cat.name.localeCompare(b.cat.name) || a.co.name.localeCompare(b.co.name),
  pricing: (a, b) => (PRICING[a.co.pricing] ?? "").localeCompare(PRICING[b.co.pricing] ?? ""),
  confidence: (a, b) => a.co.confidence - b.co.confidence,
};

function renderCompanies() {
  const q = $("#filter").value.trim().toLowerCase();
  const cats = state.draft.categories.map((c) => c.name);
  const catF = cats.includes($("#catFilter").value) ? $("#catFilter").value : "";
  const priceF = $("#pricingFilter").value;
  const lowOnly = $("#lowOnly").checked;
  const all = allCompanies();

  $("#catFilter").innerHTML =
    `<option value="">All categories</option>` + cats.map((c) => `<option value="${esc(c)}" ${c === catF ? "selected" : ""}>${esc(c)}</option>`).join("");
  $("#pricingFilter").innerHTML =
    `<option value="">Any pricing</option>` +
    Object.entries(PRICING)
      .map(([k, v]) => `<option value="${k}" ${k === priceF ? "selected" : ""}>${v}</option>`)
      .join("");
  $("#addCat").innerHTML = cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");

  let rows = all.filter(
    ({ co, cat }) =>
      (!q || `${co.name} ${co.domain} ${co.description} ${co.audience} ${co.product_type}`.toLowerCase().includes(q)) &&
      (!catF || cat.name === catF) &&
      (!priceF || co.pricing === priceF) &&
      (!lowOnly || co.confidence < LOW_CONF),
  );
  if (state.sort.key) rows = [...rows].sort((a, b) => SORTERS[state.sort.key](a, b) * state.sort.dir);

  $$("#grid th[data-sort]").forEach((th) => {
    const on = th.dataset.sort === state.sort.key;
    if (on) th.setAttribute("aria-sort", state.sort.dir === 1 ? "ascending" : "descending");
    else th.removeAttribute("aria-sort");
    th.tabIndex = 0;
    const label = th.textContent.trim();
    th.innerHTML = `${esc(label)}<span class="sort-ico">${icon(on ? (state.sort.dir === 1 ? "up" : "down") : "sort")}</span>`;
  });

  const filtered = q || catF || priceF || lowOnly;
  $("#rowCount").textContent = filtered ? `${nf.format(rows.length)} of ${nf.format(all.length)}` : plural(all.length, "company", "companies");

  if (!rows.length) {
    $("#rows").innerHTML = `<tr><td colspan="8"><div class="empty">${
      all.length
        ? `<strong>No companies match these filters</strong><button class="btn btn-sm" type="button" data-act="clear">Clear filters</button>`
        : `<strong>No companies on this map</strong>Add one by hand or refresh the map.`
    }</div></td></tr>`;
    return;
  }
  $("#rows").innerHTML = rows
    .map(({ co, cat }) => {
      const tags = [
        co.status === "new" && '<span class="badge badge-good">New</span>',
        co.status === "missing" && '<span class="badge badge-bad">Site gone</span>',
        co.unreadable && '<span class="badge badge-bad">Unreadable</span>',
      ].filter(Boolean);
      const low = co.confidence < LOW_CONF;
      const conf = Math.max(0, Math.min(1, Number(co.confidence) || 0));
      return `<tr data-domain="${esc(co.domain)}" class="${co._orig !== cat.name ? "moved" : ""}">
        <td><div class="co"><i class="cat-dot" style="--hue:${hueOf(cat.name)}" aria-hidden="true"></i><div>
          <button type="button" class="co-name" data-act="open">${esc(co.name)}</button>
          <a class="co-domain" href="${esc(co.url || `https://${co.domain}`)}" target="_blank" rel="noopener">${esc(co.domain)}</a>${tags.length ? `<div class="co-tags">${tags.join("")}</div>` : ""}</div></div></td>
        <td><select class="input cell-select cell-select-cat" data-act="move" aria-label="Category for ${esc(co.name)}">${cats
          .map((c) => `<option value="${esc(c)}" ${c === cat.name ? "selected" : ""}>${esc(c)}</option>`)
          .join("")}</select></td>
        <td class="desc"><div class="cell-inline cell-top"><span class="desc-text" title="${esc(co.description)}">${esc(co.description) || '<span class="hint">No description</span>'}</span>${srcLink(co, "description")}</div></td>
        <td><div class="cell-inline"><select class="input cell-select" data-act="pricing" aria-label="Pricing for ${esc(co.name)}">${Object.entries(PRICING)
          .map(([k, v]) => `<option value="${k}" ${k === co.pricing ? "selected" : ""}>${v}</option>`)
          .join("")}</select>${srcLink(co, "pricing")}</div></td>
        <td class="audience"><div class="cell-inline cell-top"><span>${unknownVal(co.audience) ? '<span class="hint">Not stated</span>' : esc(co.audience)}</span>${unknownVal(co.audience) ? "" : srcLink(co, "audience")}</div></td>
        <td>${co.open_source === "yes" ? '<span class="badge badge-good">Yes</span>' : co.open_source === "partial" ? '<span class="badge badge-accent">Partly</span>' : `<span class="hint">${OSS[co.open_source] ?? OSS.unknown}</span>`}</td>
        <td class="num"><span class="conf ${low ? "low" : ""}" title="${low ? "Low confidence: check this placement" : "Placement confidence"}">
          <span class="conf-bar"><i style="width:${conf * 100}%"></i></span><span class="conf-val num">${conf.toFixed(2)}</span></span></td>
        <td class="row-actions"><button class="btn btn-ghost btn-icon btn-sm" type="button" data-act="delete" aria-label="Remove ${esc(co.name)}" title="Remove from map">${icon("trash")}</button></td>
      </tr>`;
    })
    .join("");
}

function findCompany(domain) {
  for (const c of state.draft.categories) {
    const i = c.companies.findIndex((co) => co.domain === domain);
    if (i >= 0) return { cat: c, i, co: c.companies[i] };
  }
  return null;
}
function afterEdit() {
  bump();
  renderBoard();
  renderCompanies();
  renderCategories();
  renderCounts();
}
$("#rows").addEventListener("change", (e) => {
  const tr = e.target.closest("tr[data-domain]");
  const hit = tr && findCompany(tr.dataset.domain);
  if (!hit) return;
  if (e.target.dataset.act === "move") {
    return void moveCompany(hit.co.domain, e.target.value);
  } else if (e.target.dataset.act === "pricing") {
    hit.co.pricing = e.target.value;
  }
  afterEdit();
});
$("#rows").addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "clear") {
    $("#filter").value = "";
    $("#catFilter").value = "";
    $("#pricingFilter").value = "";
    $("#lowOnly").checked = false;
    return renderCompanies();
  }
  const domain = e.target.closest("tr")?.dataset.domain;
  if (act === "open") openDrawer(domain);
  if (act === "delete") removeCompany(domain);
});
function removeCompany(domain) {
  const hit = findCompany(domain);
  if (!hit) return;
  const before = structuredClone(state.draft);
  const dirtyBefore = state.dirty;
  hit.cat.companies.splice(hit.i, 1);
  afterEdit();
  refreshDrawer();
  toast(`Removed ${hit.co.name}`, { action: { label: "Undo", run: () => restoreDraft(before, dirtyBefore) } });
}
// Search re-renders as you type; "change" would also fire on blur and redraw the table mid-click.
$("#filter").addEventListener("input", renderCompanies);
["#catFilter", "#pricingFilter", "#lowOnly"].forEach((id) => $(id).addEventListener("change", renderCompanies));
function toggleSort(th) {
  const key = th.dataset.sort;
  if (state.sort.key === key) {
    if (state.sort.dir === 1) state.sort.dir = -1;
    else state.sort = { key: null, dir: 1 };
  } else state.sort = { key, dir: 1 };
  renderCompanies();
}
$("#grid thead").addEventListener("click", (e) => {
  const th = e.target.closest("th[data-sort]");
  if (th) toggleSort(th);
});
$("#grid thead").addEventListener("keydown", (e) => {
  const th = e.target.closest("th[data-sort]");
  if (th && (e.key === "Enter" || e.key === " ")) e.preventDefault(), toggleSort(th), $(`th[data-sort="${th.dataset.sort}"]`).focus();
});

$("#addCompanyBtn").addEventListener("click", () => {
  const f = $("#addForm");
  f.classList.toggle("hidden");
  if (!f.classList.contains("hidden")) f.name.focus();
});
$("#addCancel").addEventListener("click", () => {
  $("#addForm").reset();
  $("#addForm").classList.add("hidden");
});
$("#addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const domain = f.domain.value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./i, "")
    .toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return toast("Enter a domain like example.com", { error: true }), f.domain.focus();
  if (findCompany(domain)) return toast(`${domain} is already on the map`, { error: true });
  const cat = state.draft.categories.find((c) => c.name === f.category.value);
  if (!cat) return toast("Add a category first", { error: true });
  const name = f.name.value.trim();
  cat.companies.push({
    name,
    domain,
    url: `https://${domain}`,
    description: f.description.value.trim(),
    product_type: "",
    pricing: "unknown",
    audience: "",
    open_source: "unknown",
    confidence: 1,
    sources: {},
    pages: [`https://${domain}`],
    _orig: null,
  });
  f.reset();
  f.classList.add("hidden");
  afterEdit();
  toast(`Added ${name}`);
});

// ---------------------------------------------------------------- categories
function renderCategories() {
  const cats = state.draft.categories;
  $("#catList").innerHTML = cats.length
    ? cats
        .map(
          (c, i) => `<div class="cat-row" data-i="${i}" style="--hue:${hue(i)}">
        <i class="cat-swatch" aria-hidden="true"></i>
        <input class="input cat-name" data-f="name" value="${esc(c.name)}" aria-label="Category name" />
        <input class="input cat-desc" data-f="description" value="${esc(c.description)}" placeholder="Add a description" aria-label="Description of ${esc(c.name)}" />
        <span class="cat-count">${nf.format(c.companies.length)}</span>
        <button class="btn btn-ghost btn-icon btn-sm" type="button" data-act="delcat" ${
          c.companies.length ? `disabled title="Move or remove its ${plural(c.companies.length, "company", "companies")} first"` : 'title="Delete category"'
        } aria-label="Delete ${esc(c.name)}">${icon("trash")}</button>
      </div>`,
        )
        .join("")
    : `<div class="empty"><strong>No categories</strong>Add one below.</div>`;
}
$("#catList").addEventListener("change", (e) => {
  const row = e.target.closest(".cat-row");
  const f = e.target.dataset.f;
  if (!row || !f) return;
  const cat = state.draft.categories[Number(row.dataset.i)];
  const v = e.target.value.trim();
  if (f === "name") {
    if (!v) return toast("A category needs a name", { error: true }), renderCategories();
    if (state.draft.categories.some((c) => c !== cat && c.name.toLowerCase() === v.toLowerCase())) {
      toast("Another category already has that name", { error: true });
      return renderCategories();
    }
    cat.companies.forEach((co) => co._orig === cat.name && (co._orig = v));
  }
  cat[f] = v;
  bump();
  renderBoard();
  renderCompanies();
});
$("#catList").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("input")) e.target.blur();
});
$("#catList").addEventListener("click", (e) => {
  if (e.target.closest("[data-act]")?.dataset.act !== "delcat") return;
  const i = Number(e.target.closest(".cat-row").dataset.i);
  const [removed] = state.draft.categories.splice(i, 1);
  afterEdit();
  toast(`Deleted category “${removed.name}”`, {
    action: {
      label: "Undo",
      run: () => {
        state.draft.categories.splice(i, 0, removed);
        setDirty(Math.max(0, state.dirty - 1));
        renderAll();
      },
    },
  });
});
$("#addCatForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = e.target.name.value.trim();
  if (!name) return;
  if (state.draft.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return toast("That category already exists", { error: true });
  state.draft.categories.push({ name, description: e.target.description.value.trim(), companies: [] });
  e.target.reset();
  afterEdit();
  e.target.name.focus();
});

// ---------------------------------------------------------------- gaps
const GAP_LABEL = {
  crowded: { text: "Crowded", cls: "badge-warn", icon: "crowded", tip: "Many companies compete here" },
  thin: { text: "Thin", cls: "", icon: "thin", tip: "Few companies: a possible gap" },
  empty: { text: "Empty", cls: "", icon: "thin", tip: "No companies: a possible gap" },
};
function renderGaps() {
  const stats = [...state.data.stats].sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...stats.map((s) => s.count));
  $("#gapBars").innerHTML = stats.length
    ? stats
        .map((s) => {
          const g = GAP_LABEL[s.label];
          const tipHtml = `<b>${esc(s.name)}</b><br>${plural(s.count, "company", "companies")}${g ? `<div class="tt-sub">${g.text}: ${g.tip}</div>` : ""}`;
          return `<div class="bar-row" tabindex="0" data-tip="${esc(tipHtml)}" aria-label="${esc(s.name)}: ${s.count}${g ? `, ${g.text}` : ""}">
            <span class="bar-label">${esc(s.name)}</span>
            <span class="bar-track"><span class="bar-fill" style="width:${(s.count / max) * 100}%;background:${hue(state.data.map.categories.findIndex((c) => c.name === s.name))}"></span></span>
            <span class="bar-value">${g ? `<span class="badge ${g.cls}">${icon(g.icon)}${g.text}</span>` : ""}${nf.format(s.count)}</span>
          </div>`;
        })
        .join("")
    : `<p class="hint">No categories.</p>`;
  const notes = $("#gapsMd");
  notes.innerHTML = state.data.gaps ? markdown(state.data.gaps).replaceAll("</strong> — ", "</strong>: ") : `<p class="hint">No gap report for this map yet.</p>`;
  // The file's title and summary line repeat the page header; its table gets the full width.
  const title = $("h1", notes);
  if (title?.nextElementSibling?.tagName === "P") title.nextElementSibling.remove();
  title?.remove();
  const table = $(".prose-table", notes);
  $("#gapsTable").replaceChildren(...(table ? [table] : []));
}
/** Small markdown renderer for gaps.md: headings, tables, lists, bold, italics, links. */
function markdown(md) {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const lines = md.split("\n");
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.split("|").slice(1, -1).map((c) => c.trim());
      html += `<div class="prose-table"><table><thead><tr>${cells(rows[0]).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows
        .slice(2)
        .map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table></div>`;
    } else if (/^\s*[-*] /.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ""));
      i--;
      html += `<ul>${items.map((it) => `<li>${inline(it)}</li>`).join("")}</ul>`;
    } else if (l.startsWith("### ")) html += `<h2>${inline(l.slice(4))}</h2>`;
    else if (l.startsWith("## ")) html += `<h2>${inline(l.slice(3))}</h2>`;
    else if (l.startsWith("# ")) html += `<h1>${inline(l.slice(2))}</h1>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  return html;
}

// ---------------------------------------------------------------- run details
const STEP_NAMES = { ...Object.fromEntries(STEPS.map((s) => [s.key, s.name])), screen: "Screen" };
const COUNT_LABELS = {
  rawUrls: "Links found in search results",
  listPages: "List pages read",
  candidates: "Candidate company sites",
  read: "Sites read",
  unreadable: "Sites that could not be read",
  cacheHits: "Sites reused from cache",
  irrelevant: "Sites judged off-topic",
  extractionFailed: "Extraction failures",
  screenedOut: "Non-company sites dropped before reading",
  companies: "Companies on the map",
  categories: "Categories",
};
function renderRun() {
  const r = state.data.run;
  if (!r) {
    $("#runInfo").innerHTML = "";
    return;
  }
  const steps = Object.entries(r.timingsMs ?? {}).filter(([k]) => k !== "total");
  const total = r.timingsMs?.total ?? steps.reduce((n, [, v]) => n + v, 0);
  const maxStep = Math.max(1, ...steps.map(([, v]) => v));
  const counts = r.counts ?? {};
  const ids = [
    ["Searches", r.olostep?.searches ?? []],
    ["Batches", r.olostep?.batches ?? []],
  ];
  $("#runInfo").innerHTML = `
    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Time by step</h2><span class="hint">${fmtDuration(total)} total</span></div>
        <div class="bars">${steps
          .map(([k, v]) => {
            const share = total ? Math.round((v / total) * 100) : 0;
            const tipHtml = `<b>${esc(STEP_NAMES[k] ?? k)}</b><br>${fmtDuration(v)} · ${share}% of the run`;
            return `<div class="bar-row" tabindex="0" data-tip="${esc(tipHtml)}" aria-label="${esc(STEP_NAMES[k] ?? k)}: ${fmtDuration(v)}">
              <span class="bar-label">${esc(STEP_NAMES[k] ?? k)}</span>
              <span class="bar-track"><span class="bar-fill" style="width:${(v / maxStep) * 100}%"></span></span>
              <span class="bar-value">${fmtDuration(v)}</span></div>`;
          })
          .join("")}</div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Pipeline</h2></div>
        <dl class="dl">${Object.entries(counts)
          .map(([k, v]) => `<dt>${esc(COUNT_LABELS[k] ?? k)}</dt><dd>${nf.format(v)}</dd>`)
          .join("")}</dl>
      </section>
    </div>
    <details class="panel ids">
      <summary>Olostep identifiers</summary>
      <dl class="dl">${ids
        .map(([k, list]) => `<dt>${k}</dt><dd>${list.length ? list.map((x) => `<code>${esc(x)}</code>`).join("<br>") : '<span class="hint">None</span>'}</dd>`)
        .join("")}</dl>
    </details>`;
}

// ---------------------------------------------------------------- how it was built
const LANGS = [
  ["node", "Node.js"],
  ["python", "Python"],
  ["curl", "cURL"],
];
const build = { guide: null, lang: localStorage.getItem("omm.codeLang") || "node" };

async function renderBuild() {
  const slug = state.slug;
  $("#buildScript").href = `/api/maps/${slug}/rebuild.mjs?download`;
  $("#buildSteps").innerHTML = '<li class="build-step"><span></span><div class="skeleton sk-row"></div></li>'.repeat(6);
  let g;
  try {
    g = await api(`/api/maps/${slug}/build`);
  } catch (err) {
    $("#buildSteps").innerHTML = `<li class="panel empty"><strong>Could not load the build guide</strong>${esc(err.message)}</li>`;
    return;
  }
  if (slug !== state.slug) return;
  build.guide = g;
  const s = g.summary;
  $("#buildLede").textContent = g.traced
    ? `Built in ${fmtDuration(s.ms)} from ${plural(s.searches, "Olostep search", "Olostep searches")}, ${plural(s.pages, "page")} read with Olostep and ${plural(s.claudeCalls, "AI call")}. Here is each step, with the code to do it yourself.`
    : "Here is each step that built this map, with the code to do it yourself. This map was made before call counts were recorded, so they are not shown.";
  const kpi = (label, value, sub) =>
    `<div class="panel kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  // Maps made before calls were counted have nothing to show here: no row of zeros.
  $("#buildKpis").classList.toggle("hidden", !g.traced && !s.ms);
  $("#buildKpis").innerHTML = [
    kpi("Total time", s.ms ? fmtDuration(s.ms) : "–", "search to finished map"),
    kpi("Olostep credits", nf.format(s.credits), g.traced ? `${plural(s.searches, "search", "searches")} · ${plural(s.pages, "page")}` : "web search and scraping"),
    kpi("AI calls", nf.format(s.claudeCalls), `${compact.format(s.tokens)} tokens · ${esc(s.model)}`),
    kpi("Steps", nf.format(g.steps.length), "each with code to copy"),
  ].join("");

  const svc = { olostep: "Olostep", claude: "Claude", ai: "AI model" };
  $("#buildSteps").innerHTML = g.steps
    .map((st, i) => {
      const services = [...new Set(st.calls.map((c) => c.service))];
      if (!services.length) services.push(st.code ? (st.key === "discover" || st.key === "read" ? "olostep" : "claude") : "local");
      const chips = [
        ...services.map((x) => (x === "local" ? "On your machine" : svc[x])),
        st.ms && fmtDuration(st.ms),
        st.credits && plural(st.credits, "credit"),
        st.tokens && `${compact.format(st.tokens)} tokens`,
      ]
        .filter(Boolean)
        .map((x) => `<span>${x}</span>`)
        .join("");
      const calls = st.calls.length
        ? `<div class="build-calls">${st.calls.map((c) => `${nf.format(c.count)} × ${esc(c.endpoint)}`).join(" · ")}</div>`
        : "";
      const code = st.code
        ? `<details class="build-code" data-step="${st.key}">
            <summary>${icon("chevron")}Show the code</summary>
            <div class="build-code-bar">
              <div class="segmented segmented-sm" role="radiogroup" aria-label="Language">${LANGS.map(
                ([k, label]) => `<label><input type="radio" name="lang-${st.key}" value="${k}"${k === build.lang ? " checked" : ""} /><span>${label}</span></label>`,
              ).join("")}</div>
              <button class="btn btn-sm" type="button" data-copy-step="${st.key}" data-icon="copy">Copy</button>
            </div>
            <pre><code></code></pre>
          </details>`
        : "";
      return `<li class="build-step">
        <span class="row-num" aria-hidden="true">${i + 1}</span>
        <div class="build-body">
          <div class="build-head"><h3>${esc(st.label)}</h3><div class="build-meta">${chips}</div></div>
          <p>${esc(st.what)}</p>
          ${calls}
          ${code}
        </div>
      </li>`;
    })
    .join("");
  hydrateIcons($("#buildSteps"));
  fillCode();
  $("#buildRunPosix").textContent = `${g.script.setup}\n${g.script.run}`;
  $("#buildRunWin").textContent = `${g.script.setup}\n$env:OLOSTEP_API_KEY="..."; $env:ANTHROPIC_API_KEY="..."; node ${g.script.file}`;
}

function fillCode() {
  for (const d of $$("#buildSteps .build-code")) {
    const st = build.guide.steps.find((x) => x.key === d.dataset.step);
    $("code", d).textContent = st.code[build.lang];
    for (const r of $$("input[type=radio]", d)) r.checked = r.value === build.lang;
  }
}

$("#buildSteps").addEventListener("change", (e) => {
  if (!e.target.matches("input[type=radio]")) return;
  build.lang = e.target.value; // one language for every step
  localStorage.setItem("omm.codeLang", build.lang);
  fillCode();
});
$("#buildSteps").addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy-step]");
  if (!b) return;
  const st = build.guide.steps.find((x) => x.key === b.dataset.copyStep);
  copyText(b, st.code[build.lang]);
});
for (const b of $$("[data-copy]")) b.addEventListener("click", () => copyText(b, $(`#${b.dataset.copy}`).textContent));

// ---------------------------------------------------------------- save
async function save() {
  if (!state.dirty || $("#saveBtn").disabled) return;
  const map = structuredClone(state.draft);
  map.categories.forEach((c) => c.companies.forEach((co) => delete co._orig));
  $("#saveBtn").disabled = true;
  $("#discardBtn").disabled = true;
  try {
    const r = await api(`/api/maps/${state.slug}`, { method: "PUT", body: JSON.stringify({ map }) });
    state.data = await api(`/api/maps/${state.slug}`);
    resetDraft();
    renderHeader();
    renderPoster();
    renderAll();
    refreshDrawer();
    loadMaps();
    toast(r.warnings?.length ? `Saved. ${r.warnings.join("; ")}` : "Saved. Poster and reports re-rendered.");
  } catch (err) {
    toast(`Could not save: ${err.message}`, { error: true });
  } finally {
    $("#saveBtn").disabled = false;
    $("#discardBtn").disabled = false;
  }
}
$("#saveBtn").addEventListener("click", save);
$("#discardBtn").addEventListener("click", async () => {
  const ok = await confirmDialog({
    title: "Discard changes?",
    body: `This drops ${plural(state.dirty, "unsaved change")} and restores the last saved map.`,
    ok: "Discard",
    danger: true,
  });
  if (!ok) return;
  resetDraft();
  renderAll();
  refreshDrawer();
});
window.addEventListener("beforeunload", (e) => {
  if (state.dirty) e.preventDefault();
});

// ---------------------------------------------------------------- header actions
setupMenu($("#dlBtn"), $("#dlMenu"));
setupMenu($("#moreBtn"), $("#moreMenu"));

$("#refreshBtn").addEventListener("click", async () => {
  if (state.dirty) return toast("Save or discard your changes before refreshing.", { error: true });
  const ok = await confirmDialog({
    title: "Refresh this map?",
    body: `Searches the web again and reads any new company sites. New companies are added and companies whose sites are gone are flagged. ${state.info?.hosted ? "This uses one of your free live runs for today" : "This uses Olostep credits"}; your category edits are kept.`,
    ok: "Refresh map",
  });
  if (!ok) return;
  try {
    const slug = state.slug;
    const query = state.data.map.query || state.data.map.title;
    const { jobId } = await api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "refresh", slug }) });
    state.data = null;
    followJob({ id: jobId, slug, query, kind: "refresh", startedAt: new Date().toISOString() });
  } catch (err) {
    toast(err.message, { error: true });
  }
});

// ---------------------------------------------------------------- share
const POWERED_BY = "Powered by Olostep";
const share = { info: null, net: "x", edited: { x: null, linkedin: null } };
const withCredit = (t) => (/powered by olostep/i.test(t) ? t : `${t.trimEnd()}\n\n${POWERED_BY}`);
// X counts every link as 23 characters.
const xLength = (t) => t.replace(/https?:\/\/\S+/g, "x".repeat(23)).length;

async function openShare() {
  const slug = state.slug;
  const base = `/api/maps/${slug}/share`;
  $("#shareDirty").classList.toggle("hidden", !state.dirty);
  $("#shareUrlError").hidden = true;
  $("#shareUrlNote").hidden = true;
  $("#sharePost").value = "";
  $("#shareEmbed").textContent = "";
  $("#shareDlg").showModal();
  try {
    // Fetching the info writes the share files first for maps made before sharing existed.
    share.info = await api(base);
  } catch (err) {
    $("#shareDlg").close();
    return toast(err.message, { error: true });
  }
  if (slug !== state.slug) return;
  const t = Date.now();
  $("#sharePreview").src = `${base}/preview.png?t=${t}`;
  $("#shareOpen").href = $("#shareOpenImg").href = `${base}/index.html`;
  $("#shareDlHtml").href = `${base}/index.html?download`;
  $("#shareDlPng").href = `${base}/preview.png?download`;
  $("#shareUrl").value = share.info.url ?? "";
  share.edited = { x: null, linkedin: null };
  renderShare();
}

function renderShare() {
  $("#sharePost").value = share.edited[share.net] ?? share.info.posts[share.net];
  $("#sharePostBtn").lastChild.textContent = share.net === "x" ? "Post on X" : "Post on LinkedIn";
  $("#shareEmbed").textContent = share.info.embed;
  countShare();
}

function countShare() {
  const text = withCredit($("#sharePost").value);
  const n = share.net === "x" ? xLength(text) : text.length;
  const limit = share.net === "x" ? 280 : 3000;
  const el = $("#shareCount");
  el.textContent = `${nf.format(n)} / ${nf.format(limit)}`;
  el.classList.toggle("over", n > limit);
}

/** The text that leaves the app: the credit is put back if it was edited out. */
function finalPost() {
  const text = withCredit($("#sharePost").value);
  if (text !== $("#sharePost").value) {
    $("#sharePost").value = text;
    share.edited[share.net] = text;
    countShare();
  }
  return text;
}

/** Copy feedback stays inside the dialog: toasts sit under a modal dialog and would not be seen. */
async function copyText(btn, text) {
  const label = btn.lastChild;
  const before = label.textContent;
  try {
    await navigator.clipboard.writeText(text);
    label.textContent = "Copied";
  } catch {
    label.textContent = "Press Ctrl+C";
    if (btn.id === "shareCopy") $("#sharePost").select();
  }
  clearTimeout(btn._t);
  btn._t = setTimeout(() => (label.textContent = before), 1600);
}

$("#shareBtn").addEventListener("click", openShare);
$("#shareClose").addEventListener("click", () => $("#shareDlg").close());
$("#shareDlg").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.close();
});
for (const r of $$('[name="shareNet"]')) {
  r.addEventListener("change", () => {
    share.net = r.value;
    renderShare();
  });
}
$("#sharePost").addEventListener("input", () => {
  share.edited[share.net] = $("#sharePost").value;
  countShare();
});
$("#shareCopy").addEventListener("click", (e) => copyText(e.currentTarget, finalPost()));
$("#shareEmbedCopy").addEventListener("click", (e) => copyText(e.currentTarget, share.info.embed));
$("#sharePostBtn").addEventListener("click", (e) => {
  const text = encodeURIComponent(finalPost());
  e.currentTarget.href =
    share.net === "x" ? `https://x.com/intent/post?text=${text}` : `https://www.linkedin.com/feed/?shareActive=true&text=${text}`;
});
$("#shareUrlForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#shareUrlError");
  const url = $("#shareUrl").value.trim();
  err.hidden = true;
  $("#shareUrlNote").hidden = true;
  if (url && !/^https?:\/\/[^\s/]+\.[^\s]+/i.test(url)) {
    err.textContent = "Use the full link of your hosted page, starting with https://";
    err.hidden = false;
    return $("#shareUrl").focus();
  }
  $("#shareUrlSave").disabled = true;
  try {
    share.info = await api(`/api/maps/${state.slug}/share`, { method: "PUT", body: JSON.stringify({ url }) });
    share.edited = { x: null, linkedin: null };
    $("#shareUrl").value = share.info.url ?? "";
    $("#sharePreview").src = `/api/maps/${state.slug}/share/preview.png?t=${Date.now()}`;
    renderShare();
    $("#shareUrlNote").textContent = url ? "Saved. Download index.html again so its link preview uses this link." : "Link removed.";
    $("#shareUrlNote").hidden = false;
  } catch (e2) {
    err.textContent = e2.message;
    err.hidden = false;
  } finally {
    $("#shareUrlSave").disabled = false;
  }
});

$("#deleteMapBtn").addEventListener("click", async () => {
  closeMenus();
  const title = state.data.map.query || state.data.map.title;
  const ok = await confirmDialog({
    title: `Delete “${title}”?`,
    body: "This deletes the map folder, including the poster, CSV, YAML and reports. It cannot be undone.",
    ok: "Delete map",
    danger: true,
  });
  if (!ok) return;
  try {
    await api(`/api/maps/${state.slug}`, { method: "DELETE" });
    setDirty(0);
    state.data = null;
    state.slug = null;
    await loadMaps();
    toast(`Deleted “${title}”`);
    go("#/");
  } catch (err) {
    toast(err.message, { error: true });
  }
});

$("#newMapBtn").addEventListener("click", () => {
  go("#/");
  if (!state.job) {
    $("#jobPanel").classList.add("hidden");
    setComposer(true);
  }
  $("#query").focus();
});

// ---------------------------------------------------------------- check my company
const CHECK_STEPS = [
  { key: "site", name: "Your site", desc: "Olostep reads your site" },
  { key: "competitors", name: "Find competitors", desc: "Search the web for who you compete with" },
  { key: "read", name: "Read competitors", desc: "Olostep reads their sites" },
  { key: "extract", name: "Extract", desc: "Pull out the facts" },
  { key: "compare", name: "Compare", desc: "Find gaps, then double-check them" },
];
const HOME_COPY = {
  map: {
    title: "Map any market",
    lede: "See who’s in it, sorted into categories, with a source for every fact.",
    doc: "New map",
  },
  check: {
    title: "See where your company is behind",
    lede: "Paste your website. See what competitors offer that your site doesn’t mention.",
    doc: "Check my company",
  },
};

function markNav(nav) {
  const from = $(".nav [aria-current='page']");
  $$("[data-nav]").forEach((a) => (a.dataset.nav === nav ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  slideLine(from, $(".nav [aria-current='page']"));
}

function setHomeMode(mode) {
  state.homeMode = mode;
  if (!$("#homeView").classList.contains("hidden")) markNav(mode === "check" ? "check" : "home");
  const check = mode === "check";
  $("#genForm").classList.toggle("hidden", check);
  $("#checkForm").classList.toggle("hidden", !check);
  $("#preview").classList.toggle("hidden", check);
  $("#checkSide").classList.toggle("hidden", !check);
  $("#homeTitle").textContent = HOME_COPY[mode].title;
  $("#homeLede").textContent = HOME_COPY[mode].lede;
  document.title = `${HOME_COPY[mode].doc} · Open Market Map`;
  renderRecent();
  renderChecksHome();
  renderCheckEstimate();
}
// Example rows for the check page: [capability, you, then three competitors].
$("#demoMatrix").innerHTML = [
  ["AI search", 0, 1, 1, 1, true],
  ["AI assistant", 0, 1, 1, 0, true],
  ["Public API", 1, 1, 0, 1],
  ["Self-hosting", 1, 0, 0, 0],
]
  .map(([name, you, a, b, c, ai]) => {
    const cell = (v) => (v ? `<span class="mx-yes" aria-label="Yes">${icon("check")}</span>` : '<span class="mx-no" aria-label="Not mentioned">–</span>');
    const verdict = !you ? '<span class="badge badge-bad">Gap</span>' : a + b + c === 0 ? '<span class="badge badge-good">You lead</span>' : "";
    return `<tr><td>${name}${ai ? '<span class="chip-ai">AI</span>' : ""} ${verdict}</td><td class="you-col">${cell(you)}</td><td>${cell(a)}</td><td>${cell(b)}</td><td>${cell(c)}</td></tr>`;
  })
  .join("");

/** Calibrated on live checks: 8 competitors took about 90 to 120 credits and about 1.5 minutes. */
function renderCheckEstimate() {
  if (state.info?.fake) {
    $("#checkEstimate").innerHTML = "";
    return;
  }
  const n = Number($("#checkCount").value);
  const credits = 40 + n * 9;
  const secs = 60 + n * 5;
  if (state.info?.hosted) return void ($("#checkEstimate").innerHTML = runsLeftHtml(`about ${Math.max(1, Math.round(secs / 60))} min`));
  $("#checkEstimate").innerHTML = `<span>Estimated <b>~${nf.format(Math.round(credits / 10) * 10)}</b> Olostep credits</span><span><b>about ${Math.max(1, Math.round(secs / 60))} min</b></span>`;
}
$("#checkCount").addEventListener("change", renderCheckEstimate);

function showCheckError(msg) {
  $("#checkError").textContent = msg;
  $("#checkError").classList.toggle("hidden", !msg);
  $("#checkUrl").setAttribute("aria-invalid", String(!!msg));
}
$("#checkUrl").addEventListener("input", () => showCheckError(""));

async function startCheck(body) {
  const { jobId, slug } = await api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "check", ...body }) });
  refreshRunsLeft();
  followJob({ id: jobId, slug, query: slug, kind: "check", startedAt: new Date().toISOString() });
}
$("#checkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("#checkUrl").value.trim();
  if (!url) {
    showCheckError("Enter your company's website, like acme.com.");
    return $("#checkUrl").focus();
  }
  const btn = $("#checkBtn");
  btn.disabled = true;
  try {
    await startCheck({ url, market: $("#checkMarket").value.trim(), competitors: Number($("#checkCount").value), region: $("#region").value });
  } catch (err) {
    if (err.status === 409 && err.body?.jobId) {
      toast(state.info?.hosted ? err.message : "That site is already being checked. Showing its progress.");
      const j = state.jobs.find((x) => x.id === err.body.jobId);
      if (j) followJob(j);
    } else {
      showCheckError(err.message);
      $("#checkUrl").focus();
    }
  } finally {
    btn.disabled = false;
  }
});

async function loadChecks() {
  state.checks = await api("/api/checks").catch(() => []);
  renderChecksHome();
}
function renderChecksHome() {
  const list = state.checks ?? [];
  $("#checksWrap").classList.toggle("hidden", !list.length || state.homeMode !== "check");
  $("#checksGrid").innerHTML = list
    .map(
      (c) => `<a class="check-card" href="#/check/${esc(c.domain)}">
      <span class="check-card-title">${esc(c.name)}</span>
      <span class="check-card-meta">${esc(c.domain)} · ${esc(c.market)}</span>
      <span class="check-card-stats"><b class="${c.aiGaps ? "bad" : ""}">${plural(c.aiGaps, "AI gap")}</b><span>${plural(c.behind, "gap")} in all</span><span>${esc(fmtAgo(c.checkedAt))}</span></span>
    </a>`,
    )
    .join("");
}

// The report
const IMPACT = { high: "High impact", medium: "Medium impact", low: "Low impact" };
const EFFORT = { small: "Small effort", medium: "Medium effort", large: "Large effort" };
const aiChip = (ai) => (ai ? `<span class="chip-ai">AI</span>` : "");
const srcA = (href, label) =>
  `<a class="src-chip" href="${esc(href)}" target="_blank" rel="noopener" title="Source: ${esc(href)}">${esc(label)}${icon("link")}</a>`;

async function openCheck(domain) {
  state.slug = null;
  showView("checkView");
  $("#checkBody").innerHTML = `<div class="skeleton sk-title"></div><div class="skeleton sk-line"></div><div class="kpis">${'<div class="kpi panel"><div class="skeleton sk-line"></div></div>'.repeat(4)}</div>${'<div class="skeleton sk-block"></div>'.repeat(2)}`;
  let r;
  try {
    r = await api(`/api/checks/${encodeURIComponent(domain)}`);
  } catch (err) {
    toast(err.status === 404 ? "That check no longer exists." : err.message, { error: true });
    return go("#/check");
  }
  state.check = r;
  renderCheck(r);
}

function gapList(gaps, empty) {
  if (!gaps.length) return `<div class="check-empty">${icon("check")}<span>${empty}</span></div>`;
  return `<ul class="rows gap-list">${gaps
    .map((g) => {
      const pct = Math.round((g.count / Math.max(g.total, 1)) * 100);
      return `<li>
        <h3>${esc(g.capability)}${aiChip(g.ai)}</h3>
        <div class="gap-share"><span class="gap-bar" aria-hidden="true"><i style="width:${pct}%"></i></span><span class="num">${g.count} of ${g.total}</span></div>
        <div class="gap-who">${g.competitors.map((c) => srcA(c.source, c.name)).join("")}</div>
      </li>`;
    })
    .join("")}</ul>`;
}

function renderCheck(r) {
  const you = r.you;
  document.title = `${you.name} vs. competitors · Open Market Map`;
  $("#checkCrumb").textContent = you.name;
  $("#checkTitle").textContent = `${you.name} vs. its competitors`;
  $("#checkMeta").innerHTML = [
    `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.domain)}</a>`,
    esc(r.market),
    plural(r.competitors.length, "competitor"),
    `Checked ${esc(fmtAgo(r.checkedAt))}`,
  ]
    .map((x) => `<span>${x}</span>`)
    .join("");
  $("#checkDownload").href = `/api/checks/${encodeURIComponent(r.domain)}/report.md?download`;
  const ai = r.behind.filter((g) => g.ai);
  const other = r.behind.filter((g) => !g.ai);
  const kpi = (label, value, sub, cls = "") =>
    `<div class="panel kpi ${cls}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  const found = r.verified.filter((v) => v.found);
  const names = r.competitors.map((c) => c.name);

  $("#checkBody").innerHTML = `
    <section class="panel check-summary">
      <p>${esc(r.summary)}</p>
    </section>
    <div class="kpis check-kpis">
      ${kpi("AI gaps", nf.format(ai.length), "AI competitors show that your site doesn't mention", ai.length ? "kpi-bad" : "kpi-good")}
      ${kpi("Other gaps", nf.format(other.length), "Other things competitors show")}
      ${kpi("You lead on", nf.format(r.leads.length), "Shown by few or no competitors", r.leads.length ? "kpi-good" : "")}
      ${kpi("Competitors read", nf.format(r.competitors.length), `${plural(r.cost.pagesRead, "page")} read with Olostep`)}
    </div>

    <section class="check-section" aria-labelledby="chkAi">
      <h2 id="chkAi">AI your competitors use that your site doesn't mention</h2>
      ${ai.length ? `<p class="muted">How many of them show it, and the page where we found it.</p>` : ""}
      ${gapList(ai, "No AI gaps: your site shows every AI capability your competitors do.")}
    </section>

    <section class="check-section" aria-labelledby="chkBehind">
      <h2 id="chkBehind">Where you're behind</h2>
      ${other.length ? `<p class="muted">Other things they show that your site doesn't mention.</p>` : ""}
      ${gapList(other, "Nothing else: your site shows everything else your competitors do.")}
    </section>

    <section class="check-section" aria-labelledby="chkImprove">
      <h2 id="chkImprove">What to improve first</h2>
      ${
        r.improvements.length
          ? `<ol class="rows imp-list">${r.improvements
              .map(
                (i, n) => `<li>
          <span class="row-num" aria-hidden="true">${n + 1}</span>
          <div class="imp-body">
            <h3>${esc(i.title)}${aiChip(i.ai)}</h3>
            <p>${esc(i.why)}</p>
            ${i.steps.length ? `<ul class="imp-steps">${i.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
            ${i.title.toLowerCase().includes(i.capability.toLowerCase()) ? "" : `<p class="hint">About: ${esc(i.capability)}</p>`}
          </div>
          <div class="imp-meta"><span class="badge impact-${esc(i.impact)}">${IMPACT[i.impact] ?? esc(i.impact)}</span><span class="hint">${EFFORT[i.effort] ?? esc(i.effort)}</span></div>
        </li>`,
              )
              .join("")}</ol>`
          : `<div class="check-empty">${icon("check")}<span>Nothing urgent to improve against these competitors.</span></div>`
      }
    </section>

    <section class="check-section" aria-labelledby="chkLead">
      <h2 id="chkLead">Where you lead</h2>
      ${
        r.leads.length
          ? `<ul class="rows gap-list">${r.leads
              .map(
                (l) => `<li><h3>${esc(l.capability)}${aiChip(l.ai)}</h3>
            <span class="hint">${l.others === 0 ? "No competitor shows this" : `Only ${plural(l.others, "competitor")} ${l.others === 1 ? "shows" : "show"} this`}</span>
            ${srcA(l.source, "Your page")}</li>`,
              )
              .join("")}</ul>`
          : `<div class="check-empty"><span>Nothing you show is rare among these competitors yet.</span></div>`
      }
    </section>

    ${
      found.length
        ? `<section class="check-section" aria-labelledby="chkVerified">
      <h2 id="chkVerified">Double-checked on your site</h2>
      <p class="muted">Before reporting a gap, we searched for it on your own site. These turned out to be there, so they are not counted as gaps:</p>
      <ul class="rows verified-list">${found
        .map((v) => `<li>${icon("check")}<span><strong>${esc(v.capability)}</strong>${v.quote ? ` “${esc(v.quote)}”` : ""}</span>${srcA(v.source, "Your page")}</li>`)
        .join("")}</ul>
    </section>`
        : ""
    }

    <section class="check-section" aria-labelledby="chkMatrix">
      <h2 id="chkMatrix">Capability by capability</h2>
      <div class="table-wrap check-matrix"><table class="grid">
        <thead><tr><th>Capability</th><th class="you-col">You</th>${names.map((n) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
        <tbody>${r.capabilities
          .map((c) => {
            const has = new Map(c.competitors.map((x) => [x.domain, x.source]));
            const yes = (href) => `<a class="mx-yes" href="${esc(href)}" target="_blank" rel="noopener" title="Source: ${esc(href)}" aria-label="Yes, see source">${icon("check")}</a>`;
            const no = `<span class="mx-no" aria-label="Not mentioned">–</span>`;
            return `<tr><td><span class="mx-cap">${esc(c.name)}${aiChip(c.ai)}</span></td><td class="you-col">${c.you.has ? yes(c.you.source) : no}</td>${r.competitors
              .map((x) => `<td>${has.has(x.domain) ? yes(has.get(x.domain)) : no}</td>`)
              .join("")}</tr>`;
          })
          .join("")}</tbody>
      </table></div>
    </section>

    <section class="check-section" aria-labelledby="chkComp">
      <h2 id="chkComp">Your competitors</h2>
      <div class="table-wrap check-comp"><table class="grid">
        <thead><tr><th>Company</th><th>What it does</th><th>Pricing</th><th>Audience</th><th>Open source</th></tr></thead>
        <tbody>
          <tr class="fit-you"><td><strong>${esc(you.name)}</strong> <span class="fit-you-tag">You</span></td><td>${fitFact(you.description)}</td><td>${fitFact(you.pricing, (v) => PRICING[v] ?? v)}</td><td>${fitFact(you.audience)}</td><td>${fitFact(you.openSource, (v) => OSS[v] ?? v)}</td></tr>
          ${r.competitors
            .map(
              (c) =>
                `<tr><td><a class="fit-co" href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a><div class="hint">${esc(c.domain)}</div></td><td>${fitFact(c.description)}</td><td>${fitFact(c.pricing, (v) => PRICING[v] ?? v)}</td><td>${fitFact(c.audience)}</td><td>${fitFact(c.openSource, (v) => OSS[v] ?? v)}</td></tr>`,
            )
            .join("")}
        </tbody>
      </table></div>
    </section>

    <footer class="check-foot">
      <p>“Not mentioned” means the pages we read don't show it, not that you don't offer it. We read ${plural(r.cost.pagesRead, "page")} across ${plural(r.competitors.length + 1, "site")} and double-checked every gap on your own site, but check before you act.</p>
      <div class="check-foot-row">
        <span class="about-pill"><i aria-hidden="true"></i>Powered by Olostep</span>
        <button class="btn" type="button" id="checkMapMarket" data-icon="plus">Map the whole ${esc(r.market)} market</button>
      </div>
    </footer>`;
  hydrateIcons($("#checkBody"));
  grow($$("#checkBody .gap-bar i"));
}

$("#checkBody").addEventListener("click", (e) => {
  if (!e.target.closest("#checkMapMarket") || !state.check) return;
  go("#/");
  $("#query").value = state.check.market;
  validateQuery(false);
  renderEstimate();
});
$("#checkAgain").addEventListener("click", async () => {
  const r = state.check;
  if (!r) return;
  try {
    await startCheck({ url: r.url, market: r.market, competitors: Math.max(5, r.competitors.length) });
  } catch (err) {
    toast(err.message, { error: true });
  }
});
$("#checkDelete").addEventListener("click", async () => {
  const r = state.check;
  if (!r) return;
  const ok = await confirmDialog({ title: `Delete the check of ${r.you.name}?`, body: "The report is removed from your maps folder. You can run the check again at any time.", ok: "Delete", danger: true });
  if (!ok) return;
  try {
    await api(`/api/checks/${encodeURIComponent(r.domain)}`, { method: "DELETE" });
  } catch (err) {
    return toast(err.message, { error: true });
  }
  state.check = null;
  await loadChecks();
  toast(`Deleted the check of ${r.you.name}`);
  go("#/check");
});

// ---------------------------------------------------------------- where do I fit?
const fit = { slug: null, list: [], result: null, net: "x", busy: false };
const FIT_HINT = "Reads the homepage plus the pricing and about pages (up to 3 Olostep credits) and takes about 20 seconds.";
const unknownVal = (v) => !v || /^(unknown|not stated|n\/a|none)$/i.test(String(v).trim());

/** A fact from the checked site, linked to the page it came from. Unknown values get no link. */
function fitFact(f, label = (v) => v) {
  if (!f || unknownVal(f.value)) return `<span class="muted">Not stated</span>`;
  const src = f.source ? ` <a class="src-link" href="${esc(f.source)}" target="_blank" rel="noopener" title="Source: ${esc(f.source)}" aria-label="Source">${icon("link")}</a>` : "";
  return `${esc(label(f.value))}${src}`;
}
const plainFact = (v, label = (x) => x) => (unknownVal(v) ? `<span class="muted">Not stated</span>` : esc(label(v)));

/** Loads earlier checks for this map; shows the newest unless one is already open. */
async function renderFit() {
  const slug = state.slug;
  let list = [];
  try {
    list = await api(`/api/maps/${slug}/fit`);
  } catch {
    list = [];
  }
  if (slug !== state.slug) return;
  if (fit.slug !== slug) {
    fit.slug = slug;
    fit.result = null;
    $("#fitUrl").value = "";
    showFitError("");
  }
  fit.list = list;
  if (!fit.result || !list.some((r) => r.domain === fit.result.domain)) fit.result = list[0] ?? null;
  drawFit();
  drawFitHistory();
}

function showFitError(msg) {
  $("#fitError").textContent = msg;
  $("#fitError").classList.toggle("hidden", !msg);
  $("#fitUrl").setAttribute("aria-invalid", String(!!msg));
}

function drawFit() {
  const r = fit.result;
  const box = $("#fitResult");
  if (!r) {
    box.innerHTML = "";
    return;
  }
  const c = r.company;
  const png = `/api/maps/${state.slug}/fit/${encodeURIComponent(r.domain)}.png?v=${encodeURIComponent(r.checkedAt)}`;
  const top3 = r.competitors.slice(0, 3).map((k) => k.name).join(", ");
  box.innerHTML = `
  <section class="fit-result">
    <header class="fit-head">
      <div>
        <p class="fit-eyebrow">Where it fits</p>
        <h3>${esc(c.name)} <a class="fit-domain" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.domain)}</a></h3>
        ${unknownVal(c.description.value) ? "" : `<p class="muted">${fitFact(c.description)}</p>`}
      </div>
      <p class="hint">Checked ${esc(fmtAgo(r.checkedAt))} · ${plural(r.cost.pagesRead, "page")} read · ${
        r.cost.olostepCredits ? plural(r.cost.olostepCredits, "Olostep credit") : "from the 7-day page cache, no Olostep credits"
      }</p>
    </header>
    ${r.onMap ? `<p class="fit-note">${icon("check")}<span>Already on this map, in ${esc(r.onMap)}.</span></p>` : ""}
    <div class="fit-grid">
      <div class="panel fit-cat">
        <span class="fit-label">Category</span>
        <div class="fit-cat-name">${esc(r.category.name)}</div>
        <p>${esc(r.category.reason)}</p>
        <p class="hint">${
          r.category.others ? `${plural(r.category.others, "other company", "other companies")} in this category` : "No other company on this map is in this category"
        }${r.category.confidence < 0.6 ? " · it could also fit elsewhere" : ""}</p>
        ${
          r.standouts.length
            ? `<span class="fit-label">What stands out</span><ul class="fit-standouts">${r.standouts.map((s) => `<li>${icon("check")}<span>${esc(s)}</span></li>`).join("")}</ul>`
            : ""
        }
      </div>
      <figure class="panel fit-card">
        <img src="${png}" alt="Card: ${esc(c.name)} in ${esc(r.category.name)}${top3 ? `, next to ${esc(top3)}` : ""}. Powered by Olostep." />
        <figcaption><a class="btn btn-sm" href="${png}&download" data-icon="download">Download card</a><span class="hint">1200 × 630, for X, LinkedIn and Slack</span></figcaption>
      </figure>
    </div>
    <div class="panel fit-compare">
      <div class="panel-head"><h4>Side by side with the closest competitors</h4></div>
      <div class="table-wrap"><table class="grid">
        <thead><tr><th>Company</th><th>Category</th><th>Type</th><th>Pricing</th><th>Audience</th><th>Open source</th></tr></thead>
        <tbody>
          <tr class="fit-you"><td><strong>${esc(c.name)}</strong> <span class="fit-you-tag">You</span></td><td>${esc(r.category.name)}</td><td>${fitFact(c.productType)}</td><td>${fitFact(c.pricing, (v) => PRICING[v] ?? v)}</td><td>${fitFact(c.audience)}</td><td>${fitFact(c.openSource, (v) => OSS[v] ?? v)}</td></tr>
          ${r.competitors
            .map(
              (k) =>
                `<tr><td><a class="fit-co" href="${esc(k.url)}" target="_blank" rel="noopener">${esc(k.name)}</a><div class="hint">${esc(k.why)}</div></td><td>${esc(k.category)}</td><td>${plainFact(k.productType)}</td><td>${plainFact(k.pricing, (v) => PRICING[v] ?? v)}</td><td>${plainFact(k.audience)}</td><td>${plainFact(k.openSource, (v) => OSS[v] ?? v)}</td></tr>`,
            )
            .join("")}
        </tbody>
      </table></div>
    </div>
    <div class="panel fit-post">
      <div class="panel-head"><h4>Post it</h4>
        <div class="segmented segmented-sm" role="radiogroup" aria-label="Network">
          <label><input type="radio" name="fitNet" value="x" ${fit.net === "x" ? "checked" : ""} /><span>X</span></label>
          <label><input type="radio" name="fitNet" value="linkedin" ${fit.net === "linkedin" ? "checked" : ""} /><span>LinkedIn</span></label>
        </div>
      </div>
      <textarea id="fitPost" class="input share-post" aria-label="Post text"></textarea>
      <div class="fit-post-bar">
        <span class="hint" id="fitCount"></span>
        <span class="spacer"></span>
        <button class="btn btn-sm" type="button" id="fitCopy" data-icon="copy">Copy</button>
        <a class="btn btn-sm" id="fitPostBtn" href="#" target="_blank" rel="noopener" data-icon="external">Post on X</a>
      </div>
      <p class="hint">Every post includes “Powered by Olostep”. Download the card above to attach it as the image.</p>
    </div>
  </section>`;
  hydrateIcons(box);
  fillFitPost();
}

function fillFitPost() {
  if (!fit.result) return;
  $("#fitPost").value = fit.result.posts[fit.net];
  $("#fitPostBtn").lastChild.textContent = fit.net === "x" ? "Post on X" : "Post on LinkedIn";
  countFit();
}
function countFit() {
  const text = withCredit($("#fitPost").value);
  const n = fit.net === "x" ? xLength(text) : text.length;
  const max = fit.net === "x" ? 280 : 3000;
  const el = $("#fitCount");
  el.textContent = `${nf.format(n)} / ${nf.format(max)}`;
  el.classList.toggle("over", n > max);
}

function drawFitHistory() {
  const list = fit.list;
  $("#fitHistoryWrap").classList.toggle("hidden", !list.length);
  $("#fitHistory").innerHTML = list
    .map(
      (r) => `<div class="fit-history-item${fit.result?.domain === r.domain ? " active" : ""}">
      <button type="button" class="fit-history-open" data-fit-open="${esc(r.domain)}"${fit.result?.domain === r.domain ? ' aria-current="true"' : ""}><strong>${esc(r.company.name)}</strong><span>${esc(r.domain)} · ${esc(r.category.name)} · ${esc(fmtAgo(r.checkedAt))}</span></button>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-fit-del="${esc(r.domain)}" aria-label="Remove ${esc(r.company.name)}" title="Remove" data-icon="trash"></button>
    </div>`,
    )
    .join("");
  hydrateIcons($("#fitHistory"));
}

function setFitBusy(on) {
  fit.busy = on;
  const btn = $("#fitGo");
  btn.disabled = on;
  btn.innerHTML = on ? `<span class="spinner spinner-sm"></span>Checking…` : "Check where it fits";
  $("#fitUrl").readOnly = on;
  $("#fitHint").textContent = on ? "Reading the site with Olostep and placing it on the map. This takes about 20 seconds." : FIT_HINT;
}

$("#fitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (fit.busy) return;
  const url = $("#fitUrl").value.trim();
  if (!url) return showFitError("Enter your company's website, like acme.com.");
  if (state.dirty) return showFitError("Save your changes first, so the check compares against the latest map.");
  showFitError("");
  const slug = state.slug;
  setFitBusy(true);
  try {
    const r = await api(`/api/maps/${slug}/fit`, { method: "POST", body: JSON.stringify({ url }) });
    if (slug !== state.slug) return;
    fit.result = r;
    fit.list = [r, ...fit.list.filter((x) => x.domain !== r.domain)];
    drawFit();
    drawFitHistory();
    $("#fitResult .fit-head h3")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    if (slug === state.slug) showFitError(err.message);
  } finally {
    setFitBusy(false);
    refreshRunsLeft();
  }
});
$("#fitUrl").addEventListener("input", () => showFitError(""));

$("#fitResult").addEventListener("change", (e) => {
  if (e.target.name !== "fitNet") return;
  fit.net = e.target.value;
  fillFitPost();
});
$("#fitResult").addEventListener("input", (e) => e.target.id === "fitPost" && countFit());
$("#fitResult").addEventListener("click", (e) => {
  const copy = e.target.closest("#fitCopy");
  if (copy) return copyText(copy, withCredit($("#fitPost").value));
  const post = e.target.closest("#fitPostBtn");
  if (post) {
    // The credit goes back in if it was deleted while editing.
    const text = encodeURIComponent(withCredit($("#fitPost").value));
    post.href = fit.net === "x" ? `https://x.com/intent/post?text=${text}` : `https://www.linkedin.com/feed/?shareActive=true&text=${text}`;
  }
});
$("#fitHistory").addEventListener("click", async (e) => {
  const open = e.target.closest("[data-fit-open]");
  if (open) {
    fit.result = fit.list.find((r) => r.domain === open.dataset.fitOpen) ?? null;
    drawFit();
    drawFitHistory();
    return;
  }
  const del = e.target.closest("[data-fit-del]");
  if (!del) return;
  const r = fit.list.find((x) => x.domain === del.dataset.fitDel);
  if (!r) return;
  const ok = await confirmDialog({ title: `Remove ${r.company.name}?`, body: "Its result and card are deleted from this map's folder. You can check it again at any time.", ok: "Remove", danger: true });
  if (!ok) return;
  try {
    await api(`/api/maps/${state.slug}/fit/${encodeURIComponent(r.domain)}`, { method: "DELETE" });
  } catch (err) {
    return toast(err.message, { error: true });
  }
  fit.list = fit.list.filter((x) => x.domain !== r.domain);
  if (fit.result?.domain === r.domain) fit.result = fit.list[0] ?? null;
  drawFit();
  drawFitHistory();
});

// ---------------------------------------------------------------- keyboard
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    if (state.dirty) {
      e.preventDefault();
      save();
    }
    return;
  }
  if (e.key === "Escape") {
    if ($("dialog[open]")) return; // the dialog closes itself
    const menuOpen = $(".menu.open");
    closeMenus();
    tip.hidden = true;
    if (!menuOpen) closeDrawer();
    return;
  }
  if (e.key === "/" && !isTyping(document.activeElement) && !$("#mapView").classList.contains("hidden")) {
    e.preventDefault();
    if (state.tab === "companies") return $("#filter").focus();
    if (state.tab !== "map") $('[data-tab="map"]').click();
    $("#boardFind").focus();
  }
  if (drawer.domain && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !isTyping(document.activeElement) && !$("dialog[open]") && !e.target.closest?.("[role=tablist]")) {
    e.preventDefault();
    stepDrawer(e.key === "ArrowRight" ? 1 : -1);
  }
});

// ---------------------------------------------------------------- boot
hydrateIcons();
renderTags();
// Show the page the link points to while its data loads, not the home page.
{
  const r = parseHash(location.hash);
  if (r.view === "home") setHomeMode(r.mode ?? "map");
  showView(`${r.view}View`);
  if (r.view === "map") $("#mapView").classList.add("loading");
  if (r.view === "maps") $("#mapList").innerHTML = '<div class="skeleton sk-card"></div>'.repeat(3);
}
(async () => {
  try {
    const [info] = await Promise.all([api("/api/info"), loadMaps(), loadJobs(), loadChecks()]);
    state.info = info;
    renderEnv();
    if (!$("#aboutView").classList.contains("hidden")) renderAbout();
    renderEstimate();
    renderCheckEstimate();
    renderSidebar();
    $("#homeView").classList.remove("booting");
    // Reattach to a job that is still running (e.g. after a page reload).
    route();
  } catch (err) {
    $("#homeView").classList.remove("booting");
    toast(`Could not reach the server: ${err.message}`, { error: true });
  }
})();
setInterval(() => {
  if (state.jobs.some((j) => j.status === "running")) loadJobs();
}, 5000);
