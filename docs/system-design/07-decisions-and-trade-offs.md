# 07 Decisions and trade-offs

Each row is a decision that shaped the system, in the order a reader is likely to wonder about them. "Revisit when" says what would make the decision wrong.

## Decision log

| # | Decision | Why | Cost | Revisit when |
|---|---|---|---|---|
| 1 | One Node process, no queue, no worker fleet | Simple to run, host and understand. Two concurrent tests is all a small machine can do anyway. | Cannot scale out. A restart ends running tests. | More than one machine is needed |
| 2 | JSON files instead of a database | No install, easy to read and back up, small data | No queries, no cross-process safety, free hosting erases it | History or projects grow large, or a second process is needed |
| 3 | State and counters in memory | Only matters while a test runs. Resetting is harmless for fair use. | Daily limits reset on restart, so a restart is a (small) loophole | Limits turn into billing |
| 4 | Server-sent events, not WebSockets | One-way data, plain HTTP, reconnects by itself | Controls are separate requests. Six streams per browser per host. | The page needs two-way, low-latency messages |
| 5 | Plain Node `http`, no framework | Every security decision is visible in one file | Hand-written routing | The API passes about 50 routes, or needs middleware that is used widely |
| 6 | Playwright and a real browser | Only way to see what a visitor sees on a modern site | Memory per test, slow start, heavy image | Never for this purpose |
| 7 | Safe mode enforced in three layers | A single layer can be bypassed by an odd page | More code to maintain, some harmless controls skipped | A layer produces many false skips |
| 8 | Honest verdicts: "Not verified" and "No visible effect" instead of guessing | A tool that cries wolf or says "passed" wrongly is not trusted | More "to review" than a competitor that guesses | Users cannot act on them |
| 9 | Per-person folders via `AsyncLocalStorage` | Isolation without passing a path everywhere | The scope must be entered for every request, so it is done in one place | Multi-tenant storage moves to a database |
| 10 | Signed cookie sessions plus a revocation list | No session table, survives restarts | Cannot list or end other people's sessions from an admin page | A sign-in audit or forced sign-out is needed |
| 11 | Owner status recomputed on every request | Removing an owner takes effect at once | A small lookup on each request | Never noticeable at this size |
| 12 | Guests: public addresses only, pinned DNS, in-page request blocking | The host's network is the most valuable thing to protect | Guests cannot test local or staging sites | A private network option for trusted teams |
| 13 | Local AI (Ollama) for describing scripts | No data leaves the computer, no API key or bill | Needs installation. Quality varies. Not on the free host. | A hosted model with proper consent and cost control |
| 14 | React + Vite for the interface, no router or state library | Real state, typed components, familiar stack, small bundle | A build step and more files than plain pages | A feature needs routes with loaders, caching or large shared state |
| 15 | Keep the plain interface as a fallback | A broken build cannot take the site down. The rewrite could be tested beside the old one. | Two interfaces exist until the old one is deleted | After a few trouble-free releases, delete `public/*.html` and `public/*.js` |
| 16 | Strict content policy, no inline scripts or styles | Limits what an injected script could do | Cannot use CSS-in-JS or inline handlers | Never relax it. Change the design instead. |
| 17 | `@rollup/wasm-node` instead of native rollup | The native file is blocked on some Windows machines | Slightly slower builds | Vite moves off rollup, or the block no longer matters |
| 18 | Docker on the Playwright image, two stages | Chromium's system libraries are the hard part | Large image | A slimmer base with a pinned browser install |
| 19 | Free-tier hosting, documented limits | The project must be demonstrable at no cost | Sleeps, forgets data, small memory | A real user base |
| 20 | Everything configured by environment variables, with start-up checks | No secrets in the repository. Mistakes are caught at boot, not at 2 a.m. | Many variables to document | A configuration file with a schema |

## Trade-offs that deserve a longer note

### Why not one "smart" crawler that finds everything?

A crawler that follows every link and clicks every button will eventually press "Delete account". Verity-QA instead chooses to miss things safely. Risky wording is skipped, forms are held in safe mode, and the report says what was skipped or not verified. The cost is that coverage is incomplete by design, and the report is honest about it.

### Why verdicts are based on observation, not on selectors

Hand-written tests say "after clicking #add, the count should be 1". Verity-QA does not know the intended behaviour, so it only knows what changed: the address, the visible content, network requests, errors, dialogs. That makes it useful with no setup and weak at business rules. For rules, the "expected results" option lets the owner state them (click X, expect Y), and any rule for a page that was never reached is reported as not verified rather than silently dropped.

### Why stable control keys matter

Comparing runs is only useful if the same control is recognised next time. Keys come from id, test id, name or label, not position, so reordering a page does not make every control "new". When no stable name exists the control has no key and is compared by its selector, which is less reliable. That is a known limit.

### Why the interface is not trusted

The interface can disable "Full mode" or cap the page limit for guests, but the server clamps again. A guest who edits the page or calls the API directly gets the same limits. The same rule applies to origin, host and ownership.

## Known limits

Collected from the code and from `docs/DOCUMENTATION.md`:

- Free hosting: sleeps after about 15 minutes, erases data on restart, small memory.
- Counters and live state are in memory and reset on restart.
- Not load-tested. Two concurrent tests is a cautious guess.
- Risky-word detection is wording-based. It can miss a control with no words, or skip a harmless one.
- Single-page apps: route changes are shown but not timed.
- Does not audit accessibility or compare screenshots between runs, and does not test controls that appear only after another click.
- Address pinning for guests covers the start site. Other addresses are checked per request.
- Owner lists by GitHub user name can be taken over if a name is released. List GitHub ids instead.
- Describing scripts depends on a local model whose quality varies.

## What to change first, in order

If the project grows, this is the sequence that costs least and helps most:

1. **Persist data properly.** Move `data/` to a persistent disk, or to SQLite. The store has one small interface (`store.ts`), so this is a contained change.
2. **Write counters to disk or a small store.** Make daily limits survive restarts.
3. **Add an interface test per page** in the existing browser test, and delete the plain fallback pages.
4. **Add accessibility checks.** Playwright can run axe in the same page visit. It fits the existing "page result" shape.
5. **Add screenshot comparison between runs.** Screenshots are already taken. Store one per page and compare.
6. **Introduce a job queue** so tests wait their turn, with the position shown in the interface. This is the step before more than one machine.
7. **Only then** consider several machines, which needs shared state (database, queue, event fan-out) and is a different design.
