# 02 Architecture

## System context

Who and what Verity-QA talks to.

```mermaid
flowchart LR
  P["Person<br/>(browser)"] -- "HTTPS, JSON, event stream" --> V["Verity-QA<br/>one Node.js process"]
  CI["CI job<br/>(command line / GitHub Action)"] -- "runs the same engine in-process" --> V
  V -- "drives (Playwright)" --> B["Chromium<br/>headless or windowed"]
  B -- "loads pages, clicks, fills" --> T["Website under test"]
  V -- "read-only REST" --> GH["GitHub API"]
  V -- "sign in" --> OA["Google / GitHub OAuth"]
  V -- "email sign-in" --> SB["Supabase Auth"]
  V -- "local only" --> OL["Ollama (local AI model)"]
  V -- "reads and writes" --> D[("data/ JSON files")]
```

Everything on the left of the process is a client. Everything on the right is a dependency. Only Chromium, the tested site and `data/` are always involved. OAuth, Supabase, GitHub and Ollama are optional and switch on by configuration.

## The parts inside the process

```mermaid
flowchart TB
  subgraph Browser["Person's browser"]
    UI["React interface (web/)<br/>Home, Settings, Scripts, GitHub, Sign in, Reset"]
  end

  subgraph Node["Node.js process (src/)"]
    SRV["server.ts<br/>routing, sessions, sign-in, headers,<br/>per-person live state, event streams"]
    LIM["limits.ts + ratelimit.ts<br/>guest quotas, concurrency, attempt counters"]
    RUN["runner.ts<br/>one job = one site at one screen size"]
    CRW["crawler.ts<br/>browser control, crawl queue, request rules"]
    INT["interact.ts<br/>find controls, try them, judge outcomes"]
    PRF["perf.ts<br/>load timing and advice"]
    REP["report.ts<br/>summary, comparison, HTML report"]
    STO["store.ts + fsafe.ts + secure.ts<br/>files, atomic writes, locks, encryption"]
    SCR["scripts-api.ts, recorder.ts, steps.ts,<br/>script-runner.ts, ai.ts"]
    GHM["github.ts, github-api.ts"]
    NET["netguard.ts + safety.ts<br/>public-address rule, risky-word rule"]
  end

  CHR["Chromium (Playwright)"]
  FS[("data/")]

  UI -->|"POST /api/start, /api/control …"| SRV
  SRV -->|"SSE: page, element, frame, log, state, report"| UI
  SRV --> LIM
  SRV --> RUN --> CRW --> CHR
  CRW --> INT
  CRW --> PRF
  CRW --> NET
  INT --> NET
  RUN --> REP --> STO --> FS
  SRV --> SCR --> CHR
  SRV --> GHM
  SRV --> STO
```

### Responsibilities, one line each

| Module | Responsibility | Depends on |
|---|---|---|
| `server.ts` | The only network entry point. Decides who the person is, what they may do, and routes the request. Holds live state per person. | everything else |
| `limits.ts` | Guest quotas, global concurrent-test cap, daily counters. In memory. | none |
| `ratelimit.ts` | Counts attempts per address with bounded memory, and works out the real client address behind proxies. | none |
| `runner.ts` | Turns "test this site on these screens" into jobs, runs each, builds the comparison and saves it. | crawler, report, store |
| `crawler.ts` | Starts the browser, applies the request rules (safe mode, public-only), loads pages breadth-first, collects errors and timings, streams screenshots. | interact, perf, netguard |
| `console.ts`, `redact.ts`, `issues.ts` | Console messages: merging repeats, the 100-entry limit, ignore patterns, what each policy does to a page, and totals and groups for reports. `redact.ts` hides secrets before anything is stored. `issues.ts` words the browser's own issues in plain text. The crawler also opens a second DevTools connection for crash stacks, browser warnings and issues (Chromium only; if it fails the run continues). | safety |
| `interact.ts` | Lists controls on a page, tries each, and returns a verdict by watching what changed. | safety |
| `perf.ts` | Rates load time and writes advice. Pure functions. | none |
| `report.ts` | Pure functions: summary, comparison with the previous run (including new and fixed console problems), HTML with a console section. | console |
| `store.ts` | Per-person folders, projects, runs, saved sign-ins. | fsafe, secure |
| `fsafe.ts` | Atomic write, per-key lock, damaged-file quarantine. | none |
| `secure.ts` | Optional AES-256-GCM for saved sign-ins. | none |
| `netguard.ts` | "Is this address on the public internet?" with DNS resolution and pinning. | none |
| `safety.ts` | Risky-word detection and path-pattern matching. | none |
| `recorder.ts`, `steps.ts`, `script-runner.ts`, `scripts-api.ts`, `ai.ts` | The automation script feature. One shared step format links recording, AI writing, running and export. | crawler rules, netguard |
| `github.ts`, `github-api.ts` | Parse a pasted link, call the GitHub API, turn workflow runs into verdicts. Analysis is pure and tested without a network. | none |
| `cli.ts`, `junit.ts` | The same engine from a terminal, with JUnit XML. | runner |
| `ui.ts` | Serves the built React interface, and falls back to the plain pages in `public/` when there is no build. | none |
| `browser.ts`, `display.ts` | The one place Chromium is launched, and whether windows can open at all. | none |

The pure modules (`perf`, `report`, `safety`, `steps`, `github` analysis, `ratelimit`) have no I/O. That is deliberate: they are the rules of the system and they are the easiest things to test exhaustively.

