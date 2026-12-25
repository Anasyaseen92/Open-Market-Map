# Changelog

## 0.1.0 (unreleased)

- `generate`: discover, filter, read, extract, cluster and render from one phrase.
- `render`: re-render from an edited `map.yaml` with no web calls.
- `refresh`: add new companies and flag ones whose sites no longer load.
- `ui`: local web UI to generate, edit, re-render and download maps, with an interactive map: search, highlight, a details panel with sources, and drag and drop between categories.
- Hosted app for Vercel: the full app online, with a private workspace per visitor and a daily limit on live runs.
- Outputs: SVG/PNG poster (1600×900, light and dark), sourced CSV, YAML, gap report, run report.
- `--fake` mode with built-in data for trying the tool offline.
- `check` and *Check my company* on the home screen: compare your site with your competitors' sites, with AI gaps first, every gap double-checked on your own site, and steps to improve.
- `fit` and *Where do I fit?*: place a company on an existing map.
- Share pages, cards and posts, all with "Powered by Olostep".
- `ui --host`: choose the address the web UI listens on (the default stays `127.0.0.1`), and a `Dockerfile` to run the app in a container as an unprivileged user.
