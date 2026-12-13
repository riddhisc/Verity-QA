# Verity-QA documentation

Verity-QA opens a website in a real browser, visits its pages, tries its buttons and forms while you watch, and reports what failed. This document explains how to use it, how it works inside, and how to run, host and test it.

Related files: [README.md](../README.md) (short start), [DESIGN.md](DESIGN.md) (interface, colours, wireframes), [DEPLOY.md](../DEPLOY.md) (your own server), [DEPLOY-RENDER.md](../DEPLOY-RENDER.md) (Render and sign-in setup).

**Contents**
1. [What it does](#1-what-it-does) · 2. [Quick start](#2-quick-start) · 3. [Using the app](#3-using-the-app) · 4. [Understanding results](#4-understanding-results) · 5. [Safe mode and Full mode](#5-safe-mode-and-full-mode) · 6. [Accounts and limits](#6-accounts-and-limits) · 7. [Architecture](#7-architecture) · 8. [HTTP interface](#8-http-interface) · 9. [Data on disk](#9-data-on-disk) · 10. [Configuration](#10-configuration) · 11. [Hosting](#11-hosting) · 12. [Command line and CI](#12-command-line-and-ci) · 13. [Automated tests](#13-automated-tests) · 14. [Security notes](#14-security-notes) · 15. [Known limits](#15-known-limits) · 16. [Troubleshooting](#16-troubleshooting) · 17. [Project layout](#17-project-layout) · 18. [Changing and releasing](#18-changing-and-releasing)

---

## 1. What it does

| Feature | Summary |
|---|---|
| Site test | Crawls a site from a start address, loads each page, clicks buttons and links, fills forms, and records errors, slow loads and controls that do nothing. |
| Live view | Shows the page being tested as it happens, with pause, step, stop and speed controls. |
| Screens | Desktop (1280 by 800), tablet (820 by 1180) and mobile (390 by 844). |
| Important pages | Pages you list are tested first, with up to three times as many controls, even when the page limit is reached. |
| Projects | Save a site's settings, run it again later, and see what is new, still broken or fixed. |
| History and reports | Every result is stored; download an HTML report or JSON data; delete results. |
| Speed | Lists real page loads slowest first with rule-based advice. |
| Expectations | Optional rules such as "clicking Add makes the cart count increase". |
| Automation scripts | Record or describe a task, check the steps, run them live, and download a Playwright script. Admin only. |
| GitHub workflows | Paste a profile or repository link to list failing GitHub Actions workflows. Read only. |
| Accounts | Google, GitHub, and email with password. Each person sees only their own work. |

## 2. Quick start

Needs Node.js 20 or newer.

```
npm install
npm run setup      # downloads the Chromium test browser, one time
npm start          # open http://localhost:3000
```

Try it on the built-in demo site, which has deliberate faults:

```
npm run demo       # in a second terminal, serves http://localhost:4100
```

Then test `http://localhost:4100` from Home. Run it locally first; no sign-in is needed on your own computer.

## 3. Using the app

### Home

1. Type a website address and press **Start test**.
2. Before starting, you can change the settings on the same page:
   - **What to check:** mode (Safe or Full), screens (Desktop, Tablet, Mobile), and whether to test buttons and forms.
   - **About this site:** a description (printed in the report) and important pages, one path per line, such as `/checkout`.
   - **Project:** open a saved project, or type a name and press **Save project**.
   - **Limits:** how many pages, how many links deep, and how many controls per page.
   - **Leave things out, and set expected results:** page paths to skip, CSS selectors to skip, and expectations in JSON.
3. While the test runs the settings collapse. Use **Pause**, **Next step**, **Stop** and **Speed**.
4. When it finishes, read the summary line, filter the list, and download the report or data.

### Settings

A separate page for things that belong to the whole account.
- **Projects:** each saved site with its description, last result and important pages. **Open and test** loads it on Home. **Delete** removes it (past results stay in History). Admin accounts can also save a sign-in for sites behind a login.
- **History:** every saved result, filterable by project. Each row shows the result and what changed since the last run, with **Report**, **Data** and **Delete**.
- **Account:** who you are, your limits if you are a guest, and **Sign out**.

### Automation scripts (admin)

Record a task in a real browser, or describe it in words, or both. Check the steps, run them live, and download a Playwright script. Describing uses a model running on your own computer through Ollama; it only suggests steps, which are validated, and never runs code. A downloaded script has no safe mode: run it only against a test copy.

While recording, anything typed into a password field, a card field (`autocomplete` starting with `cc-`), a one-time code, a `new-password` or `current-password` field, or a field whose name or id contains card, cvv, cvc, ssn, otp, token or secret is **not saved**. The step shows the placeholder `{{PASSWORD}}` instead, and you type the real value when you run the script. Recording and sign-in windows need a screen, so on a server without one (most hosting) their buttons are switched off with the note "They work on your own computer only". Set `SITETESTER_HEADLESS_LOGIN=1` to turn them back on.

### GitHub workflows

Paste a profile or repository link. The scan lists failing GitHub Actions workflows and suggests re-run, investigate or fix. It only reads. Guests can scan up to 10 public repositories at a time and 5 scans a day. A guest who pastes a link to a private repository sees "Guest accounts can scan public repositories only."; admins can scan anything the server's `GITHUB_TOKEN` can read.

## 4. Understanding results

**Pages**

| Status | Meaning |
|---|---|
| Passed | Loaded without errors |
| Warning | Loaded, but with a problem such as a console error, a broken image or a slow load (3 seconds or more) |

With the console setting `fail-errors` or `fail-all` (see "Console problems" below), console messages can make a page **Failed** too.
| Failed | Could not load, returned an error code, crashed, or took 60 seconds or more |
| Skipped | Not tested (ignored path, or outside the site) |

**Console problems**

Verity-QA records what the browser console says on every page, while pages load, while each control and expectation is tried, and for a short time afterwards, so late errors are not lost. Every message is kept with where it came from, how long after the page started loading it appeared (`atMs`), what was happening (`during`: `load`, `control`, `expectation` or `idle`) and which control was being tested.

| Level | What it is |
|---|---|
| `error` | `console.error(...)`, including messages from iframes and web workers |
| `warning` | `console.warn(...)`. Warnings are kept but rated lower |
| `exception` | An uncaught script error, with the full stack trace |
| `rejection` | A promise that failed and nobody handled |
| `violation` | The browser's own performance warnings, such as a slow handler or a long task |
| `issue` | Problems the browser reports itself: deprecated features, interventions, content security policy, mixed content, cookies |

Identical messages (same level, text, source and line) become one entry with a `count`. A page keeps at most 100 different entries; `consoleDropped` says how many more messages were left out. Text is cut to 2,000 characters and stacks to 4,000. The old `consoleErrors` and `exceptions` lists are still filled as before, so earlier runs and reports keep loading; the new data is `PageResult.console`. Chromium's "Failed to load resource" lines are skipped only when the same failure is already in the failed requests list.

*What the setting does* (project form, **More options**, or `--console` on the command line):

| Setting | Meaning |
|---|---|
| `report` (default) | Show everything. As before, a crash while the page loads fails the page and a console error makes it a warning. Nothing else changes the result |
| `fail-errors` | A page **fails** on an error, crash, unhandled promise or browser warning (`violation`), at any time during the test |
| `fail-all` | Also fails on console warnings and browser issues |
| `off` | Nothing from the console is recorded |

*Ignore list.* "Console messages to ignore" (`--ignore-console`) takes simple text, one per line. A message is ignored when its text or source contains the pattern, in any letter case. `*` matches any text. Patterns are never regular expressions. At most 50 patterns of 300 characters each. Ignored messages are still counted and listed, in a collapsed "Ignored" group, but they never fail a test. Guests can use both settings.

*Secrets.* Before anything is saved, `Bearer` tokens, JWT-like strings, the values of query parameters named `token`, `access_token`, `id_token`, `key`, `apikey`, `api_key`, `secret`, `password`, `code`, `session`, `sig` and `signature`, and long hex or base64 strings (32 characters or more) are replaced with `[hidden]`. This is a best-effort filter for the common shapes, not a guarantee.

*Where you see it.* The live view has a **Console** filter whose count turns red when there is an error, a badge on each page, a view grouped by message, and a line such as "Finished: 3 console errors and 1 script crash on 2 pages". The HTML report has a "Console and script problems" section, the JSON report has `console` for each page and `consoleTotals`, and the comparison lists new and fixed console problems. In JUnit, with a `fail-` setting each failing message is a `<failure>` on the page; otherwise the text is in `<system-err>`.

*Limits.* Crashes with full stack traces, rejections, browser warnings and issues come through a DevTools connection, which only Chromium offers (the only browser Verity-QA uses). If that connection cannot be opened, the run goes on with what Playwright reports (console errors and warnings, and crashes without the line and stack detail) and the activity log says so. Crashes inside web workers are not captured; their console messages are.

**Controls (buttons, links, forms)**

| Verdict | Meaning |
|---|---|
| Working | Something happened and there were no errors |
| Broken | Clicking caused an error |
| No effect | Nothing visibly happened. Check it by hand |
| Not verified | The action was blocked by safe mode, so the outcome is unknown |
| Skipped | Deliberately not touched (risky wording, ignored selector, disabled) |

"Working" and "passed" do not prove the result is correct. Use expectations when you need to check a specific outcome.

**Comparing runs.** A result is compared with the last complete run that had the same address, screen size and mode. The history shows how many problems are new, still broken, or fixed.

**Expectations.** A JSON list; `path` is the page and `click` is a CSS selector:

```json
[
  { "path": "/shop", "click": "#add", "expect": { "selector": "#cart-count", "increases": true } },
  { "path": "/",     "click": "#help", "expect": { "selector": "#help-box", "visible": true } },
  { "path": "/",     "click": "#about", "expect": { "urlContains": "/about" } },
  { "path": "/form", "click": "#check", "expect": { "selector": "#result", "textContains": "OK" } }
]
```

Expectations only run on pages the test visits. Check that they appear in the results.

## 5. Safe mode and Full mode

| | Safe (default) | Full |
|---|---|---|
| Forms | Not submitted | Submitted |
| POST, PUT, PATCH, DELETE, beacons, WebSocket messages from the page | Blocked and reported as *not verified* | Allowed |
| Who can use it | Everyone | Admin accounts only |
| Use on | Any site you may test | A test copy with test accounts only |

In both modes, controls and links whose wording suggests delete, remove, pay, buy, checkout, send, log out, unsubscribe or similar are skipped. This depends on the wording, so an unlabelled icon button can be missed.

Safe mode is a safeguard, not a guarantee: a site that changes data on a plain GET request will still change it.

## 6. Accounts and limits

### Sign-in methods

| Method | Set up with |
|---|---|
| Email and password (sign up, confirm email, forgot password) | `SUPABASE_URL`, `SUPABASE_KEY` |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| GitHub | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| Owner password | `APP_PASSWORD` (12 or more characters) |

With none of these set and the server only reachable from your own computer, there is no sign-in and you are the admin.

### Roles

- **Admin** (called owner in the configuration): every feature. A person is an admin if they use `APP_PASSWORD`, their GitHub user name or numeric GitHub id is in `ALLOWED_GITHUB_USERS`, or their confirmed email is in `OWNER_EMAILS`. This is checked again on **every request** from the current settings, so removing someone from a list demotes them at once, without waiting for their cookie to expire.
- **Guest:** anyone else, only when `OPEN_SIGNUP=1`. Otherwise strangers cannot sign in.

### Guest limits

| Limit | Value | Setting |
|---|---|---|
| Mode | Safe only | |
| Websites | Public addresses only | |
| Pages per test | 15 | `SITETESTER_GUEST_MAX_PAGES` |
| Link depth | 2 | |
| Controls per page | 15 | `SITETESTER_GUEST_MAX_ELEMENTS` |
| Screens per test | 2 | |
| Tests per day | 10 | `SITETESTER_GUEST_DAILY_RUNS` |
| Length of a test | 5 minutes | `SITETESTER_GUEST_MAX_MINUTES` |
| Saved projects | 10 | |
| GitHub scan size | 10 repositories | `SITETESTER_GUEST_GITHUB_REPOS` |
| GitHub scans per day | 5 | `SITETESTER_GUEST_GITHUB_SCANS` |
| Tests at once, whole server | 2 | `SITETESTER_MAX_CONCURRENT` |
| GitHub repositories | Public only |
| Not available | Automation scripts, saved site sign-ins, Full mode | |

The form shows these limits and stops at them, and the server enforces them again, so changing the page cannot raise them. A test that is refused before it starts (for example a private address) does not use up a daily test.

### Sessions

- A sign-in lasts `SESSION_DAYS` days (default 7). Each session has its own id. **Sign out** ends that session on the server, not just in the browser, and the id is kept in `data/revoked-sessions.json` until it would have expired anyway.
- People who were signed in before this change are signed out once and need to sign in again.
- **GitHub accounts are kept by number.** The folder is `users/github-<id>` (for example `github-583231`), because a GitHub user name can be renamed or given to someone else. `ALLOWED_GITHUB_USERS` may list user names (matched when the person signs in) or ids. Listing the id is safer. If an old folder `users/github-<name>` exists and no number-based folder does, it is renamed automatically the next time that person signs in.
- Wrong passwords are counted per address: 10 in 10 minutes from one address locks that address out for the rest of the 10 minutes (HTTP 429). This covers the sign-in form and `Authorization: Basic` requests. Another address is not affected. A much higher ceiling for all addresses together (`SITETESTER_GLOBAL_FAIL_CEILING`, default 200) pauses password sign-in only if many addresses guess at once.

### Separate workspaces

Each person has their own folder. Projects, results, reports and live state are private to them. One person cannot read another's data, even by guessing an address.

## 7. Architecture

```
 Browser (React interface)                  Server (Node, TypeScript)                Test browser
┌──────────────────────────┐   HTTP/JSON  ┌───────────────────────────────┐        ┌────────────┐
│ index / settings / login │ ───────────► │ server.ts                     │ drives │ Chromium   │
│ scripts / github         │ ◄─────────── │  sign-in, limits, routing     │ ─────► │ (Playwright│
│ app.js, settings.js ...  │   SSE events │  per-person state (Live)      │        │  headless) │
└──────────────────────────┘              │                               │ ◄───── └────────────┘
                                          │ runner.ts ► crawler.ts        │ screenshots, events
                                          │            ► interact.ts      │
                                          │ store.ts  ► data/ (JSON files)│
                                          └───────────────────────────────┘
```

### What happens in one test

1. The page posts the settings to `/api/start`.
2. `server.ts` identifies the person, applies guest limits, reserves a test slot (`limits.ts`), and builds one job per screen size.
3. `runner.ts` prepares each job and starts `crawler.ts`, which opens Chromium through Playwright.
4. The crawler loads the start page, then important pages, then follows links up to the page and depth limits. For each page it records status, timing, console messages (with `console.ts` merging repeats and `redact.ts` hiding secrets) and broken requests.
5. `interact.ts` finds buttons, links and forms, skips risky ones, tries each, and judges the outcome. In safe mode, `crawler.ts` blocks requests that would send data.
6. Every page, control, log line and screenshot frame is sent to the browser as a server-sent event, so the live view updates immediately.
7. When finished, the result is compared with the last matching run, saved by `store.ts`, and listed in History.

### Live updates

The browser opens `/api/events`, a server-sent event stream. Event names: `reset`, `page`, `element`, `log`, `state`, `report`, `reports`, and `frame` (screenshots). Reopening the page replays what has happened so far.

### Modules

| File | Role |
|---|---|
| `src/server.ts` | HTTP server, routing, sign-in, sessions, limits, per-person state |
| `src/store.ts` | Reads and writes projects, sessions, runs and history. Scoped to one person's folder |
| `src/limits.ts` | Guest limits, daily counters, global concurrency |
| `src/ratelimit.ts` | Per-address counters with bounded memory, and finding the real visitor address behind a proxy |
| `src/fsafe.ts` | Safe saving: temporary file then rename, per-folder lock, damaged files set aside |
| `src/secure.ts` | Optional encryption of saved sign-ins |
| `src/browser.ts` | The one place Chromium is started, with safe flags and friendly errors |
| `src/display.ts` | Whether recording and sign-in windows can open |
| `src/junit.ts` | JUnit XML output for the command line |
| `src/netguard.ts` | Refuses private and internal addresses for guests |
| `src/runner.ts` | Prepares jobs, runs the crawler, builds the result and comparison |
| `src/crawler.ts` | Browser control, page loading, link following, request blocking, screenshots |
| `src/interact.ts` | Finds and tries controls, judges outcomes, runs expectations |
| `src/safety.ts` | Risky wording rules, ignored paths |
| `src/perf.ts` | Page-load timing and speed advice |
| `src/report.ts` | Builds the HTML report |
| `src/types.ts` | Shared types and screen sizes |
| `src/recorder.ts`, `src/steps.ts`, `src/script-runner.ts`, `src/scripts-api.ts`, `src/ai.ts` | Automation scripts: record, describe, validate, run, export |
| `src/github.ts`, `src/github-api.ts`, `src/github-types.ts` | GitHub workflow scans |
| `src/cli.ts` | Command line and CI use |
| `src/inpage.ts` | Code injected into tested pages to find controls |
| `web/src/*` | The interface: React + TypeScript (pages, components, a small router, the session and event-stream hooks). Built by Vite into `web-dist/` |
| `src/ui.ts` | Serves the built interface from `web-dist/`, and falls back to `public/` when there is no build |
| `public/*` | `style.css` (the design system, imported by the React interface) and the original plain interface, used as the fallback |

## 8. HTTP interface

All `/api` routes return JSON unless noted. Routes marked **signed in** need a valid session when sign-in is on. Routes marked **admin** return 403 for guests.

**Public**

| Method and path | Purpose |
|---|---|
| `GET /login`, `/reset` | Sign-in and password reset pages |
| `GET /auth/options` | Which sign-in methods are enabled |
| `POST /api/auth/signup`, `login`, `forgot`, `reset`, `session` | Email and password accounts (through Supabase) |
| `GET /auth/github`, `/auth/github/callback`, `/auth/google`, `/auth/google/callback` | OAuth sign-in |
| `POST /api/login` | Owner password sign-in |
| `GET /health` | Returns `{"ok":true}` for hosting health checks. No sign-in, any Host name, at most 60 requests a minute per address |

**Signed in**

| Method and path | Purpose |
|---|---|
| `GET /api/session` | Who you are, your role, and your limits if you are a guest |
| `POST /api/logout` | Sign out |
| `POST /api/start` | Start a test |
| `POST /api/control` | `stop`, `pause`, `resume`, `step`, `speed` |
| `GET /api/events` | Live event stream |
| `GET /api/state` | Current run state |
| `GET`, `POST /api/projects` | List or save projects |
| `POST /api/projects/delete` | Delete a project |
| `GET /api/history` | All saved results, newest first |
| `POST /api/runs/delete` | Delete one result |
| `GET /api/report?key=&id=&format=html\|json` | Download a result |
| `POST /api/github/start`, `stop`; `GET /api/github/events` | GitHub scan (guests are limited) |

**Admin only**

| Method and path | Purpose |
|---|---|
| `POST /api/script/*`, `GET /api/script/events`, `/api/script/models` | Automation scripts |
| `POST /api/login/start`, `save`, `cancel` | Save a sign-in for a tested site |

Every response, including files, JSON, the live stream and errors, carries `Content-Security-Policy` (own scripts and styles only, no framing), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a restrictive `Permissions-Policy`. `Strict-Transport-Security` is sent only on the public HTTPS address (`PUBLIC_HOST`), never on localhost. A downloaded HTML report gets its own stricter policy (no scripts, no network, only its own styles and embedded images). A request with a wrong password gets `401`; an address with too many wrong passwords gets `429`.

Pages: `/`, `/settings`, `/scripts` (admin), `/github`. Guests who open `/scripts` are redirected to `/`.

## 9. Data on disk

Everything is stored as JSON files in `data/` (or the folder in `SITETESTER_DATA`). The folder is in `.gitignore` and is never committed.

```
data/
├── projects.json                   saved projects (admin)
├── sessions/<project>.json         saved site sign-ins (admin); treat as a password
├── revoked-sessions.json           signed-out session ids, removed when they expire
├── runs/<project or site>/<id>.json   full results, newest 50 kept
├── meta/<project or site>/<id>.json   small summary used by History
└── users/<account>/...             the same layout for each other person
```

`SITETESTER_KEEP_RUNS` (default 50, minimum 5) sets how many results are kept per site.

Files are saved safely: written to a temporary file and renamed, so a crash cannot leave half a file, and changes to one person's project list happen one at a time. If a file cannot be read (damaged JSON), it is renamed to `<name>.corrupt-<time>`, a warning is printed, and the app carries on with an empty list instead of failing. Two projects whose names give the same short id (for example "My Shop" and "my-shop!") are refused with "A project with a very similar name already exists".

**Encryption at rest (optional).** Set `SITETESTER_DATA_KEY` to any long random text and saved sign-ins are encrypted with AES-256-GCM. Files saved before the key was set are still read, and are encrypted the next time the server starts. *Changing the key:* put the new text in `SITETESTER_DATA_KEY` and the old text in `SITETESTER_DATA_KEY_OLD`, restart (every saved sign-in is re-saved with the new key), then remove `SITETESTER_DATA_KEY_OLD`. If the key is lost, saved sign-ins cannot be read; sign in again from Settings. Results and projects are not encrypted. On free hosting this folder is erased on restart (see section 15).

## 10. Configuration

All settings are environment variables.

**Server**

| Name | Meaning | Default |
|---|---|---|
| `PORT` | Port to listen on | 3000 |
| `HOST` | Address to bind. Use `0.0.0.0` on a server | `127.0.0.1` (Render sets it automatically) |
| `PUBLIC_HOST` | Public address without `https://`, used to check requests | Taken from Render when available |
| `SESSION_SECRET` | Signs session cookies. **Always set it** to a long random text. Without it, the signing key is made from `APP_PASSWORD` and the OAuth secrets (so changing any of them signs everyone out), and with email-only sign-in it is random on every start | none |
| `SESSION_DAYS` | How many days a sign-in lasts (1 to 90) | 7 |
| `TRUST_PROXY_HOPS` | How many proxies sit in front of the server. The visitor address is taken from `X-Forwarded-For` counting that many entries **from the right** (the left entries are written by the visitor and cannot be trusted). With 0 the connection's own address is used. Every rate limit uses this one rule | 0 locally, 1 on Render. Behind two proxies (for example a CDN and Caddy) set 2 |
| `SITETESTER_DATA` | Data folder | `./data` |
| `SITETESTER_KEEP_RUNS` | Results kept per site | 50 |
| `SITETESTER_NO_SANDBOX` | `1` when Chromium cannot use its own sandbox (containers) | off |

**Sign-in and roles**

| Name | Meaning |
|---|---|
| `SUPABASE_URL`, `SUPABASE_KEY` | Email and password accounts. Use the publishable key, never the secret key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in |
| `OWNER_EMAILS` | Confirmed emails that are admins, comma separated |
| `ALLOWED_GITHUB_USERS` | GitHub user names that are admins, comma separated |
| `OPEN_SIGNUP` | `1` lets anyone else sign in as a guest |
| `APP_PASSWORD` | Optional admin password, 12 or more characters |
| `SITETESTER_AUTH_TRIES` | Email sign-in, sign-up and reset requests allowed per address per 10 minutes (default 20) |
| `SITETESTER_GLOBAL_FAIL_CEILING` | Wrong passwords from all addresses together in 10 minutes before password sign-in is paused for everyone (default 200). Each address is limited to 10 on its own |
| `SITETESTER_DATA_KEY`, `SITETESTER_DATA_KEY_OLD` | Encrypt saved sign-ins, and change the key. See section 9 |

The settings start with `SITETESTER_` because the project was first called SiteTester. They are unchanged so existing setups keep working.

The server refuses to start with an inconsistent combination (for example a client id without its secret, or a public address with no sign-in) and prints why.

**Limits**: see section 6.

**Testing behaviour**

| Name | Meaning | Default |
|---|---|---|
| `SITETESTER_NAV_TIMEOUT_MS` | Page load timeout | 120000 |
| `SITETESTER_IGNORE_HTTPS_ERRORS` | `1` accepts self-signed certificates | off |
| `GITHUB_TOKEN` (or `GH_TOKEN`) | Raises the GitHub request limit from 60 to 5,000 an hour | none |
| `OLLAMA_URL` | Where the local model runs (must be this computer) | `http://127.0.0.1:11434` |
| `HEADED` | `1` shows the browser window when running a downloaded automation script | off |
| `SITETESTER_HEADLESS_LOGIN` | `1` lets recording and sign-in windows open on a computer with no screen (for tests). Without it, they are switched off when there is no `DISPLAY` on Linux | off |

## 11. Hosting

- **Your own computer:** `npm start`. No sign-in needed.
- **Render (free plan):** see [DEPLOY-RENDER.md](../DEPLOY-RENDER.md). Uses the included `Dockerfile` (Playwright image) and `render.yaml`. Pushing to GitHub redeploys automatically.
- **Your own server with HTTPS:** see [DEPLOY.md](../DEPLOY.md), which uses `compose.yaml` and Caddy.

The `Dockerfile` installs exactly the versions in `package-lock.json` (`npm ci`), checks `/health` every 30 seconds, and starts the app under `tini` so shutdown signals reach it. On a stop or redeploy (SIGTERM) the server stops accepting visitors, stops running tests and closes every browser before exiting. Render's `render.yaml` sets `healthCheckPath: /health`; with a Docker service Render also needs an init process, which `tini` provides, and `compose.yaml` uses `init: true`.

Never expose the app to the internet without sign-in and HTTPS.

## 12. Command line and CI

```
npm run cli -- --url http://localhost:5173
npm run cli -- --project "My shop" --viewport desktop,mobile --out reports
npm run cli -- --all --pages-only
```

| Option | Meaning |
|---|---|
| `--url`, `--project`, `--all` | What to test: an address, a saved project, or every saved project |
| `--viewport` | `desktop`, `tablet`, `mobile`, comma separated (default `desktop`) |
| `--out` | Folder for HTML and JSON reports (default `reports`) |
| `--pages-only` | Do not try buttons and forms |
| `--max-pages`, `--max-depth`, `--max-elements` | Limits for this run (1 to 500, 0 to 10, 1 to 200) |
| `--ignore-path <rule>` | Skip pages whose address starts like this (`*` matches anything). Repeat for more |
| `--ignore-selector <css>` | Skip controls matching this CSS selector. Repeat for more |
| `--expectations <file.json>` | A JSON list of "click this, expect that" rules |
| `--console off\|report\|fail-errors\|fail-all` | What to do with browser console problems (default `report`) |
| `--fail-on-console` | Same as `--console fail-errors` |
| `--ignore-console <text>` | Ignore console messages containing this text (`*` matches anything). Repeat for more |
| `--fail-on failures\|warnings` | What gives exit code 1. With `warnings`, slow or warned pages count too (default `failures`) |
| `--junit <file.xml>` | Also write JUnit XML: one test case per page and per control |
| `--speed slow\|normal\|fast` | How fast to click (default `fast`) |
| `--full --yes` | Really submit forms and allow write requests |
| `--help` | Show the options |

Options given here replace saved project settings for this run only. After every run the command line prints a console summary: counts by level and the five most common messages. Exit code: 0 no failures, 1 failures found (or warnings with `--fail-on warnings`, or console problems that the `--console` setting treats as failures; the output says so), 2 could not run. Unknown values print a clear message and the usage text.

**GitHub Action.** The repository has a ready-made action (`action.yml`):

```
- uses: riddhisc/Verity-QA@main
  with:
    url: https://staging.example.com
    viewport: desktop,mobile
    fail-on: failures
    console: fail-errors
    ignore-console: |
      thirdparty-widget*
```

The `console` input is `off`, `report`, `fail-errors` or `fail-all`; `ignore-console` is a list with one pattern per line. Both reach the script through environment variables.

It installs Node, the app and Chromium, runs the command line, and uploads the reports (including `results.xml`) as an artifact.

## 13. Automated tests

`npm test` runs these suites. The tests start their own demo site on a free port, so `npm run demo` can stay running. `npm run typecheck` checks the types and must be clean.

| Suite | What it checks |
|---|---|
| `test/e2e.ts` | A full run against the demo site: pages, controls, safe mode, reports, mobile, command line |
| `test/scripts.ts` | Recording, describing, validating, running and exporting automation scripts |
| `test/features.ts` | Speed report, GitHub scan, ignore rules, expectations |
| `test/deploy.ts` | Startup rules, sign-in cookies, host checks, safe configuration |
| `test/signin.ts` | GitHub sign-in with a fake provider |
| `test/accounts.ts` | Separate workspaces, guest limits, roles, blocked private addresses |
| `test/email.ts` | Email sign-up, confirmation, forgot password, with a fake provider |
| `test/focus.ts` | Important pages and description |
| `test/history.ts` | Saving, listing and deleting results |
| `test/scanlimit.ts` | Daily GitHub scan limit for guests |
| `test/tokens.ts` | Design tokens in the stylesheet match `docs/design-tokens.json` |
| `test/ignore.ts` | Skip-rule matching, speed on long paths, list limits |
| `test/ratelimit.ts` | Wrong-password limits (Basic and form), proxy address rule, bounded memory |
| `test/browser.ts` | Browser flags, blocked address ranges, missing-browser message |
| `test/guestrepos.ts` | Guests cannot scan private repositories |
| `test/headers.ts` | Security headers everywhere, no inline code, no policy violations in a browser |
| `test/refund.ts` | Refused starts do not use up the daily tests |
| `test/store.ts` | Safe saving, parallel saves, damaged files, similar names |
| `test/scriptrace.ts` | Only one script run or recording starts at a time |
| `test/sessions.ts` | Owner status re-checked, logout revokes, `SESSION_DAYS`, GitHub folder by number |
| `test/recordmask.ts` | The recorder hides sensitive fields |
| `test/health.ts` | `/health`, rate limit, clean shutdown closes browsers |
| `test/report.ts` | Report sections, stable comparison keys, unmatched expectations |
| `test/cli.ts` | Command line options, exit codes, JUnit, console flags and exit codes |
| `test/redact.ts` | Secrets are hidden in console text |
| `test/console.ts` | Every console level, merging, the 100-entry limit, late messages, a failed DevTools connection |
| `test/consolepolicy.ts` | Console settings, ignore patterns, and what each policy does to a page |
| `test/windows.ts` | Recording and sign-in switched off without a screen |
| `test/encrypt.ts` | Encryption of saved sign-ins and changing the key |

Real Google, GitHub and Supabase sign-in are tested only against fake providers here. Email sign-up and the confirmation link have been confirmed by hand on the hosted site. Google and GitHub sign-in, and the forgot-password email, should be tried once on your own deployment.

## 14. Security notes

- Sessions are signed cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on a public address). OAuth uses a state cookie to prevent forged callbacks.
- Sign-in attempts are rate limited per address (see section 6, Sessions). The address comes from one place only, controlled by `TRUST_PROXY_HOPS`, so a visitor cannot dodge the limit by writing a fake `X-Forwarded-For` header.
- Sessions are checked against the current admin lists on every request and can be ended on the server by signing out.
- All pages use a strict content policy: no inline scripts or styles, no framing. The downloaded HTML report has its own policy with no scripts.
- Guest browsers also refuse WebRTC address leaks, and the start site's address is fixed to the one checked at the start of the test. Extra reserved address ranges (documentation, 6to4, Teredo) are refused.
- Guest tests refuse private, local and internal addresses, and block requests to them from inside the tested page, so a guest cannot use the server to probe its network. This is a safeguard, not a guarantee.
- Text from tested sites (page names, addresses, messages) is shown as plain text, never as HTML.
- Saved site sign-ins in `data/sessions/` can be used to access accounts. They are admin only; never share or commit them. They can be encrypted (section 9).
- Guests can only scan public GitHub repositories, even if the server's token can read private ones.
- Report a security problem as described in [SECURITY.md](../SECURITY.md).
- Sensitive information (keys, tokens) belongs in environment variables, never in the repository.
- Only test websites you own or have permission to test.

