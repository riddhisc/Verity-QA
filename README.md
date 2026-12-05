# SiteTester

A local tool that crawls **your own** website in a real Chromium browser (Playwright) and records, per page:
HTTP status, load time, console errors, uncaught exceptions and failed network requests.
Node.js + TypeScript + Express + WebSocket backend, React (Vite) frontend. Listens on `127.0.0.1` only.

## Setup

Requires Node.js 20 or newer.

```bash
npm install
npm run setup:browser        # downloads Chromium for Playwright (once)
npm run build                # builds the React UI into dist/client
npm start                    # http://localhost:3001
```

On a fresh Linux machine/container use `npx playwright install --with-deps chromium` instead of `setup:browser`.

Development with hot reload: `npm run dev`, then open **http://127.0.0.1:5173**.
Other commands: `npm run typecheck`, `npm run demo`. Change the port with `PORT=3005 npm start`
(on Windows PowerShell: `$env:PORT=3005; npm start`).

## Try it on the demo site

```bash
# terminal 1
npm run demo                 # http://localhost:4000 (deliberately broken pages)
# terminal 2
npm start                    # then open http://localhost:3001 and press Start test
```

The address field is pre-filled with `http://localhost:4000`. With the defaults (50 pages, depth 3) you should get
**23 pages**. Click a row to see the details.

| Page | Expected | Why |
|---|---|---|
| `/`, `/healthy`, `/redirect`, `/spa`, `/spa/dashboard`, `/spa/reports`, `/hash-app`, `/hash-app#/one`, `/depth/1`, `/depth/2`, `/depth/3` | Passed | `/redirect` shows `→ /healthy` |
| `/slow` | Warning | loads in ~3.5 s (limit is 3 s) |
| `/heavy` | Warning | ~3.7 s; the Performance section suggests compressing the 1.2 MB image and speeding up the 2.5 s API call |
| `/console-error`, `/hash-app#/two` | Warning | console error |
| `/missing-asset` | Warning | 2 failed requests (404 script and image) |
| `/network-fail` | Warning | request to a closed port fails |
| `/spa/settings` | Warning | API returns 500 + console error |
| `/exception`, `/spa/broken`, `/hash-app#/broken` | Failed | uncaught exception |
| `/server-error` | Failed | HTTP 500 |
| `/does-not-exist` | Failed | HTTP 404 |

Run `npm run demo:extreme` instead to add `/critical`, a page that takes 70 s to respond.
SiteTester should list it as **Failed: unusably slow** and show a red banner above the list.

Skipped line should read roughly: external URLs 1, file downloads 3 (`report.pdf`, `data.csv`, `/export`),
beyond max depth 1 (`/depth/4`), plus a number of duplicate links.
Things this proves: the `/spa/*` links only exist after JavaScript runs, `/spa/reports` is a `<button data-href>` with no `href`,
`#/one` style hash routes are separate pages while `#top` is not, `/healthy/` is treated as `/healthy`, and
`/export` (no file extension, `Content-Disposition: attachment`) is detected at load time and removed from the list.
Try max depth 1 or max pages 5 to see the limits, and press Stop mid-run.

## GitHub workflows (public repositories)

Switch to the **GitHub workflows** tab, paste a profile, organisation or repository link
(`https://github.com/your-username`, `github.com/acme/api`, or just `your-username`) and press **Scan workflows**.

SiteTester lists the owner's public repositories (newest activity first, archived repos always skipped, forks optional),
reads the recent GitHub Actions runs on each repository's default branch, and shows:

- **Needs action**: every workflow whose latest finished run failed, was cancelled, or is waiting for approval, with a verdict
  and the failed job and step.
- **All repositories**: each repo's overall state; click one for every workflow with a strip of its recent runs (oldest to newest).

| Verdict | Meaning |
|---|---|
| **Re-run it** | First failure after a passing run, a timeout, or a cancelled run. Likely flaky or temporary: re-run once. |
| **Look into it** | Failed twice in a row, only ever failed, or waiting for approval. Read the log first. |
| **Fix first** | Failed 3 or more runs in a row, or GitHub could not start the workflow (usually a mistake in the YAML). Re-running won't help. |
| **Healthy / Running now** | Latest run passed / first run still in progress. |

