# 03 Technology choices

For each choice: what it is, why it was picked, what else was possible, and how it affects the rest of the system. "Impact" is the honest part: every choice costs something.

## At a glance

| Layer | Used | Main reason |
|---|---|---|
| Language | TypeScript | One language across server, tests, CLI and interface, with types catching mistakes |
| Server runtime | Node.js 20+ | Playwright is built for it, and it is good at many open connections |
| TypeScript execution | `tsx` | Run `.ts` directly: no compile step for the server |
| HTTP layer | Node's built-in `http` | A few dozen routes do not need a framework |
| Browser automation | Playwright + Chromium | Reliable, modern, has request interception and init scripts |
| Live updates | Server-sent events | One-way stream is all that is needed, and it works through proxies |
| Storage | JSON files | No database to install or host, easy to inspect and back up |
| Interface | React 19 + TypeScript + Vite | Component model, typed, fast builds, a stack employers recognise |
| Styling | One CSS file with design tokens | Small, consistent, no runtime cost |
| Sign-in | Owner password, Google, GitHub, Supabase email | Cover "just me", "my team" and "the public" with one codebase |
| Encryption | AES-256-GCM (`node:crypto`) | Standard authenticated encryption, no extra package |
| Local AI | Ollama | Runs on the owner's computer, so no data leaves it and there is no API bill |
| Packaging | Docker (two stages) on the Playwright image | Chromium and its system libraries are the hard part to install |
| Hosting | Render (free plan) | Free, deploys from the Dockerfile, health checks |
| CI | GitHub Actions | Runs the same typecheck, build and tests on Node 20 and 22 |
| Dependencies | Dependabot | Keeps versions fresh with reviewable pull requests |

---

## Language and runtime

### TypeScript, run with `tsx`

- **Why.** Most of the risk in this project is in data shapes passed between modules (a page result, a control verdict, a step). Types make a wrong shape a build error. Using the same language everywhere means the interface, server and tests share ideas and, where useful, code.
- **Why `tsx` and not a compile step.** The server starts with `tsx src/server.ts`. There is no `dist/` to keep in sync and no source maps to configure. Development and production run the same files.
- **Alternatives.** Plain JavaScript (faster to start, easier to break); compiling with `tsc` to `dist/` (adds a step and a folder); Bun or Deno (Playwright support and hosting images are less proven).
- **Impact.** Start-up pays a small transpile cost on each boot. `npm run typecheck` runs the real type checker because `tsx` does not check types. Node must be 20 or newer. One quirk is documented in `crawler.ts`: `tsx` wraps functions in a helper (`__name`) that does not exist inside the browser page, so code injected into pages is written to avoid named functions.

### Node.js and the built-in `http` module

- **Why.** The server's job is routing about thirty paths, holding long-lived connections for live updates, and starting browsers. It does no heavy computation itself. Node's event loop handles this well.
- **Why no Express or Fastify.** The routes, headers, cookies and body limits are all explicit in one file, `server.ts`, so a reviewer can see every security decision without following middleware. It also removes a dependency that would need updating.
- **Alternatives.** Express, Fastify, Hono. They would shorten some code and add conventions, plugins and a larger supply chain.
- **Impact.** Routing is a chain of `if` statements, which is fine at this size and would be the first thing to restructure if the API grows a lot (see [07](07-decisions-and-trade-offs.md)). Everything about request safety is in code we own and test.

---

## Browser automation

### Playwright with Chromium

- **What it does here.** Launches a real browser, loads each page, finds controls, clicks and types, listens to network and console events, takes screenshots for the live view, and records sign-ins.
- **Why Playwright.** It has what the safety model needs: request interception (`context.route`), scripts that run before any page script (`addInitScript`), saved login state (`storageState`), and a stable API across Chromium, Firefox and WebKit. Its Docker images bundle the system libraries.
- **Alternatives.** Puppeteer (Chromium only, less built-in interception ergonomics), Selenium (more setup, slower), a headless HTTP crawler such as Cheerio or `fetch` (cannot run JavaScript, so it would miss most modern sites and cannot click anything).
- **Impact.**
  - A real browser is the single biggest cost: roughly hundreds of megabytes of memory per test. This is why concurrency is capped at two and guests are limited in pages and minutes.
  - Chromium is a separate OS process, so a crashing page cannot crash the server.
  - The Playwright version is pinned and the Docker image tag must match it (`Dockerfile`), or the browser binary will not be found.
  - On some hosts Chromium's sandbox cannot start inside a container. `SITETESTER_NO_SANDBOX=1` is set on Render for that reason. The container itself is the isolation boundary there.