## 15. Known limits

- **Free hosting.** On Render's free plan the app sleeps after 15 minutes without visits (about a minute to wake), and saved projects and reports are erased when it restarts. Use a paid disk or your own server to keep data.
- **Small machine.** Chromium may crash on a very small server. If tests crash, this is the likely cause.
- **Counters reset on restart.** Daily test counts and live state are held in memory.
- **Not load tested.** Two tests at once is a conservative guess for the free plan.
- **Shared GitHub request limit.** All scans share one limit unless `GITHUB_TOKEN` is set.
- **Console capture is Chromium only.** Crash stacks, browser warnings and issues need a DevTools connection. If it fails, only the basic console report is kept. Redaction of secrets is best effort.
- **Single-page apps.** Route changes inside a single-page app are not timed.
- **Wording-based safety.** Risky controls are recognised by their words, class names, test ids, titles and icon names, in English and a few other languages. A control with none of these can still be missed, and common words such as "order" or "reset" can cause harmless controls to be skipped.
- **Scope.** Verity-QA checks that pages load and controls work. It does not yet audit accessibility, compare screenshots between runs, or test controls that only appear after another click.
- **Comparison keys changed.** Controls are now matched between runs by id, test id, name or label instead of their position. The first comparison with a run saved by an older version may list some items as new or fixed.
- **Address pinning is partial.** For guests, the start site is pinned to the address checked at the start; other sites the page loads are checked request by request.
- **GitHub owner lists.** A list of user names is matched when someone signs in; if a name is released and taken by someone else, they would match it. List GitHub ids to avoid this.
- **Describing scripts** needs a local model and its quality varies; read every step.

