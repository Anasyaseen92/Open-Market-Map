// The moving ground behind every page: a few long, thin lines that drift like height lines on a map.
// Each is one smooth curve. It stops when hidden or paused, and is a still picture for reduced motion.
const LINES = 16;
const STEP = 48;
const INK = "15, 122, 82";

/** `button` pauses it, and the choice is remembered. */
export function createBackdrop(canvas, button) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const ctx = canvas.getContext("2d");
  let W = 0;
  let H = 0;
  let time = 8;
  let last = 0;
  let raf = 0;
  let on = true;
  try {
    on = localStorage.getItem("omm-motion") !== "off";
  } catch {}

  // Swings are kept in proportion to the width, so a phone gets gentle waves and not steep stripes.
  const y = (x, k) => {
    const swing = Math.min(H, W * 0.6);
    return (
    H * (0.3 + 0.62 * k) +
    Math.sin(x * 0.0021 + time * 0.16 + k * 1.7) * swing * 0.1 +
    Math.sin(x * 0.0043 - time * 0.11 + k * 3.1) * swing * 0.035 -
    (x / W - 0.5) * swing * 0.22
    );
  };

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.lineWidth = 1.25;
    for (let n = 0; n < LINES; n++) {
      const k = n / (LINES - 1);
      ctx.beginPath();
      ctx.moveTo(-STEP, y(-STEP, k));
      // Curves through the midpoints, so there are no corners at any size.
      for (let x = 0; x <= W + STEP; x += STEP) {
        const at = y(x, k);
        ctx.quadraticCurveTo(x, at, x + STEP / 2, (at + y(x + STEP, k)) / 2);
      }
      // Strongest in the middle of the band, gone at its edges.
      ctx.strokeStyle = `rgba(${INK}, ${(0.32 * Math.sin(Math.PI * (0.08 + 0.84 * k))).toFixed(3)})`;
      ctx.stroke();
    }
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    time += Math.min(now - last, 50) / 1000;
    last = now;
    draw();
  }
  function sync() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (on && W && !still.matches) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  new ResizeObserver(() => {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    const scale = Math.min(devicePixelRatio || 1, 2);
    canvas.width = W * scale;
    canvas.height = H * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (W) draw();
    sync();
  }).observe(canvas);
  const label = () => {
    button.hidden = still.matches;
    button.textContent = on ? "Pause background" : "Play background";
  };
  button.addEventListener("click", () => {
    on = !on;
    try {
      localStorage.setItem("omm-motion", on ? "on" : "off");
    } catch {}
    label();
    sync();
  });
  still.addEventListener("change", () => (label(), sync()));
  label();
}