"Open the run on GitHub" opens the run page, where the **Re-run** button lives. SiteTester only reads; it never changes anything on GitHub.
The verdicts are rules of thumb based on run history, not a diagnosis.

**Rate limit:** without a token GitHub allows 60 API requests per hour (a 30-repo scan uses about 35). For more, create a token
with no permissions needed for public data (GitHub, Settings, Developer settings, Personal access tokens) and start SiteTester with it:

```bash
GITHUB_TOKEN=ghp_yourtoken npm start                 # macOS / Linux
$env:GITHUB_TOKEN="ghp_yourtoken"; npm start         # Windows PowerShell
```

The token is read only by the server on your machine, sent only to api.github.com, and never shown in the browser.
Limits: a workflow appears only if it has run on the default branch recently (the latest 100 runs are read; if there are none
there, the latest runs on other branches are used and the advice says so), and only public repositories are covered.

## Performance section

The **Performance** tab lists every tested page slowest first, with its load time in seconds, a bar, and a rating:

| Load time | Rating | Page status |
|---|---|---|
| under 1 s | Fast | none |
| 1 to 3 s | Acceptable | none |
| 3 to 10 s | Slow | Warning |
| 10 to 60 s | Very slow | Warning, red banner |
| over 60 s, or no load within 120 s | Unusable | Failed, red banner |

Click a row for the breakdown (server response time, first paint, main content visible, requests, download size), the slowest
requests, and plain-language advice such as "compress this 1.1 MB image" or "the server took 2.1 s to answer".
The advice is rule-based and lists likely causes, not proven ones.
Times come from headless Chromium on your machine without throttling, so use them to compare pages and spot outliers.
The navigation timeout is 120 s (`SITETESTER_NAV_TIMEOUT_MS` changes it); thresholds are at the top of `server/perf.ts`.

## How it works

- **Crawl**: breadth-first, one page at a time, each in a fresh browser context so cache and cookies don't skew load times.
  After `load` it waits (up to 3 s) for the network to go idle so SPAs can render, then collects links from
  `a[href]`, `area[href]`, `[data-href]`, `[data-route]`, `[data-to]`, `[routerlink]` and every URL the app passes to
  `history.pushState/replaceState` or reaches through `hashchange`.
- **Skipped**: duplicates (URLs are normalised: `#anchor` removed, `#/route` kept, query params sorted, trailing slash removed),
  other origins (scheme + host + port must match), file downloads (known extensions, `download` attribute, non-HTML
  content types, `Content-Disposition: attachment`), `mailto:`/`tel:`/`javascript:`.
- **Max depth** counts link hops from the start URL (start page = 0). **Max pages** caps the list, including pending pages.

### Status rules (edit `classify()` in `server/crawler.ts` to change)

- **Failed**: navigation error (DNS, timeout, refused), HTTP ≥ 400 on the page itself, or an uncaught exception.
- **Warning**: console errors, failed sub-requests (HTTP ≥ 400 or network error), load over 3 s, or the page ended on another origin.
- **Failed also covers**: a page that takes over 1 minute to load.
- **Passed**: none of the above. `Failed to load resource…` console lines are not double counted; they appear as failed requests.

## Security

The server binds to `127.0.0.1`, rejects requests whose `Host` is not localhost, and rejects WebSocket connections from
any other origin, so a website open in your browser cannot make SiteTester visit URLs. Only `http(s)` URLs are accepted.
For a dev server with a self-signed certificate set `SITETESTER_IGNORE_HTTPS_ERRORS=1`.

## Known limits of this phase

- Pages are loaded by URL. SPA routes that exist only after a click on something with no `href`/`data-*` attribute are not found,
  and deep links to SPA routes must work when loaded directly (a 404 there is reported as a failure).
- No login/cookie support, no robots.txt handling, one page at a time, results are kept in memory only.