## 16. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| "No open ports detected" on Render | Set `HOST` to `0.0.0.0` and `PUBLIC_HOST` to your address |
| `{"error":"Forbidden"}` page | `PUBLIC_HOST` is missing or does not match the address you opened |
| Server stops on start with a message | A sign-in setting is incomplete; the message says which |
| Everyone is signed out after a restart | Set `SESSION_SECRET` |
| "Too many wrong passwords" | Wait 10 minutes. Behind a proxy, check `TRUST_PROXY_HOPS` (a wrong value makes everyone look like one address) |
| Render says the service is unhealthy | `healthCheckPath` must be `/health` (it is in `render.yaml`) |
| "You have used your N tests for today" | Guest daily limit; try tomorrow or raise `SITETESTER_GUEST_DAILY_RUNS` |
| "The server is busy" | Two tests are already running; try again in a minute |
| Confirmation email never arrives | Supabase's built-in sender allows only a few emails an hour; add your own SMTP |
| Push says "nothing to commit" | The new files were not copied into the repository folder; check the folder path and copy again |
| Old page after deploying | Wait until Render shows Live, then press Ctrl+F5 |
| Test browser will not start | Run `npm run setup`; in a container set `SITETESTER_NO_SANDBOX=1` |
| "Recording and sign-in windows need a screen" | The server has no display. Use your own computer for these |

