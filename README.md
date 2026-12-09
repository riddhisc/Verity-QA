# Verity-QA

Opens your website in a real browser, visits its pages, tries its buttons and forms while you watch, and reports what failed.
Runs on your computer with no paid services or API keys. A hosted mode with sign-in also exists: see [DEPLOY.md](DEPLOY.md) and [DEPLOY-RENDER.md](DEPLOY-RENDER.md).

The project was first called SiteTester, so its settings still start with `SITETESTER_`. They have not changed.

## Documentation
- [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md): how to use it, how it works, configuration, API, tests and limits.
- [docs/DESIGN.md](docs/DESIGN.md): interface design, lo-fi wireframes, hi-fi screens, colours, type and components.
- [docs/design-tokens.json](docs/design-tokens.json): every colour and its role.

## Setup
Needs Node.js 20 or newer and an internet connection for the first install.

    npm install
    npm run setup      # downloads the Chromium test browser, one time
    npm start          # then open http://localhost:3000

Try it on the demo site: run `npm run demo` in a second terminal and test `http://localhost:4100`.
`npm test` checks the tool against its own copy of the demo on a free port, so `npm run demo` can keep running. `npm run typecheck` checks the types.

## Modes
- **Dry run (default):** forms are not submitted, and POST, PUT, PATCH, DELETE, beacons and WebSocket messages from the page are blocked. Anything blocked is reported as *not verified*.
- **Full:** forms are submitted and requests go through. Use only a test copy with test accounts.

Dry run is a safeguard, not a guarantee. A site that changes data on a GET request will still change it.
In every mode, controls and links mentioning delete, remove, pay, buy, send, logout and similar are skipped.
This relies on their wording, so an unlabelled icon button can be missed.

## Hosting on a server
See [DEPLOY.md](DEPLOY.md) (own server) and [DEPLOY-RENDER.md](DEPLOY-RENDER.md) (Render, with Google and GitHub accounts).
Never expose the app without sign-in and HTTPS.
Behind a proxy, set `TRUST_PROXY_HOPS` (1 on Render, which is automatic) so password limits see each visitor's real address. The server answers `GET /health` for hosting checks. Details are in [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md), sections 6 and 10.

## Results
Pages: passed, warning, failed, skipped.
Controls: working (something happened without errors), broken, no-effect (check by hand), not-verified, skipped.
"Working" and "passed" do not mean the result is correct. Use expectations for that.

## Projects and sign-in
1. Open the options panel, type a project name and press **Save project**.
2. Press **Open sign-in window**, sign in in the new browser, then press **I have signed in, save session**.

Cookies, localStorage and IndexedDB are saved in `data/sessions/`; sessionStorage is not.
That file can be used to access your account: never share or commit it (`data/` is in `.gitignore`).
If a session expires, sign in again.

## Expectations
A JSON list in the options panel. `path` is the page, `click` a CSS selector:

    [
      { "path": "/shop", "click": "#add", "expect": { "selector": "#cart-count", "increases": true } },
      { "path": "/", "click": "#help", "expect": { "selector": "#help-box", "visible": true } },
      { "path": "/", "click": "#about", "expect": { "urlContains": "/about" } },
      { "path": "/form", "click": "#check", "expect": { "selector": "#result", "textContains": "OK" } }
    ]

Expectations run only on pages the test visits. Check that they appear in the results.

## Automation scripts
Open **Automation scripts**. Record a task, describe it, or both; check the steps; run them live; download a Playwright script.

- Describing needs [Ollama](https://ollama.com) and a model on your computer (`ollama pull qwen2.5-coder:7b`). Check the model's license. Quality varies, so read every step.
- The model reads up to 6 pages of your site. It only suggests steps, which are validated; it never runs code.
- Recording opens a real browser: your actions really happen. Passwords, card details, one-time codes and fields named like secrets are not recorded (a placeholder is saved instead). Other typed text is, so avoid private data.
- Recording and sign-in windows need a screen, so they are switched off on a server without one.
- Safe mode stops when a step would send data. Delete, pay, send and sign-out actions are never performed.
- A downloaded script has **no safe mode**. Run it with `node automation-script.mjs` (set `SITETESTER_PASSWORD` if it asks), only against a test copy.
- Frames inside a page and uploads are not recorded.

## Speed
The **Speed** filter lists real page loads slowest first, with advice. 3 s or more is a warning; 60 s or more is a failure.
Route changes inside a single-page app are not timed. The advice is rule-based and lists likely causes, not proven ones.
Settings: `SITETESTER_NAV_TIMEOUT_MS` (default 120000), `SITETESTER_IGNORE_HTTPS_ERRORS=1` for self-signed certificates.
Run `npm run demo` and test `http://localhost:4100/to-slow` to see it.

## GitHub workflows
Paste a profile or repository link. Lists failing GitHub Actions workflows and suggests re-run, investigate or fix.
It only reads. Profile scans list public repositories only. For a higher request limit, start with `GITHUB_TOKEN=... npm start`.
Guest accounts can scan public repositories only, even if the token can read private ones. Admins can scan anything the token can read. Never commit a token.

## Reports
Each run offers HTML and JSON downloads, and is compared with the last complete run that had the same
address, screen size and mode. Screenshots can contain private data.

## Command line and CI

    npm run cli -- --url http://localhost:5173
    npm run cli -- --project "My app" --viewport desktop,mobile
    npm run cli -- --all

Options: `--out <folder>`, `--pages-only`, `--max-pages`, `--max-depth`, `--max-elements`, `--ignore-path` and `--ignore-selector` (repeatable), `--expectations <file.json>`, `--fail-on failures|warnings`, `--junit <file.xml>`, `--speed`, `--full --yes`. Run with `--help` for the list.
Exit code: 0 no failures, 1 failures (or warnings with `--fail-on warnings`), 2 could not run.
To use it in GitHub Actions, add the ready-made action from this repository:

    - uses: riddhisc/Verity-QA@main
      with:
        url: https://staging.example.com
        viewport: desktop,mobile
        fail-on: failures

It installs the app and Chromium, runs the check, and uploads the reports (and a JUnit file) as an artifact.
Projects and sessions live in `data/`, which is not in Git, so on a CI server use `--url`, or provide a data folder with `SITETESTER_DATA`.

## Limits
- Controls that appear only after another click (inside a modal or menu) are not tested.
- Accessibility checks and screenshot comparison between runs are not included yet.
- Each control is tried after reloading the page, but cookies and stored data carry over.
- File uploads are not tested. Links that only work by script without an address may be missed.
- Linux may also need `npx playwright install-deps chromium`.

## Dependencies
| Package | License |
|---|---|
| Playwright | Apache-2.0 |
| tsx | MIT |
| Chromium | BSD-3-Clause and others |
| TypeScript, @types/node (development only) | Apache-2.0, MIT |
