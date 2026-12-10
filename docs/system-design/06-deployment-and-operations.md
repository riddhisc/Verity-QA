# 06 Deployment and operations

## The ways to run it

| Way | Command | Use |
|---|---|---|
| On your computer | `npm run setup` then `npm run build:ui` then `npm start` | Everyday use. Only reachable from this computer, no sign-in, every feature. |
| Interface development | `npm start` in one window, `npm run dev:ui` in another | Hot reload on port 5173, API requests forwarded to port 3000. |
| Command line | `npm run cli -- --url https://example.com` | Scripts and CI. Exits non-zero on failures and can write JUnit XML. |
| GitHub Action | `action.yml` | Test a deployed preview from another repository's workflow. |
| Container | `docker compose up` or the `Dockerfile` | Any host that runs Docker. |
| Render | `render.yaml` | Free public instance. |

## Build and image

```mermaid
flowchart LR
  subgraph Stage1["Stage 1: build the interface"]
    I1["Playwright image"] --> I2["npm ci (all dependencies)"] --> I3["npm run build:ui<br/>(Vite)"] --> I4["web-dist/"]
  end
  subgraph Stage2["Stage 2: the running image"]
    J1["Playwright image"] --> J2["tini"] --> J3["npm ci --omit=dev"] --> J4["copy source"] --> J5["copy web-dist/ from stage 1"] --> J6["run as pwuser<br/>HEALTHCHECK /health<br/>CMD npm start"]
  end
  I4 --> J5
```

Why this shape:

- Build tools (Vite, React types, TypeScript) never reach the running image, which keeps it smaller and reduces what a vulnerability scanner can report.
- The browser version in the image must equal the Playwright version in `package.json`. The Dockerfile says so next to the tag.
- `package-lock.json` is used when present so two builds of the same commit install the same versions. Without it the build says so and installs anyway.
- If `web-dist/` is missing the server still works and serves the plain pages from `public/`, so a failed interface build never leaves the site down.

## Configuration

All configuration is environment variables. Nothing is read from files you might commit by mistake. The ones that matter most when hosting:

| Variable | Purpose | If you get it wrong |
|---|---|---|
| `APP_PASSWORD` | Owner password, 12+ characters | The server refuses to start if it is shorter |
| `SESSION_SECRET` | Key for signing cookies | Left unset, sessions end on every restart. Changed, everyone is signed out. |
| `PUBLIC_HOST` (or Render's own host variables) | The public address | Requests to other host names get 403 |
| `TRUST_PROXY_HOPS` | Number of proxies in front of the server (1 on Render) | Too low: everyone shares the proxy's address and one person's wrong passwords block all. Too high: a visitor could fake their address. |
| `SITETESTER_DATA` | Where `data/` lives | Point at a persistent disk to keep results |
| `SITETESTER_DATA_KEY` | Encrypt saved site sign-ins | Lose it and those sign-ins cannot be read |
| `OWNER_EMAILS`, `ALLOWED_GITHUB_USERS`, `OPEN_SIGNUP` | Who is an owner and who may sign up | Wrong lists make someone a guest or let nobody in |
| `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`, `SUPABASE_URL/KEY` | Sign-in providers | Start-up refuses mismatched pairs |
| `SITETESTER_MAX_CONCURRENT` | Tests at the same time | Higher uses more memory |
| `SITETESTER_GUEST_*` | Guest limits | See [05](05-security-and-safety.md) |
| `SITETESTER_NO_SANDBOX` | Chromium without its own sandbox | Needed in some containers. The container is then the boundary. |
| `GITHUB_TOKEN` | More GitHub API requests (5,000 an hour instead of 60) | Read-only access is enough |

The full list, with defaults, is in `docs/DOCUMENTATION.md` section 10.

## Running and watching it

| Need | How |
|---|---|
| Is it up? | `GET /health` returns `{"ok":true}`, shows no data, works for any host name, and needs no sign-in. Docker and Render both call it. |
| What is it doing? | Standard output and Render's log view. Each test writes an activity log that is also streamed to the interface. |
| Is a test stuck? | The person can stop it from the interface. A guest test is ended by a timer after five minutes. A very slow page is measured and reported rather than cut off, up to the navigation timeout (`SITETESTER_NAV_TIMEOUT_MS`). |
| Backups | Copy `data/` while the server is idle. It is plain files. |
| Upgrading | Merge, build, deploy. Data files are plain JSON, and a damaged file is set aside, never overwritten. |

### Graceful shutdown

On `SIGTERM` or `SIGINT` (what Docker, Render and Ctrl+C send), the server stops listening, closes every live connection, cancels running tests, closes every recording or script browser, and exits. If that takes more than ten seconds it exits anyway. `tini` forwards the signal and removes leftover browser processes.

### Memory and cleanup

- Per-person live state is deleted after an hour without a running test, a sign-in window or an open page.
- Rate-limit tables and revocation lists have size or time bounds.
- Saved runs are trimmed to the newest 50 per site.
- A viewer whose connection falls behind has screenshots skipped so its backlog cannot grow.

## How far does it scale?

```mermaid
flowchart LR
  A["One free instance<br/>1 to 2 tests at a time"] --> B["One bigger server<br/>raise SITETESTER_MAX_CONCURRENT"] --> C["Several servers<br/>needs shared state and a queue (not built)"]
```

| Limit | Reason | What to do |
|---|---|---|
| Memory | A Chromium instance per test | Bigger machine, then raise the concurrency cap |
| One process | Live state and counters are in memory | Do not run two processes against one data folder |
| Disk on free hosting | Erased on restart | Use a persistent disk or your own server |
| GitHub API | 60 requests an hour without a token | Set `GITHUB_TOKEN` |

Going beyond one server is deliberately outside this design. [07](07-decisions-and-trade-offs.md) lists what would have to change.

## Release checklist

1. `npm run typecheck`, `npm run build:ui`, `npm test` all pass.
2. The Docker image builds and `/health` answers.
3. `docs/DOCUMENTATION.md` and this folder match the change.
4. Merge to `main`, deploy (manually or automatic), then check the live address: `curl -I` shows the security headers, `/health` shows `{"ok":true}`, and a short test runs.