## 17. Project layout

```
Verity-QA/
├── src/              server and test engine (TypeScript)
├── web/              interface: React + TypeScript source (built to web-dist/)
├── public/           style.css, and the original plain interface (fallback)
├── test/             automated test suites
├── demo/site.mjs     small site with deliberate faults, for trying and testing
├── docs/             this documentation, DESIGN.md, design-tokens.json, images/
├── Dockerfile        Playwright image for hosting
├── action.yml        GitHub Action for CI
├── tsconfig.json     type checking (npm run typecheck)
├── .github/          CI workflow and Dependabot
├── SECURITY.md       how to report a problem
├── compose.yaml      own-server setup with Caddy
├── render.yaml       Render service definition
├── DEPLOY.md, DEPLOY-RENDER.md, README.md
└── package.json      scripts: start, demo, cli, test, typecheck, setup
```

Languages and tools: Node.js 20 or newer, TypeScript run directly with `tsx`, Playwright for the browser, React, TypeScript and Vite for the interface (build it with `npm run build:ui`; the Docker image does this for you).

## 18. Changing and releasing

1. Make the change and run `npm run typecheck` and `npm test`. After changing dependencies, run `npm install --package-lock-only` and commit `package-lock.json`.
2. If the interface changed, follow section 16 of [DESIGN.md](DESIGN.md) (tokens, contrast, screenshots).
3. If a setting, route or limit changed, update sections 6, 8 and 10 here.
4. Commit and push to GitHub:

