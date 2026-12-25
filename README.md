<div align="center">

# Open Market Map

**Turn one phrase into a sourced map of every company in a market, or check your own company against its competitors.**
**Built from the live web with [Olostep](https://www.olostep.com/?utm_source=open-market-map&utm_medium=readme).**

[![CI](https://github.com/Anasyaseen92/Open-Market-Map/actions/workflows/ci.yml/badge.svg)](https://github.com/Anasyaseen92/Open-Market-Map/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Powered by Olostep](https://img.shields.io/badge/powered%20by-Olostep-4f46e5.svg)](https://www.olostep.com/?utm_source=open-market-map&utm_medium=readme)

[Quick start](#quick-start) · [Features](#features) · [How it works](#how-it-works) · [Contributing](CONTRIBUTING.md)

</div>

---

## What is it?

Open Market Map is an open-source tool that researches a market for you. Type a phrase such as `"AI web scraping"`. It searches the web, reads each company's own website, and returns a poster of 50 to 150 companies sorted into categories, with a CSV and a gap report.

Or paste your own website. It finds the companies you compete with, reads their sites, and tells you where you're behind, **especially the AI features your competitors show that your site doesn't mention**, what to improve first, and where you lead.

Every fact links to the page it was read from, so you can check any claim in one click. Nothing is guessed: if a site doesn't say something, the map says "Not stated".

It runs on your own machine, as a web app or from the command line, with your own API keys. You can try everything in **demo mode, with no keys at all**.

## Features

| | |
|---|---|
| 🗺️ **Market maps** | One phrase in; a 1600×900 poster of 50 to 150 companies in 5 to 10 categories out, with a sourced CSV, an editable YAML file and a gap report. |
| 🔍 **Check my company** | Paste your website. You get your AI gaps, everything else you're behind on, steps to improve ranked by impact, and where you lead. Every gap is double-checked on your own site before it's reported. |
| 📍 **Where do I fit?** | Place any company on an existing map: its category, its 5 closest competitors and what makes it stand out. |
| ✏️ **Edit, then re-draw for free** | Move companies, rename categories and fix facts in the web UI or in `map.yaml`. Re-drawing makes no API calls. |
| 📣 **Share** | A self-contained interactive page, a link-preview card, ready-to-post text for X and LinkedIn, and an embed snippet. |
| 🔁 **Refresh** | A month later, find new companies and flag the ones whose sites have gone. |
| 🧪 **Demo mode** | `--fake` runs the whole app on built-in made-up companies, with no keys and no network. |
| 📜 **Readable rebuild script** | Each map comes with `rebuild.mjs`, the whole pipeline in one file, to run again or learn from. |

## Quick start

You need [Node.js](https://nodejs.org) 20 or later.

```bash
git clone https://github.com/Anasyaseen92/Open-Market-Map.git
cd Open-Market-Map
npm install
```

### Try it with no keys (demo mode)

```bash
npm run ui:fake          # open http://127.0.0.1:4317
```

### Use real data

Get a free [Olostep API key](https://www.olostep.com/?utm_source=open-market-map&utm_medium=readme) for web search and page reading, and a key for at least one AI model: Gemini, Groq or Anthropic. Then:

```bash
export OLOSTEP_API_KEY=...
export GEMINI_API_KEY=...        # tried first
export GROQ_API_KEY=...          # used if Gemini fails
export ANTHROPIC_API_KEY=...     # used last (or sign in with: ant auth login)
npm run ui                       # open http://127.0.0.1:4317
```

On Windows PowerShell, use `$env:OLOSTEP_API_KEY="..."`. You can also put the keys in a `.env` file in the project folder; it's already ignored by git, so it won't be committed.

### Use the command line

```bash
npm run build && npm link        # once: installs the `open-market-map` command

open-market-map "AI web scraping" --max 100          # make a map
open-market-map check yourcompany.com                # check your company
open-market-map render ./maps/ai-web-scraping/map.yaml
open-market-map refresh ./maps/ai-web-scraping
```

Add `--fake` to any command to use demo data. Without `npm link`, use `npm run dev -- <command>`, for example `npm run dev -- check yourcompany.com --fake`.

### Run with Docker

```bash
docker build -t open-market-map .
```

Try it with no keys (demo mode):

```bash
docker run --rm -p 127.0.0.1:4317:4317 open-market-map ui --fake --host 0.0.0.0 --out /app/maps
```

Use real data. Pass your keys with `-e` when you start the container; they are never baked into the image, so don't put them in the Dockerfile or in a file you copy into it:

```bash
docker run --rm -p 127.0.0.1:4317:4317 \
  -e OLOSTEP_API_KEY=... \
  -e ANTHROPIC_API_KEY=... \
  -v omm-maps:/app/maps \
  open-market-map
```

Then open http://127.0.0.1:4317. The `-v omm-maps:/app/maps` volume keeps your maps when the container stops. Inside a container the server has to listen on `0.0.0.0` to be reachable, so the image starts it with `--host 0.0.0.0`; the default outside Docker stays `127.0.0.1`. Publishing the port as `127.0.0.1:4317:4317` keeps it reachable from your machine only. The container runs as the unprivileged `node` user.

## Web UI

```bash
open-market-map ui                       # http://127.0.0.1:4317
open-market-map ui --open --port 8080 --out ./maps
```

- **Map a market:** enter a phrase and choose the number of companies, the search depth, fixed or automatic categories, the region and the theme. Progress streams live through each step.
- **Check company:** paste your website and pick 5, 8 or 12 competitors. Saved checks are listed on the same screen.
- **Map:** every company as a tile, grouped and coloured by category. Search or highlight (open source, free to start, to review), click a company for its facts and sources, and drag it to another category. Left and right arrows step through companies.
- **Companies, Categories, Poster:** filter companies, move them between categories, fix pricing, add or remove companies, rename categories, and view the poster. Every fact links to its source page.
- **Save & re-render:** writes `map.yaml` and redraws everything, with no web calls.
- **Gaps / How it was built:** crowded and thin categories; each step with its code, credits, tokens and timings.
- **Where do I fit?:** place a company on the open map. Each check reads up to 3 pages, and pages are cached for 7 days.
- **Share and Download:** share page, posts, embed; PNG, SVG, CSV, YAML, gaps.md and run.json.

The server listens on `127.0.0.1` only by default, so your maps and keys stay on your machine. Use `--host` only when you need another address, such as inside a container.

### Try it online

[open-marketmap.vercel.app](https://open-marketmap.vercel.app/) runs the same app with example maps and 3 free live runs per visitor per day, up to 25 companies each. What you save there is private to your browser and kept for 30 days. For larger maps, run it yourself.

## Check your company against its competitors

```bash
open-market-map check yourcompany.com
open-market-map check yourcompany.com --competitors 12 --market "web scraping APIs"
```

No map is needed. Olostep reads your homepage, and the model works out your market from it. Olostep then searches the web for your alternatives and competitors, and reads their pricing, features and AI pages. It also reads up to 8 more pages of your own site, so a gap means "not on your site" rather than "not on the two pages we read". The model lists the capabilities buyers compare on and who shows each one.

Every claim must cite a page that was really read, or it's dropped. Before a gap is reported, the check searches your own site for it once more; anything found there is listed under "Double-checked on your site" instead. A gap means the pages read don't mention it, not that you don't offer it.

The report has:

- **AI gaps:** AI capabilities your competitors show that your site doesn't mention, with links to their pages.
- **Where you're behind:** every other gap, including a free plan when most competitors have one and you don't.
- **What to improve first:** concrete steps, with impact and effort.
- **Where you lead:** what you show that few or no competitors do.
- A capability-by-capability matrix and a table of your competitors.

It writes `maps/.checks/<domain>.json` and a Markdown report, `<domain>.md`. A check of 8 competitors uses about 100 Olostep credits and takes about 1.5 minutes.

## Where does a company fit?

```bash
open-market-map fit ./maps/ai-web-scraping yourcompany.com
```

Olostep reads the site's homepage, pricing and about pages, and the same extraction as for every company on the map pulls out its facts. One more model call then picks its category and closest competitors. Only categories and companies that are really on the map are kept. "What stands out" is worked out from the facts alone, by comparing pricing, open source and audience with the rest of the category.

It writes `fit/<domain>.json` and `fit/<domain>.png` in the map folder and prints posts for X and LinkedIn.

## How it works

```mermaid
flowchart LR
    A["One phrase<br/>e.g. AI web scraping"] --> B["Discover<br/>Olostep search"]
    B --> C["Filter and screen<br/>drop blogs, directories, media"]
    C --> D["Read sites<br/>Olostep batch scrape"]
    D --> E["Extract facts<br/>each with its source URL"]
    E --> F["Cluster<br/>5 to 10 categories"]
    F --> G["Render<br/>poster, CSV, YAML, gaps"]
```

1. **Discover:** runs 10 to 20 varied searches with Olostep ("best X tools", "X alternatives", "open-source X" and so on). Company sites in the results count directly. List pages and directories are batch-scraped and mined for the companies they link to.
2. **Deduplicate and filter:** normalises domains, drops directories, media sites, marketplaces and social networks, and ranks domains by how often they are mentioned.
3. **Read:** a quick model check on domain names and titles drops blogs, directories and publishers. Homepages are scraped 40 at a time, then the pricing and about pages they link to are scraped in a second, shorter round. Slow sites are skipped after a time limit. Pages are cached in `maps/.cache` for 7 days.
4. **Extract:** the model, with structured outputs, returns a one-line description, product type, pricing model, target customer and open-source status, each with its source URL, and says whether the site belongs in the market at all.
5. **Cluster:** the model proposes 5 to 10 categories, or uses your fixed list, and places each company with a confidence score.
6. **Render and analyse:** SVG poster (PNG via resvg), CSV, YAML and a gap report.

All Olostep calls go through [`src/olostep/client.ts`](src/olostep/client.ts), which retries 408, 409, 429 and 5xx responses with backoff and honours `Retry-After`. All model calls go through the provider interface in [`src/llm/`](src/llm/), so you can plug in another model.

## Output

```
maps/ai-web-scraping/
  map.svg         poster, 1600x900, ready for X and LinkedIn
  map.png
  companies.csv   name, url, description, category, pricing, audience, open source, confidence, sources
  map.yaml        editable categories and companies (the source of truth for `render`)
  gaps.md         crowded and empty categories, positioning notes
  run.json        credits used, timings, Olostep search and batch ids, model tokens
  rebuild.mjs     the whole pipeline as one readable script
  share/          index.html, preview.png, post.md
  fit/            one <domain>.json and <domain>.png per "Where do I fit?" check
maps/.checks/
  <domain>.json   a "Check my company" report
  <domain>.md     the same report in Markdown, ready to share
```

Companies placed with low confidence (below 0.6) have a dashed outline, open-source companies have a green dot, and sites that couldn't be read are faded.

## Options

| Flag | Default | Meaning |
|---|---|---|
| `-m, --max <n>` | 100 | Companies on the map (5 to 150) |
| `-q, --queries <n>` | 12 | Discovery searches (1 to 20) |
| `-c, --categories <list>` | `auto` | Comma-separated fixed categories, or `auto` (5 to 10 proposed by the model) |
| `-r, --region <cc>` | any | Country code for searches and scraping |
| `-t, --theme` | `light` | `light` or `dark` |
| `--no-key-pages` | | Read homepages only, skipping pricing and about pages |
| `-o, --out <dir>` | `maps` | Output folder |
| `--model <id>` | automatic | AI model to ask first. Without it: Gemini, then Groq, then Claude, whichever have a key |
| `--fake` | | Demo data, no keys or network |

You can put the same settings in `open-market-map.config.yaml` in the working folder; flags win. See [open-market-map.config.example.yaml](open-market-map.config.example.yaml).

## Use as a library

```ts
import { loadConfig, makeDeps, generate } from "open-market-map";

const cfg = loadConfig({ query: "AI voice agents", max: 80 });
const { map, run, dir } = await generate(cfg, makeDeps(cfg), (e) => console.log(e.step, e.message));
```

## Contributing

Contributions are very welcome, from typo fixes to new features. The whole test suite runs offline in demo mode, so you can start without any API keys.

```bash
npm install
npm run ui:fake     # the app with demo data
npm run ci          # type check + tests, the same as CI
```

Read the **[contributing guide](CONTRIBUTING.md)** for the project layout, the rules the code keeps and ideas worth building. Look for issues labelled [`good first issue`](https://github.com/Anasyaseen92/Open-Market-Map/labels/good%20first%20issue). Please follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## Roadmap

- [ ] Company logos on the poster
- [ ] "What changed": re-run a map or check on a schedule and report what's new
- [ ] A published accuracy score from hand-checked maps
- [ ] Dark mode for the web UI
- [ ] npm package
- [x] Docker image

Have an idea? [Open an issue](https://github.com/Anasyaseen92/Open-Market-Map/issues/new/choose).

## Accuracy

Accuracy hasn't been measured yet. Help is welcome: a small set of hand-checked maps, and the share of companies that are real and in the right category, would make a great first contribution.

## License

[MIT](LICENSE) © 2026 Anas Yasin and Open Market Map contributors. The Geist fonts in `ui/fonts` are under the [SIL Open Font License](ui/fonts/LICENSE.txt).

Web search and page reading by [Olostep](https://www.olostep.com/?utm_source=open-market-map&utm_medium=readme).
