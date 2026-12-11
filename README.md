# Verity-QA

**Find what's broken on your website before your visitors do.**

[![CI](https://github.com/riddhisc/Verity-QA/actions/workflows/ci.yml/badge.svg)](https://github.com/riddhisc/Verity-QA/actions/workflows/ci.yml)
![Node 20+](https://img.shields.io/badge/node-20%2B-0f766e)
![Playwright](https://img.shields.io/badge/browser-Playwright%20%2B%20Chromium-0f766e)
![License MIT](https://img.shields.io/badge/license-MIT-0f766e)

Verity-QA opens your website in a real browser, visits every page it can reach, clicks the buttons, fills in the forms, and shows you what fails, live. It then remembers each run, so the next report tells you what is new, what is still broken and what you fixed.

It runs on your computer with no paid services or API keys. A hosted mode with sign-in also exists, so a team or the public can use it from a link.

**Live demo:** https://verity-qa.onrender.com (sign in as a guest; limits apply)

![Verity-QA home page: enter an address and press Start test](docs/images/01-home.png)

## Contents
[What it does](#what-it-does) · [See it work](#see-it-work) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Architecture](#architecture) · [Safe by default](#safe-by-default) · [Reading results](#reading-results) · [More features](#more-features) · [Command line and CI](#command-line-and-ci) · [Hosting and accounts](#hosting-and-accounts) · [Security](#security) · [Tests](#tests) · [Limits](#limits) · [Documentation](#documentation)

## What it does

| | |
|---|---|
| **Pages** | Follows links from your start page and reports broken links, error pages (404, 500), crashes and everything the browser console says. |
| **Buttons and forms** | Clicks buttons and fills forms with empty, invalid and valid test data, then checks that something sensible happened. |
| **Speed** | Times real page loads, lists the slowest first and gives plain advice on likely causes. |
| **Screens** | Desktop, tablet and mobile, one after the other. |
| **Your own rules** | "After clicking this, expect that" checks, important pages tested first, and pages or controls to skip. |
| **Reports** | HTML, JSON and JUnit output, plus a comparison with the last run: new, still broken, fixed. |
| **Safe by default** | Dry run never submits a form or sends data, and skips anything that looks like delete, pay or log out. |
| **Automation scripts** | Record or describe a task and export it as a Playwright script. |
| **GitHub workflows** | Scans a profile or repository for failing GitHub Actions and suggests what to do. |
| **CI ready** | A command line, exit codes and a ready-made GitHub Action. |

## See it work

**1. Start a test and watch it live.** The page being tested is shown while results appear. You can pause, step one action at a time, stop, or change the speed.

![A test in progress with a live view of the page](docs/images/02-running.png)

**2. Read the result.** Problems come first. Each one says what happened and how to repeat it, with a screenshot.

![Test results: passed, to review and problems](docs/images/03-results.png)

**3. Keep projects and history.** Save a site once, re-test it with one click, and see what changed since last time.

![Projects and history in Settings](docs/images/04-settings-projects.png)

**4. Record or describe a task, then export a script.**

![Automation scripts: describe or record, check the steps, run live, download](docs/images/08-scripts.png)

**5. Scan GitHub Actions for failing workflows.**

![GitHub workflows scan](docs/images/07-github.png)

**6. Works on a phone too.**

<img src="docs/images/09-home-mobile.png" alt="Verity-QA on a phone" width="280">

### An example, in words

You test an online shop. Verity-QA reports:

- `/checkout`: the "Place order" button does nothing. Check by hand.
- `/missing`: HTTP 404, linked from the home page.
- `/contact`: the form sends but shows no confirmation message.
- `/pricing`: loads in 4.2 s. Slow, with advice.

You fix them, press **Start test** again, and the next report says which items are fixed.

## Quick start

Needs Node.js 20 or newer.

    git clone https://github.com/riddhisc/Verity-QA.git
    cd Verity-QA
    npm install
    npm run setup      # downloads the Chromium test browser, one time
    npm run build:ui   # builds the React interface (repeat after changing web/)
    npm start          # then open http://localhost:3000

To see it find real problems, run `npm run demo` in a second terminal and test `http://localhost:4100`. That demo site has deliberate faults: a missing page, a server error, a crash, a broken image, a failing API call, a button that does nothing, and more. Linux may also need `npx playwright install-deps chromium`.

## How it works

```mermaid
flowchart LR
    A[Enter an address] --> B[Open in Chromium]
    B --> C[Load the page and record errors, status and speed]
    C --> D[Find links, buttons, forms and fields]
    D --> E{Safe to try?}
    E -- no: delete, pay, log out, ignored --> F[Skip and say why]
    E -- yes --> G[Click or fill, then watch what happens]
    G --> H[Verdict: working, broken, no effect, not verified]
    F --> I
    H --> I[Queue newly found pages]
    I --> C
    I --> J[Report and comparison with the last run]
```

For each page the tool reloads it before every control, so one control cannot disturb the next. After each action it compares a fingerprint of the page before and after, and watches network requests, console errors, dialogs and address changes to decide what happened.

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Your browser"]
        UI["Interface: React + Vite + TypeScript<br/>Home, Settings, Scripts, GitHub"]
    end
    subgraph Server["Node.js server (TypeScript, run with tsx)"]
        HTTP["server.ts<br/>routing, sign-in, sessions, headers, limits"]
        LIM["limits.ts, ratelimit.ts<br/>guest limits and rate limits"]
        NG["netguard.ts<br/>public addresses only for guests"]
        RUN["runner.ts<br/>jobs, results, comparison"]
        CR["crawler.ts + interact.ts + safety.ts<br/>crawl, try controls, judge outcomes"]
        BR["browser.ts<br/>the one place Chromium starts"]
        STORE["store.ts, fsafe.ts, secure.ts<br/>safe saving, optional encryption"]
        SCR["recorder.ts, steps.ts, script-runner.ts, ai.ts<br/>automation scripts"]
        GH["github.ts<br/>workflow scans"]
        REP["report.ts, junit.ts<br/>HTML, JSON, JUnit"]
    end
    CLI["cli.ts<br/>command line and CI"]
    CH["Chromium via Playwright"]
    DISK[("data/<br/>projects, sessions, runs, history")]
    SITE["The website being tested"]
    OLL["Ollama on your computer<br/>optional, for describing scripts"]
    GHAPI["GitHub API"]

    UI <-->|"HTTP and live event stream"| HTTP
    HTTP --> LIM
    HTTP --> RUN
    HTTP --> SCR
    HTTP --> GH
    RUN --> CR
    CLI --> RUN
    CR --> BR
    SCR --> BR
    BR --> CH
    CH --> SITE
    CR --> NG
    RUN --> REP
    RUN --> STORE
    STORE --> DISK
    SCR --> OLL
    GH --> GHAPI
```

**Key design choices**

- **A React interface with a small build.** The interface in `web/` is React and TypeScript, built by Vite into static files that the Node server sends. It reuses one stylesheet driven by documented design tokens and talks to the server through the same JSON and event-stream API as before. The server itself runs TypeScript directly with `tsx`. If the interface has not been built, the server falls back to the original plain pages in `public/`.
- **One browser launcher.** Every Chromium start goes through `src/browser.ts`, which sets the safe flags, handles a missing browser with a plain message, and pins the checked address for guest tests.
- **Per-person workspaces.** Each signed-in person has their own folder, and live state is kept per person, so nobody sees anyone else's projects, results or running tests.
- **Live view.** The server streams screenshots and events to the page over a server-sent event stream.
- **Safe saving.** Files are written to a temporary file and renamed, changes to one folder happen one at a time, and a damaged file is set aside instead of crashing the app.
- **Fixed rules for everyone.** Limits for guest accounts are enforced on the server again, so editing the page cannot raise them.

| Folder | What is in it |
|---|---|
| `src/` | Server and test engine (TypeScript) |
| `docs/system-design/` | System design: architecture, technology choices and why, data flow, security, deployment, trade-offs, testing |
| `web/` | The interface: React + TypeScript pages and components, built with Vite into `web-dist/` |
| `public/` | `style.css` (the design system, used by the React interface) and the original plain-HTML interface, kept as a fallback |
| `test/` | 26 automated test suites |
| `demo/site.mjs` | A small site with deliberate faults, for trying and testing |
| `docs/` | Documentation, design guide, design tokens, screenshots |
| `data/` | Saved projects, sign-ins and results. Never committed to Git |

Every module is described in [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md), section 7.

## Safe by default

- **Dry run (default):** forms are not submitted, and POST, PUT, PATCH, DELETE, beacons and WebSocket messages from the page are blocked. Anything blocked is reported as *not verified*.
- **Full:** forms are submitted and requests go through. Use only a test copy with test accounts.
- **In every mode,** controls and links that look destructive or account-changing are skipped. The tool reads their words (delete, remove, pay, buy, send, cancel, log out, publish and similar, in English and a few other languages), class names, test ids, titles and icon names, so an icon-only trash button is caught too.

Dry run is a safeguard, not a guarantee. A site that changes data on a GET request will still change it, and a control with no clue at all can still be missed.

## Reading results

| | Meaning |
|---|---|
| **Pages** | passed, warning, failed, skipped |
| **Controls** | working (something happened without errors), broken, no effect (check by hand), not verified, skipped |

"Working" and "passed" do not mean the result is correct. Use expectations for that. The HTML report lists failures first, then collapsed sections for warnings, no-effect and not-verified controls, and a table of every page with status, HTTP code and load time.

Each run is compared with the last complete run for the same address, screen size and mode. Controls are matched by id, test id, name or label, so a small layout change does not show up as a new failure.

### Reading console problems

The **Console** filter lists what the browser console said, grouped by message. Start with the red ones: a crash or an error with a count in the hundreds usually has one cause. Each message shows the page, where it came from (`file:line`), which button was being tested when it happened, and the stack. Messages you cannot fix, such as a third-party widget, can go on the ignore list: they stay visible under "Ignored" but never fail a test. Choose how strict to be in **More options**: `report` shows everything, `fail-errors` fails a page on errors and crashes, `fail-all` also fails on warnings. On the command line use `--console` and `--ignore-console`.

## More features

**Projects and sign-in.** Save a project, press **Open sign-in window**, sign in in the browser that opens, then save the session. Cookies, localStorage and IndexedDB are kept in `data/sessions/` (optionally encrypted with `SITETESTER_DATA_KEY`). That file can be used to access your account, so never share or commit it. Sign-in windows need a screen, so they work on your own computer.

**Expectations.** A JSON list in the test settings. `path` is the page, `click` a CSS selector:

    [
      { "path": "/shop", "click": "#add", "expect": { "selector": "#cart-count", "increases": true } },
      { "path": "/", "click": "#help", "expect": { "selector": "#help-box", "visible": true } },
      { "path": "/", "click": "#about", "expect": { "urlContains": "/about" } },
      { "path": "/form", "click": "#check", "expect": { "selector": "#result", "textContains": "OK" } }
    ]

An expectation for a page the test never visited is reported as *not verified*, not silently dropped.

**Automation scripts.** Record a task, describe it, or both; check the steps; run them live; download a Playwright script.
- Describing needs [Ollama](https://ollama.com) and a model on your computer (`ollama pull qwen2.5-coder:7b`). Check the model's license. The model only suggests steps, which are validated; it never runs code.
- Recording opens a real browser: your actions really happen. Passwords, card details, one-time codes and secret-looking fields are not recorded.
- A downloaded script has **no safe mode**. Run it with `node automation-script.mjs` only against a test copy.

**Speed.** Real page loads, slowest first, with advice. 3 s or more is a warning; 60 s or more is a failure. Settings: `SITETESTER_NAV_TIMEOUT_MS` (default 120000), `SITETESTER_IGNORE_HTTPS_ERRORS=1` for self-signed certificates. Try `http://localhost:4100/to-slow` on the demo site.

**GitHub workflows.** Paste a profile or repository link. It lists failing GitHub Actions workflows and suggests re-run, investigate or fix. It only reads. Set `GITHUB_TOKEN` for a higher request limit. Guests can scan public repositories only.

## Command line and CI

    npm run cli -- --url http://localhost:5173
    npm run cli -- --project "My app" --viewport desktop,mobile
    npm run cli -- --url https://staging.example.com --max-pages 30 --ignore-path "/admin*" --junit results.xml --fail-on warnings

Options: `--out`, `--pages-only`, `--max-pages`, `--max-depth`, `--max-elements`, `--ignore-path` and `--ignore-selector` (repeatable), `--expectations <file.json>`, `--console off|report|fail-errors|fail-all`, `--fail-on-console`, `--ignore-console` (repeatable), `--fail-on failures|warnings`, `--junit <file.xml>`, `--speed`, `--full --yes`. Run with `--help` for the list.
Exit code: 0 no failures, 1 failures (or warnings with `--fail-on warnings`), 2 could not run.

Use it in GitHub Actions with the ready-made action from this repository:

    - uses: riddhisc/Verity-QA@main
      with:
        url: https://staging.example.com
        viewport: desktop,mobile
        fail-on: failures
        console: fail-errors

It installs the app and Chromium, runs the check, and uploads the reports (and a JUnit file) as an artifact.

## Hosting and accounts

Run it on your own computer with `npm start`, or host it for others:

- [DEPLOY-RENDER.md](DEPLOY-RENDER.md): Render free plan, with Google, GitHub and email sign-in.
- [DEPLOY.md](DEPLOY.md): your own server with HTTPS (Docker Compose and Caddy).

There are two kinds of account. **Admins** (owners) have every feature. **Guests** (when `OPEN_SIGNUP=1`) get safe mode only, public websites only, 15 pages per test, 10 tests a day and 5 minutes per test, and can scan public GitHub repositories only. Limits are in [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md), section 6.

Never expose the app without sign-in and HTTPS. Behind a proxy, set `TRUST_PROXY_HOPS` (1 on Render, automatic) so password limits see each visitor's real address. The server answers `GET /health` for hosting checks.

## Security

- Signed, revocable sessions; admin status is re-checked on every request; password guessing is limited per address.
- Strict content-security policy and other security headers on every response; downloaded reports have their own strict policy.
- Guest tests refuse private, local and internal addresses and block requests to them from inside the tested page.
- Safe file saving, and optional AES-256-GCM encryption of saved sign-ins.
- Found a problem? See [SECURITY.md](SECURITY.md).

## Tests

    npm test             # 26 suites, using their own copy of the demo site on a free port
    npm run typecheck    # strict TypeScript

CI runs both on Node 20 and 22. Real Google, GitHub and Supabase sign-in are tested only against fake providers, so try them once on your own deployment.

## Limits

- Controls that appear only after another click (inside a modal or menu) are not tested.
- Accessibility checks and screenshot comparison between runs are not included yet.
- Each control is tried after reloading the page, but cookies and stored data carry over.
- File uploads are not tested. Links that only work by script without an address may be missed.
- On Render's free plan the app sleeps when idle and saved data is erased on restart.

## Documentation

- [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md): how to use it, how it works, configuration, API, tests and limits.
- [docs/DESIGN.md](docs/DESIGN.md): interface design, lo-fi wireframes, hi-fi screens, colours, type and components.
- [docs/design-tokens.json](docs/design-tokens.json): every colour and its role.
- [SECURITY.md](SECURITY.md): how to report a security problem.

The project was first called SiteTester, so its settings still start with `SITETESTER_`. They have not changed.

## Built with

| Tool | License |
|---|---|
| [Playwright](https://playwright.dev) and Chromium | Apache-2.0, BSD-3-Clause and others |
| [tsx](https://github.com/privatenumber/tsx) | MIT |
| [React](https://react.dev) | MIT |
| [Vite](https://vite.dev) and `@vitejs/plugin-react` (build only) | MIT |
| TypeScript, `@types/node` and `@types/react` (development only) | Apache-2.0, MIT |

Built by [Riddhi Chavan](https://github.com/riddhisc). Released under the MIT license.
