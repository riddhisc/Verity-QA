# 04 Data flow

These are the journeys that matter. Each one names the files involved, so you can follow along in the code.

## 1. One site test, end to end

```mermaid
sequenceDiagram
  autonumber
  participant UI as Page (Home)
  participant S as server.ts
  participant L as limits.ts
  participant R as runner.ts
  participant C as crawler.ts
  participant I as interact.ts
  participant B as Chromium
  participant ST as store.ts

  UI->>S: POST /api/start {settings, mode, screens…}
  S->>S: who is this? owner or guest? (cookie)
  S->>S: guests: clamp pages, depth, controls, screens, force safe mode
  S->>S: guests: check the address is public (DNS)
  S->>L: acquire(person): daily quota + free slot?
  L-->>S: release handle (or refusal, which is refunded)
  S->>R: prepare one job per screen size
  loop for each screen size
    R->>C: run(job)
    C->>B: launch, add init scripts and request rules
    C->>B: open start page, then important pages
    loop breadth-first queue (page limit, depth limit)
      C->>B: load page, record status, timing, errors
      C-->>UI: page, frame, log (via SSE)
      C->>I: test controls on this page
      I->>B: click / fill / submit (safe mode holds submissions)
      I-->>C: verdict per control
      C-->>UI: element (via SSE)
      C->>C: add same-site links to the queue
    end
    R->>R: summarise, compare with previous run
    R->>ST: save run and small summary
    R-->>UI: report (via SSE)
  end
  S->>L: release()
```

### What each step guards against

| Step | Guard |
|---|---|
| 2 to 4 | Guests cannot ask for more than their limits, cannot use full mode, cannot target private addresses. The client may disable controls, but the server clamps again, because the interface is not a security boundary. |
| 5 | A person can run one test at a time. Everyone together can run at most two. A refused start does not use up a daily test. |
| 8 | Each job has its own browser, so one screen size cannot influence another. |
| 9 | The page limit counts queued pages, but "important pages" are always tested, even past the limit. |
| 13 | A control that sounds risky ("delete", "pay", "log out", and so on, in several languages) is skipped in every mode, and is shown as skipped, not hidden. |
| 14 | For guests, a timer (`maxMinutes`, default 5) stops the test. |

### How a control gets a verdict

`interact.ts` runs the action and watches what the page did.

```mermaid
flowchart TD
  A["Run the action<br/>(click, or fill and submit)"] --> H{"Safe mode held a<br/>form submission or blocked a request?"}
  H -- yes --> NV["Not verified<br/>'Dry run stopped a form submission'"]
  H -- no --> E{"Script error or<br/>failed request during the action?"}
  E -- yes --> BR["Broken<br/>(with a screenshot)"]
  E -- no --> CH{"Address changed, or content changed,<br/>or network request, or a dialog?"}
  CH -- yes --> OK["Works<br/>(lists what changed)"]
  CH -- no --> NE["No visible effect<br/>(says whether the page changes by itself)"]
```

- "Content changed" is a fingerprint of everything a user could see, taken inside the page (so large pages are not copied out). It is taken twice before the action. If those two differ, the page changes on its own, so a later change proves nothing, and the verdict says so instead of claiming success.
- Forms are tried with an empty case, an invalid case and a valid case. When a server answers an invalid case with a 4xx error, that counts as working: rejecting bad input is correct behaviour.
- "No visible effect" and "Not verified" are warnings, not failures, because the tool is honest about what it cannot tell.

### Page speed

The browser's own timings (time to first byte, first content, main content, and the full load) become one rating by the load time:

| Load | Rating | Result |
|---|---|---|
| under 1 s | Fast | passed |
| 1 to 3 s | Acceptable | passed |
| 3 to 10 s | Slow | warning |
| 10 to 60 s | Very slow | warning, strongly worded |
| over 60 s | Unusable | failed |

`perf.ts` turns the slowest requests and sizes into plain-language suggestions. They are labelled likely causes, not proof. Caching is turned off during a test so later pages do not look fast only because files were already downloaded. Route changes inside a single-page app are not timed, because they are not page loads.

### Comparing with the last run

Each control has a stable key built from its id, test id, name or label (not its position on the page). The new run is compared with the previous run of the same project, or of the same address if there is no project. The result has three counts: new problems, still broken, fixed. The first comparison with a run saved by an older version may mislabel some items, which is documented.

## 2. Live updates and reconnects

Covered in [02](02-architecture.md). In short: the page opens `/api/events` once, the server replays everything so far, then pushes each new event. State in the page is built only from events.

## 3. Sign-in

