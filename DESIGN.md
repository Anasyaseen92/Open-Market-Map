# Design direction

Open Market Map is a research tool. Founders, marketers and analysts use it to see who is in a market and to check each claim at its source. It should read like a well-made reference report: calm, exact and quick to scan.

## Rules

1. **Rows for information, cards for objects.** A card is something you can open, drag or pick: a company, a saved map, a dialog. Facts, steps and lists are rows separated by a thin line.
2. **One main action per view.** It is the only solid green button on the screen.
3. **Colour has a job.** Green: actions, links and "yes". Red: missing, or an error. Amber: needs a look. Category colours appear only as a small badge, a bar or a faint tint. Colour never carries meaning without words or an icon.
4. **Say it once.** If a heading says it, the rows below do not repeat it.
5. **No decoration without a reason.** No icon tiles, no "01 02 03" badges, no gradients or glow. The one exception is the slow line background, which stays behind the content and can be paused.

## Tokens

They live at the top of `ui/style.css`. Use them instead of new values.

| What | Values |
| --- | --- |
| Type | Geist for everything, Geist Mono for code and file names. 12, 13, 14, 16, 20, 24, 32 and one display size |
| Weights | 400 text, 500 labels and large titles, 600 names and headings |
| Space | 4, 8, 12, 16, 24, 32, 48, 64 |
| Corners | 4, 6, 8, 12, 16. An inner corner is the outer one minus the gap |
| Motion | 120 ms press, 160 ms small, 240 ms panels, `cubic-bezier(0.23, 1, 0.32, 1)`. Pages and cards arrive in under half a second. Only `transform` and `opacity` move, and only to show where something came from or how big it is (`ui/motion.js`) |

## Layout

- Up to 1440px wide, with 32px side margins (16px on phones).
- The home page is one centred column: the question, then one row of a real map. Settings sit behind Options.
- Reference pages put the title on top and use the full width below it: three columns, two on tablets, one on phones. Never an empty side column.
- The header is light mint glass; the current page is a white pill.
- Tables may scroll sideways inside their own frame. The page never does.

## Every screen needs

- Loading that has the shape of what is coming, on the right page from the first frame.
- An empty state with one short reason and one thing to do.
- Errors that say what happened and what to do next.
- A visible focus ring, 44px touch targets on phones and 4.5:1 text contrast.
- Nothing moving for people who ask for reduced motion.
