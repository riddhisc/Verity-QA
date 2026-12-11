# 08 Testing strategy

`npm test` runs every suite in order and stops at the first failure. CI runs the same on Node 20 and 22 after installing Chromium, typechecking and building the interface.

## The layers

```mermaid
flowchart TB
  U["Pure logic<br/>perf, report, safety, steps,<br/>GitHub analysis, rate limits, keys"]
  S["Server behaviour<br/>sign-in, sessions, limits, headers,<br/>health, refunds, scoping, storage"]
  B["Real browser against a demo site<br/>crawl, safe mode, expectations,<br/>focus pages, recording, scripts"]
  E["End to end<br/>start a test from the interface,<br/>watch it, read the report"]
  U --> S --> B --> E
```

| Layer | Examples (files in `test/`) | What it proves |
|---|---|---|
| Pure logic | `ignore`, `ratelimit`, `report`, `features`, `tokens`, `recordmask` | The rules are right for many inputs, with no browser and no network, so they run in milliseconds |
| Storage and accounts | `store`, `sessions`, `accounts`, `encrypt`, `history`, `scanlimit`, `guestrepos`, `refund` | Per-person isolation, atomic and encrypted writes, damaged files, limits and refunds |
| HTTP surface | `headers`, `health`, `deploy`, `email`, `signin`, `windows`, `ui` | Security headers, start-up refusals, the sign-in flows, window availability, the React interface |
| Browser | `browser`, `scripts`, `scriptrace`, `focus`, `cli` | Chromium really starts, safe mode really blocks, recorded scripts run, the command line exits correctly |
| End to end | `e2e`, `ui` | A test started from the page runs live and ends with a report |

## How the browser tests work without the internet

`test/demo.ts` starts a small demo website on a free port, with working and broken pages (a missing page, a server error, a page that crashes, a console error), buttons that work, throw an error or do nothing, a form, and several "delete"-style buttons hidden behind icons, test ids and titles to prove the risky-control rule. Browser tests point Verity-QA at that site, so they never depend on a real site staying the same. It also exports the port, so many suites can use it without clashing.

## Rules the suite follows

- **Every fix gets a test.** Each of the numbered review fixes added a test and put it in the chain in `package.json`.
- **Test the rule, not the example.** Safety rules are tested with the tricky inputs: look-alike words, wildcard patterns designed to be slow, IPv6 forms that hide an IPv4 address.
- **Assertions are in plain terms.** The tests read like the behaviour: "a guest cannot start full mode", "a refused start is refunded".
- **No test sleeps for a fixed time unless it must.** Where a result is awaited, the test waits for the condition (a report link, a status text) and has a timeout.
- **Sign-in tests use a local fake** for Supabase, Google and GitHub, so no real accounts are involved.

## What the React interface test covers

`test/ui.ts` loads the built interface in Chromium and checks:

1. Without a build, the server still serves the plain pages.
2. Home loads with no console errors, which includes content-policy violations.
3. A project can be saved, a test started, and the live results, health summary, report links and speed list appear.
4. Moving to Settings, GitHub and Scripts does not reload the page (a marker set on `window` survives), the History tab appears in the address, and Back works.
5. A saved project opens on Home from Settings.
6. Full mode asks for confirmation.
7. On a server with a password, the sign-in page shows an error for a wrong password, signs in with the right one, shows "Sign out", and the reset page shows the right message without a code.
8. Assets are served with a long cache time, and a path that tries to leave the assets folder gets 404.
9. Console problems: the Console filter count turns red, the page header shows a badge, the grouped view merges 60 identical errors into one, markup in a message is shown as text and never runs, the Ignored group is collapsed, and the plain interface does the same.

If the interface has not been built the test says so and skips, but fails when `CI` is set, so CI can never silently skip it.

## Not tested, on purpose

- Real hosted deployments (checked by hand with `curl -I` and `/health` after each deploy).
- Real OAuth and Supabase servers.
- Load and many concurrent users.
- Guest-account screens in a real browser (the limits are tested on the server, the screens only by hand).
- Visual appearance (checked by looking at screenshots when the design changes).

These are the first places to add checks as the project matures.