## Process model

```mermaid
flowchart LR
  subgraph Process["one Node.js process"]
    EL["event loop<br/>HTTP, SSE, timers"]
    A["Playwright connection<br/>to browser A"]
    B2["Playwright connection<br/>to browser B"]
  end
  A --> CA["Chromium process<br/>(person 1's test)"]
  B2 --> CB["Chromium process<br/>(person 2's test)"]
```

- The server is single-threaded JavaScript. It does almost no CPU work itself. The heavy work happens in Chromium, which is a separate operating-system process.
- Each running test owns one Chromium instance. By default at most **two** tests run at once for everyone together (`SITETESTER_MAX_CONCURRENT`). A person can only run one test at a time.
- Browsers are separate processes, so a page that crashes or hangs cannot take the server down. The server sees an error and reports it.

## Where state lives

| State | Lives in | Survives a restart? | Why there |
|---|---|---|---|
| Projects, runs, history, saved site sign-ins | `data/` JSON files | Yes (if the disk persists) | The only data worth keeping. Simple, inspectable, backed up by copying a folder. |
| Revoked session ids | `data/revoked-sessions.json` | Yes | So "Sign out" really ends a session even after a restart. |
| Who is signed in | Signed cookie `vqa_session` | Yes | No server-side session table to maintain. |
| Live state of a test (pages so far, log, screenshot, paused flag) | `Live` object per person, in memory | No | It is only interesting while the test runs. A new tab replays it from memory. |
| Daily test counts, guest GitHub scan counts | memory (`limits.ts`) | No | Fair-use fence, not billing. Resetting on restart is acceptable. |
| Sign-in attempt counters | memory (`Limiter`) | No | Short-lived by nature. Bounded in size so they cannot be used to fill memory. |

Live state for a person is deleted after an hour of nothing happening (`server.ts`, the sweep near `lives.delete`).

## Per-person isolation

Every account gets its own data folder: the owner uses `data/`, everyone else uses `data/users/<account>/`. The server enters that folder using Node's `AsyncLocalStorage` (`scope.run(folder, …)` in `store.ts`), so any code that runs inside a request reads and writes only there, without passing a folder argument everywhere. Live state, script state and GitHub scan state are also keyed per person.

This means one person cannot see another's projects, history, saved sign-ins or running test, and a bug that forgets to pass a path cannot leak data across accounts, because there is no global path to fall back to.

## The interface

```mermaid
flowchart TB
  M["main.tsx<br/>picks the page from the address"] --> R["router.tsx<br/>tiny history-API router"]
  M --> S["session.tsx<br/>loads /api/session once"]
  S --> L["components/Layout.tsx<br/>top bar, guest notice, footer"]
  L --> H["Home"]
  L --> ST["Settings"]
  L --> G["GitHub"]
  L --> SC["Scripts"]
  M --> LG["Login"]
  M --> RS["Reset"]
  H & G & SC --> E["useEvents(url, handlers)<br/>EventSource with cleanup"]
  H & ST & G & SC & LG & RS --> A["lib.ts: getJson, post"]
```

- One HTML page, six views. Moving between them does not reload the page, so a running test keeps its event stream.
- `useEvents` opens a server-sent event stream when a page appears and closes it when the page goes away. Handlers are read from the latest render, so they never see stale state.
- Results are kept as plain state built from events (`reset`, `page`, `element`, `report`, `log`, `state`). The interface never asks the server "what is the result now?". It is told.
- The design system is a single stylesheet (`public/style.css`) with colours as CSS variables. `docs/design-tokens.json` mirrors them and `test/tokens.ts` fails the build if they drift.
- Sign-in and password-reset pages need no session, so they render without asking who is signed in.

## Live updates

```mermaid
sequenceDiagram
  participant UI as React page
  participant S as server.ts
  participant C as crawler / interact
  UI->>S: GET /api/events (stays open)
  S-->>UI: replay: reset, pages and controls so far, state
  C->>S: emit("page", {...})
  S-->>UI: event: page
  C->>S: emit("frame", jpeg)
  S-->>UI: event: frame (dropped if the viewer is slow)
```

Server-sent events were chosen over WebSockets (see [03](03-technology-choices.md)). The server keeps what has happened so far, so opening a second tab or reloading mid-test shows the full picture at once. Screenshot frames are the only large messages. If a viewer's connection has more than 1 MB waiting to be sent, frames are skipped for that viewer, so a slow connection cannot make the server's memory grow.

## How a request is checked

Every request passes the same gate in `server.ts` before any route runs:

1. Security headers are set (strict content policy, no framing, no sniffing).
2. `GET /health` is answered first, for any host name and without sign-in, because hosting checks cannot sign in. It shows no data and is limited to 60 questions a minute per address.
3. The `Host` header must be this computer (`localhost` or `127.0.0.1` with the port) or the configured public host. Anything else gets 403.
4. Requests that change state (sign-in, sign-out, the API routes) that carry an `Origin` header must carry the server's own origin, which blocks cross-site form posts.
5. Open routes (sign-in, reset, static assets) are answered here.
6. Everyone else needs a valid, unexpired, unrevoked signed cookie. Owner or guest status is rechecked against the current admin lists on every request.
7. The request then runs inside that person's data scope.

Details and the reasons are in [05](05-security-and-safety.md).
