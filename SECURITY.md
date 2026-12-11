# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for a security problem.

Report it privately instead: on the repository page, go to **Security → Report a vulnerability**. Include what you found, how to reproduce it and what an attacker could do with it. You will get a reply within a few days, and we'll agree on a fix and a disclosure date with you.

## Supported versions

Security fixes go into the latest release on the `main` branch.

## How Open Market Map handles your data

- **API keys** are read from environment variables or a local `.env` file. They are never written to maps, reports, logs or share pages.
- **The web UI server listens on `127.0.0.1` only**, so other machines on your network can't reach it.
- **Maps, checks and the page cache** are plain files in your `maps/` folder on your machine. Nothing is uploaded unless you publish a share page yourself.
- **Web content is untrusted.** Text read from websites is escaped before it's shown in the UI, posters, cards and share pages.

If you find a way around any of these, that is a security issue: please report it as above.
