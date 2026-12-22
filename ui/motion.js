// Movement that explains something: where a page came from, where a company went, how big a share is.
// Only transform and opacity move, and nothing moves for people who ask for reduced motion.
const still = matchMedia("(prefers-reduced-motion: reduce)");
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** Things arrive one after another, in reading order. Everything is in place within half a second. */
export function arrive(items) {
  if (still.matches) return;
  [...items].forEach((el, i) =>
    el.animate([{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 360, delay: Math.min(i * 45, 270), easing: EASE, fill: "backwards" }),
  );
}

/** Bars fill from the left, each one when it scrolls into view. */
export function grow(bars) {
  if (still.matches) return;
  const seen = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e, i) => {
      seen.unobserve(e.target);
      e.target.style.transformOrigin = "left";
      e.target.animate([{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 640, delay: 80 + Math.min(i * 40, 240), easing: EASE, fill: "backwards" });
    });
  });
  [...bars].forEach((b) => seen.observe(b));
}

/** The line under the current tab slides over from the one before it. */
export function slideLine(from, to) {
  if (still.matches || !from || !to || from === to) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  if (!a.width || !b.width) return;
  to.animate([{ transformOrigin: "left", transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transformOrigin: "left", transform: "none" }], {
    duration: 320,
    easing: EASE,
    pseudoElement: "::after",
  });
}

const places = (items) => new Map([...items].filter((el) => el.offsetParent).map((el) => [el.dataset.domain, el.getBoundingClientRect()]));
/** Redraws a board, then lets every company travel from its old place to its new one. */
export function rearrange(board, redraw) {
  const before = still.matches ? new Map() : places(board.querySelectorAll("[data-domain]"));
  redraw();
  if (!before.size) return;
  for (const el of board.querySelectorAll("[data-domain]")) {
    const a = before.get(el.dataset.domain);
    if (!a || !el.offsetParent) continue;
    const b = el.getBoundingClientRect();
    const dx = a.left - b.left;
    const dy = a.top - b.top;
    if (Math.abs(dx) + Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 420, easing: EASE });
  }
}