### Injected scripts for safe mode

Safe mode is enforced twice, on purpose. Network rules (`context.route`) block any request that is not a read. An injected script also replaces `fetch`, `XMLHttpRequest.send`, `navigator.sendBeacon`, `fetchLater` and form submission inside the page, so a request cannot even be attempted from inside the page. See [05](05-security-and-safety.md).

---

## Live updates

### Server-sent events instead of WebSockets or polling

- **Why.** Updates flow one way: server to page. Controls (pause, stop, speed) are separate small POST requests. SSE is plain HTTP, reconnects by itself, passes through proxies and CDNs without special configuration, and needs about ten lines on the server.
- **Alternatives.** WebSockets (two-way, but needs upgrade handling and more care with proxies and authentication), polling (simpler but laggy and wasteful, and a live screenshot would be choppy).
- **Impact.** Browsers limit open streams per site (six on HTTP/1.1 per host), which is fine because a page opens one. Large frames are dropped for slow viewers instead of queued. The stream replays what has happened so far on connect, so a reload loses nothing.

---

## Storage

### JSON files in `data/`

- **Why.** The data is small, owned by one person at a time, and read mostly as a whole (a run, a project list, a history). A database would add an install step, a connection string, migrations and a second thing to host.
- **How it is made safe.** `fsafe.ts` writes to a temporary file then renames it (all-or-nothing), serialises read-change-write steps per folder with a lock, and moves an unreadable file aside as `<name>.corrupt-<time>` instead of overwriting it. The History page reads small `meta/` summaries so it never opens large reports.
- **Alternatives.** SQLite (a good next step, see [07](07-decisions-and-trade-offs.md)), Postgres (needs hosting), a hosted database such as Supabase (already used for sign-in, but would tie every user of the open-source project to an account).
- **Impact.**
  - Zero setup, trivial backup (copy the folder), and any file can be opened in an editor.
  - No queries: filtering and sorting happen in memory after reading. This is fine for tens of runs per site (the newest 50 are kept, `SITETESTER_KEEP_RUNS`).
  - No cross-process locking. Running two server processes on one folder is not supported.
  - On free hosting the disk is erased on restart, so data is temporary there. This is documented in the interface and docs.

### Optional encryption of saved sign-ins

- **What.** When `SITETESTER_DATA_KEY` is set, saved site sign-ins (`data/**/sessions/*.json`) are encrypted with AES-256-GCM before they touch the disk. Values carry a `VQA-ENC1:` prefix, so files saved before encryption was turned on are still readable and are encrypted next time. A second key (`SITETESTER_DATA_KEY_OLD`) lets the key be changed without losing anything.
- **Why.** A saved sign-in can be used to act as the person on the tested site. It deserves more care than a report.
- **Impact.** Off by default so a fresh install works with no secrets. If the key is lost, those sign-ins are unreadable and must be recorded again.

---

## Interface

### React, TypeScript and Vite

- **Why.** The interface has real state: a stream of results being filtered, sorted and shown while the test runs, projects, history, three tools and guest limits that change what each page shows. A component model with typed state is clearer for that than scripts that rebuild the page by hand. It is also a widely used stack.
- **Why Vite.** Fast builds and a dev server that proxies the API, so interface work does not need the server restarted.
- **Why no router library or state library.** There are six views and the state is local to each. A forty-line history router (`router.tsx`) and React's own state and reducer are enough, and every extra package is something to keep updated.
- **How it was introduced.** The original interface was plain HTML, CSS and JavaScript. The React version reuses the same stylesheet and the same API, and the server still falls back to the plain pages when no build exists (`ui.ts`). This allowed the rewrite to be tested beside the old interface and merged without a flag day.
- **Alternatives.** Keep plain JavaScript (works, but each page re-implements state and rendering), Next.js (a server framework that would duplicate what `server.ts` already does), Svelte or Vue (equally valid, but React has the widest recognition).
- **Impact.**
  - There is now a build step. `npm run build:ui` makes `web-dist/`, and the Dockerfile builds it in a separate stage so the final image has no build tools.
  - The strict content policy (`script-src 'self'`) still holds because Vite emits external scripts and styles, not inline ones.
  - `rollup` is replaced with its WebAssembly build (`@rollup/wasm-node`, set under `overrides` in `package.json`). Some Windows machines block the native binary with Application Control. The WebAssembly build is slightly slower and works everywhere.
  - Initial JavaScript is about 250 kB (about 80 kB compressed), served with a long cache lifetime because file names contain a content hash.

