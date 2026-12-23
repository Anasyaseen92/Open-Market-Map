# Contributing to Open Market Map

Thanks for helping. Bug reports, fixes, docs, tests, new features and design work are all welcome, and first-time contributors are very welcome.

You can run the whole app, and all of its tests, **without any API keys**. Demo mode uses built-in made-up companies and makes no network calls.

## Get it running in two minutes

You need [Node.js](https://nodejs.org) 20 or later (22 or 24 recommended) and git.

```bash
git clone https://github.com/Anasyaseen92/Open-Market-Map.git
cd Open-Market-Map
npm install
npm run ui:fake        # web UI with demo data at http://127.0.0.1:4317
npm test               # all tests, no keys or network needed
```

Make a map, check a company, edit categories, download files: everything works in demo mode.

### Running with real data

You need two keys: an [Olostep](https://www.olostep.com/?utm_source=open-market-map&utm_medium=contributing) key for web search and page reading, and a Gemini, Groq or Anthropic key for the language model. Set them in your shell:

```bash
export OLOSTEP_API_KEY=...
export GEMINI_API_KEY=...   # or GROQ_API_KEY, or ANTHROPIC_API_KEY
npm run ui
```

You can also put the same lines (without `export`) in a file named `.env` in the project folder. It is already in `.gitignore`. **Never commit a key**, paste one into an issue, or leave one in a screenshot. If you do by accident, revoke it straight away.

## Ways to contribute

- **Report a bug:** open an issue with the bug template. Steps to reproduce in demo mode help most.
- **Suggest a feature:** open an issue with the feature template and describe the problem first, then your idea.
- **Pick up an issue:** look for [`good first issue`](https://github.com/Anasyaseen92/Open-Market-Map/labels/good%20first%20issue) and [`help wanted`](https://github.com/Anasyaseen92/Open-Market-Map/labels/help%20wanted). Comment on it so nobody else starts the same work.
- **Improve the docs:** typos, clearer steps and examples all count.

### Ideas that would make a big difference

- **Logos on the poster:** the `--logos` flag is reserved but not drawn yet.
- **"What changed" market watch:** re-run a map or a check on a schedule and report new companies, pricing changes and new AI features.
- **Accuracy evaluation:** a small hand-checked set of maps, and a script that scores a map against it.
- **More demo data:** extra made-up markets in `src/fake/data.ts`, so demo mode looks good for more searches.
- **Dark mode for the web UI:** the poster has a dark theme already, but the UI doesn't.
- **Packaging:** publish to npm, or add a Dockerfile.

## How the code is organised

```
src/
  cli.ts            command line: generate, render, refresh, share, fit, check, ui
  config.ts         settings from flags, the config file and defaults
  deps.ts           wires up the real or the fake web client and language model
  olostep/client.ts every Olostep API call: search, scrape, batch, map, with retries
  llm/              the model interface (provider.ts), the Gemini, Groq and Claude versions, the order they are tried in (setup.ts, client.ts), the fake one and all prompts
  pipeline/         discover → filter → read → extract → cluster, and generate/refresh
  render/           poster layout, SVG and PNG
  report/           CSV, gap report, "how it was built" guide
  share/            share page, preview card and posts
  fit/              "Where do I fit?"
  check/            "Check my company"
  server/server.ts  local web server and JSON API for the UI
  fake/             demo data and the offline web client
ui/                 the web UI: plain HTML, CSS and JavaScript, no build step
templates/          rebuild.mjs, the stand-alone pipeline script written next to each map
site/               the public website: landing page and example maps (map.yaml only)
scripts/            build-site.mjs, which builds site/ into public/ for Vercel
tests/              Vitest tests, all running against the fake web client and model
```

## Rules the code keeps

These are what make the maps trustworthy. Please keep them in any change.

1. **Every fact cites a page that was really read.** Claims from the model without a valid source are dropped, never guessed. What a site doesn't say is "Not stated".
2. **All web calls go through `src/olostep/client.ts`**, and all model calls go through the `LlmProvider` interface in `src/llm/provider.ts`.
3. **Demo mode must keep working.** If you add a method to the web client or the model, add it to `src/fake/web.ts` or `src/llm/fake.ts` as well, so the tests and `--fake` still run offline.
4. **Shared outputs keep the "Powered by Olostep" credit:** posts, share pages, cards, embeds and reports.
5. **The server only listens on `127.0.0.1`.** Your maps and keys stay on your machine.
6. **The UI has no build step.** It's plain JavaScript in `ui/app.js`, so keep it dependency-free.

### The hosted app

On Vercel, `/` is the app from `ui/`, `/welcome` is the landing page, and `api/index.js` runs the API (`src/server/hosted.ts`). Visitors get a private workspace stored in Redis. To set it up:

1. In the Vercel project, open Storage and connect an Upstash Redis database. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work).
2. Add `OLOSTEP_API_KEY` and at least one of `GEMINI_API_KEY`, `GROQ_API_KEY` and `ANTHROPIC_API_KEY` (tried in that order) under Settings, Environment Variables.
3. Redeploy.

Without Redis or a key, visitors can still explore the example maps, but live runs stay off, because they could not be counted.

| Variable | Default | |
| --- | --- | --- |
| `FREE_RUNS_PER_VISITOR` | 3 | Live runs per visitor per day, counted by IP address |
| `FREE_RUNS_PER_DAY` | 10 | Live runs per day for all visitors together: your cost ceiling. 0 turns them off |
| `FREE_RUN_MAX_COMPANIES` | 25 | Largest map a visitor can make |
| `GEMINI_MODEL` | `gemini-helium` | Gemini model, tried first |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Groq model, used if Gemini fails |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | Claude model, used last |
| `OMM_FAKE` | | Set to `1` to use made-up data and no keys |

### The website

The public site is built from `site/` with `npm run build && npm run site`, which writes `public/`. Each example in `site/examples/<name>/` is only a `map.yaml`; the poster, CSV and interactive page are drawn from it during the build, with no API calls. To add an example, copy a map's `map.yaml` into a new folder there.

## Making a change

1. Fork the repo and create a branch: `git checkout -b fix/short-description`.
2. Make your change, with a test when it changes behaviour. Tests live in `tests/pipeline.test.ts`.
3. Run everything CI runs:

   ```bash
   npm run ci           # type check + tests
   ```

4. For a UI change, try it in `npm run ui:fake` on a wide screen and a phone-sized window, and add a screenshot to the pull request.
5. Open a pull request and fill in the template. Keep one change per pull request. Small ones get reviewed fastest.

### Style

- TypeScript in strict mode, ES modules, two-space indentation, LF line endings. `.editorconfig` sets these up in most editors.
- Comments explain *why*, not what.
- Text people see in the UI is short, plain and in sentence case. Errors say what happened and what to do next.
- Commit messages are short and in the imperative: `Add logos to the poster`, `Fix pricing link on mobile`.

## Questions

Open a [discussion or an issue](https://github.com/Anasyaseen92/Open-Market-Map/issues). There are no silly questions.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE), and you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