```mermaid
flowchart TD
  V["Visit any page"] --> C{"valid, unexpired,<br/>unrevoked cookie?"}
  C -- yes --> ROLE["role = owner or guest<br/>(rechecked against admin lists)"]
  C -- no --> LG["/login"]
  LG --> M{"method"}
  M -- "owner password" --> PW["compare in constant time<br/>(rate limited per address)"]
  M -- "Google / GitHub" --> OA["OAuth with a state cookie<br/>(blocks forged callbacks)"]
  M -- "email" --> SB["Supabase checks the password<br/>(rate limited per address)"]
  PW & OA & SB --> OK{"allowed?<br/>(owner lists, OPEN_SIGNUP)"}
  OK -- yes --> CK["set signed cookie<br/>HttpOnly, SameSite=Lax, Secure on the public host"]
  OK -- no --> DENY["refused with a plain message"]
```

- A password reset link comes by email from Supabase and lands on `/reset` with a code in the address fragment. The page reads the code once and removes it from the address bar. The code goes to the server only in the body of a POST.
- Attempts are counted per client address. "Client address" is read from the `X-Forwarded-For` header only as many hops from the right as `TRUST_PROXY_HOPS` says there are real proxies (default 1 on Render), so a visitor cannot invent an address.

## 4. GitHub workflow scan

```mermaid
sequenceDiagram
  participant UI as GitHub page
  participant S as server.ts
  participant G as github.ts
  participant API as GitHub API
  UI->>S: POST /api/github/start {link, max repos, forks?}
  S->>G: parse link (profile, org, repo, "owner/repo", SSH URL)
  G->>API: list repositories (public only for guests)
  loop each repository
    G->>API: list workflows and their recent runs
    G->>G: analyse (pure function): state and verdict
    G-->>UI: event "repo" (throttled redraw in the page)
  end
  G-->>UI: event "run" (finished, requests left this hour)
```

- The analysis is a pure function of the run list: the newest finished run decides the state, the current streak of failures decides how urgent it is, and cancelled or skipped runs do not break a streak. Verdicts: Fix first, Look into it, Re-run it, Healthy, Running now, No runs.
- It only reads. It never re-runs or changes anything on GitHub.
- Without `GITHUB_TOKEN` GitHub allows 60 requests an hour for everyone sharing the server, and the page shows the remaining count. Guests are also limited to a few scans a day.

## 5. Recording and running an automation script

```mermaid
flowchart LR
  REC["Record my actions<br/>(visible browser window)"] --> STEPS["Steps<br/>(one shared format)"]
  DESC["Describe the task<br/>(local AI model)"] --> STEPS
  EDIT["Edit by hand"] --> STEPS
  STEPS --> VAL["validate()<br/>unknown actions rejected,<br/>addresses must match the site"]
  VAL --> RUN["Run in the live browser<br/>same safety rules as a test"]
  VAL --> EXP["Export a standalone<br/>Playwright script"]
```

- One step format (`steps.ts`) is the only thing recording, AI writing, editing, running and exporting have in common. Anything that does not validate is rejected, never guessed at.
- Passwords typed during a recording are replaced by a `{{PASSWORD}}` placeholder and asked for again at run time, and they are removed from error text.
- In the exported script every value is quoted with `JSON.stringify`, so recorded text stays data and can never become code.
- A saved site sign-in is only used for the website it was saved for.

## 6. Reports

The report is built from the saved run by pure functions in `report.ts`: failures first (each with the steps to reproduce and a screenshot), then warnings and a full list of pages, in collapsed sections with counts so long lists do not bury the problems. It downloads as one self-contained HTML file or as JSON. It is served with its own content policy that allows no scripts and no network, and all text from the tested site is escaped.

## 7. What is stored, and where

```mermaid
flowchart TB
  D["data/"] --> P["projects.json<br/>saved settings (owner)"]
  D --> SE["sessions/&lt;project&gt;.json<br/>saved site sign-ins, optionally encrypted"]
  D --> RV["revoked-sessions.json"]
  D --> RU["runs/&lt;project or site&gt;/&lt;id&gt;.json<br/>full results, newest 50 kept"]
  D --> ME["meta/&lt;project or site&gt;/&lt;id&gt;.json<br/>small summary for History"]
  D --> US["users/&lt;account&gt;/…<br/>the same layout for each guest"]
```

Why runs and `meta` are separate: History lists many runs at once. Reading a small summary for each is much cheaper than loading every large report with its screenshots.

Writes to any of these go through `fsafe.ts`: temporary file, rename, per-folder lock. Reads of a damaged file move it aside and continue with an empty value.