### One stylesheet and design tokens

- **Why.** Colour, spacing and type in one place, as CSS variables, keep the look consistent. `docs/design-tokens.json` mirrors the variables and a test fails if they differ, so the design documentation cannot rot.
- **Alternatives.** Tailwind or CSS-in-JS (more tooling, and CSS-in-JS needs inline styles that the content policy forbids).
- **Impact.** Class names are shared, global and documented in `docs/DESIGN.md`. New components need CSS written by hand, which keeps the bundle small.

---

## Accounts and sign-in

| Method | Use | Why it exists |
|---|---|---|
| Owner password (`APP_PASSWORD`, at least 12 characters) | The person who runs the server | Simplest secure option when you are the only user |
| Google and GitHub OAuth | Guests and owners | No password to store, familiar to visitors |
| Email and password through Supabase Auth | Guests and owners | For people without Google or GitHub. Supabase stores and verifies the passwords, so this server never does. |

- **Why signed cookies and not a session table.** The cookie holds a small payload (account, label, random id, expiry) signed with HMAC-SHA256 and checked with a constant-time comparison. No session store means no database and nothing to lose on restart. Sign-out adds the id to `revoked-sessions.json`, which is how "sign out" stays real before the cookie expires.
- **Owner versus guest.** Decided by `OWNER_EMAILS` and `ALLOWED_GITHUB_USERS`, and rechecked on every request. Removing someone from the list takes effect immediately, not when their cookie expires.
- **Impact.** Sessions last seven days by default (`SESSION_DAYS`, 1 to 90). Changing `SESSION_SECRET` signs everybody out. If it is not set and there is no password or OAuth secret, a random one is made at start-up and sessions end on restart, which is safe but inconvenient, so the deploy docs say to set it.

---

## Optional local AI (Ollama)

- **What.** The automation-script page can turn a description such as "sign up and check the welcome message" into steps. It first reads the real controls on the site (visiting only, never clicking), gives them to a model running on the owner's computer, and validates the answer against the step format. Unknown actions are rejected, and steps that name an element that was not seen are flagged "unsure".
- **Why local.** Nothing about the tested site or the person leaves the computer, there is no API key to leak and no per-use cost.
- **Impact.** It needs Ollama installed, so it is an owner feature and is not available on the free hosted site. Model output varies, so the interface tells the person to read every step before running.

---

## Packaging and hosting

### Docker with two stages, on the Playwright image

- **Why.** Chromium needs dozens of system libraries. The official Playwright image has them. A two-stage build installs the interface's build tools in the first stage and copies only the finished `web-dist/` into the second, which has production dependencies only.
- **Details.**
  - `tini` is the container's first process. It forwards stop signals so shutdown is graceful, and it cleans up Chromium processes that would otherwise linger as zombies.
  - The server runs as the unprivileged `pwuser`.
  - `HEALTHCHECK` calls `/health`.
  - `npm ci` uses the lock file when it exists, so every build installs the same versions.
- **Impact.** The image is large (a browser is inside it) and the first build is slow. Updating Playwright means changing the version in `package.json` and the image tag together.

### Render (free plan)

- **Why.** Free, builds from the Dockerfile, checks `/health`, and gives an HTTPS address.
- **Impact.** The free instance sleeps after about 15 minutes without visits and takes around a minute to wake. Its disk is erased on restart. Memory is small, so heavy sites can crash Chromium. These limits are why the project documents "bring your own server" for real use and why guests are limited. `render.yaml` describes the service, and deploys are manual unless auto-deploy is switched on.

---

## Tooling

| Tool | Role |
|---|---|
| GitHub Actions (`.github/workflows/ci.yml`) | On every push and pull request, on Node 20 and 22: install, install Chromium, typecheck, build the interface, run all tests. Reports are kept if a run fails. |
| Dependabot | Opens pull requests for npm packages and for the Actions themselves. Each one runs through the same CI before it is merged. |
| `npm run typecheck` | Type-checks the server and, separately, the interface (`tsc -p web`). |
| JUnit output and `action.yml` | Let other projects use Verity-QA in their own CI and see results in their normal test reports. |
| `SECURITY.md` | How to report a vulnerability. |