```
git add .
git status
git commit -m "Describe the change"
git push
```

5. Render redeploys on its own. Wait until it shows **Live**, then open the site and press Ctrl+F5.

## The React interface

The interface lives in `web/` and is built with Vite into `web-dist/`, which the Node server sends (`src/ui.ts`).

- `npm run build:ui` builds it once. `npm run dev:ui` starts Vite on port 5173 with hot reload and forwards `/api` to the server on port 3000, so run `npm start` in another terminal first.
- One page, six views: Home, Settings, Automation scripts, GitHub workflows, Sign in and Reset password. A tiny router (`web/src/router.tsx`) changes the view without reloading the page.
- `web/src/session.tsx` loads who is signed in once. Guest limits, the Admin tag and the guest notice all come from it.
- `useEvents` in `web/src/lib.ts` opens the live event streams (`/api/events`, `/api/github/events`, `/api/script/events`).
- Nothing about the API changed. The security rules did not change either: the same strict content security policy applies, so the build must not use inline scripts or styles.
- If `web-dist/` does not exist, the server sends the original plain pages from `public/`. Delete that fallback once the React interface has been in use for a while.
- `npm test` includes `test/ui.ts`, which drives the built interface in a real browser. It is skipped with a message when the interface has not been built (it fails instead when the `CI` variable is set).


## Upload buttons and sample files

Some pages need a file: a barcode scanner, a profile picture, a document upload. Under **More options** on Home, choose a **sample file for uploads** (png, jpg, gif, webp, pdf, txt or csv; up to 8 MB, or 2 MB on guest accounts). Verity-QA keeps one sample file per account and hands it to every upload button and file field it meets, including buttons that open the browser's file picker. Without a sample file those controls are reported as "not verified" with a note on what to do. Remove the file from the same place at any time.

Styled checkboxes and switches that are hidden behind a label are clicked through the label, as a visitor would. Controls that are hidden or off screen are reported as "not verified", not as failures.

## The report

The HTML report opens with a result line (passed, failed, needs a look, or unfinished), then a scoreboard: total checks, passed, failed, need a look and skipped. Every page and every control counts as one check. Failures follow, grouped by page with the page's address, what happened, a plain-words suggestion, steps to reproduce and a screenshot. Identical failures on one page are merged into one finding. Console problems, comparison with the last run, speed and everything else come after.
