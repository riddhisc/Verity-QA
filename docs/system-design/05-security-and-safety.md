# 05 Security and safety

Verity-QA is unusual: it is a web application whose purpose is to make a server open *other people's* websites in a real browser, and it can be hosted for strangers. That creates two separate kinds of risk, so this chapter keeps them apart.

1. **Safety of the tested site.** Could a test hurt the site it is testing?
2. **Security of Verity-QA and its host.** Could a visitor abuse Verity-QA to attack the host, its network, or other users?

## Threat model

| Who or what | What they might try | Where it is handled |
|---|---|---|
| A careless owner | Run a test against a live shop and place real orders | Safe mode by default, risky-word skipping, confirmation before full mode |
| A guest | Point the tool at `localhost`, the host's private network or a cloud metadata address (server-side request forgery) | Public-address rule with DNS pinning, in-page request blocking |
| A guest | Use more than their share and slow everyone down | Quotas, page and time limits, concurrency cap, one test per person |
| An anonymous visitor | Guess the owner password | Rate limit per address, 12-character minimum, constant-time comparison |
| An anonymous visitor | Fake the `X-Forwarded-For` header to get unlimited guesses | The address is taken from a fixed position from the right |
| A malicious tested site | Run script in the Verity-QA page through crafted titles or messages | All such text is shown as text, strict content policy, report is sandboxed |
| A malicious tested site | Read the host's files or secrets | Chromium runs as a separate unprivileged process, in a container, with no secrets passed to it |
| Another signed-in guest | Read someone else's projects, history or saved sign-ins | Per-person data folder, enforced with `AsyncLocalStorage` |
| A website on the internet | Make a signed-in person's browser call the API (cross-site request) | `SameSite=Lax` cookie, `Origin` check on state-changing requests |
| Someone with a copy of the repository | Find secrets | None are committed. Configuration is by environment variables. |

## Safety of the tested site

### Safe mode: three layers

```mermaid
flowchart TB
  A["A page tries to send data"] --> L1["Layer 1: injected script<br/>fetch, XHR, sendBeacon, fetchLater,<br/>form.submit and submit events are held"]
  L1 --> L2["Layer 2: network rule<br/>any request that is not a read<br/>is aborted before it leaves the browser"]
  L2 --> L3["Layer 3: wording<br/>controls named delete, pay, order, log out…<br/>are not clicked at all"]
```

- **Layer 1** is installed with `addInitScript`, so it runs before any script of the tested page. It also removes `ping` attributes from links.
- **Layer 2** is a `context.route` rule in the browser context. Only `GET`, `HEAD` and `OPTIONS` pass. It catches what Layer 1 cannot, such as requests made by a worker or a navigation. WebSocket connections may open so pages keep working, but messages sent from the page are not delivered.
- **Layer 3** applies in every mode, including full. It is a word list (several languages) matched against labels, ids, class names, test ids, titles and icon names, with whole-word matching so "order-2" is not "order".
- A held or blocked action is reported as **Not verified**, with what was stopped. It is never reported as passed.
- **Full mode** asks for confirmation in the interface, and the server requires the confirmation flag again, so a script cannot skip it. Guests cannot use it at all.

Residual risk: Layer 3 is wording, so a control with no words at all can be missed, and harmless controls that use common words may be skipped. This is documented under "Known limits".

### Automation scripts

Scripts use the same rules. A risky step is skipped unless the person chooses full mode and confirms. Scripts are owner-only because they run arbitrary clicks in a visible browser on the server's machine.

## Security of Verity-QA and its host

### Who can reach the server

| Situation | Rule |
|---|---|
| Local (the default) | Listens on `127.0.0.1` only. The `Host` header must be `localhost` or `127.0.0.1` with the port, which also defeats DNS-rebinding attacks from other websites. |
| Hosted | The configured public host is allowed in addition. The server **refuses to start** if it is reachable from other computers and no sign-in is configured. |

Weak setups are rejected at start-up with a plain message: a password under 12 characters, email sign-in without any way to decide who is an owner, open sign-up with no sign-in method, a malformed Supabase address.

### Sessions

- A signed cookie (`vqa_session`): HMAC-SHA256 over the payload, compared in constant time.
- `HttpOnly` (scripts cannot read it), `SameSite=Lax` (not sent on cross-site posts), `Secure` on the public host, strict-transport-security on the public host.
- The payload has an expiry (seven days by default). A random id lets the server revoke it. Sign-out writes that id to a revocation list on disk and the entry is deleted once the cookie would have expired anyway.
- Owner status is not stored in the cookie as a fact. It is recomputed on every request from the current owner lists.
- OAuth uses a short-lived `vqa_state` cookie that is compared on return, which prevents forged callbacks.

### Guests and the network

The most serious risk of a public testing tool is being used as a proxy into the host's own network. The defence has four parts:

1. `isPublicHost` resolves the name and refuses private, loopback, link-local, multicast, carrier-grade NAT, documentation and special ranges, including IPv6 forms such as unique-local, 6to4 and Teredo, and IPv4 addresses hidden inside IPv6.
2. For the start address, the checked IP address is **pinned**, so the name cannot resolve differently a moment later (DNS rebinding).
3. Every request the tested page makes is checked again in the browser (`context.route`), so a public page cannot pull in `http://169.254.169.254/` or `http://localhost:…`.
4. Guest browsers refuse WebRTC, which could otherwise reveal or reach internal addresses.

This is a safeguard, not a guarantee. Other sites that a page loads are checked per request rather than pinned. It is the reason a public instance should also run in a container with no secrets and no access to internal services.

### Abuse control

| Control | Default | File |
|---|---|---|
| Tests at the same time, everyone | 2 | `limits.ts` |
| Tests a day, per guest | 10 | `limits.ts` |
| Pages, depth, controls per page, screens, per guest | 15, 2, 15, 2 | `limits.ts` |
| Minutes per test, per guest | 5 | `limits.ts`, a timer in `server.ts` |
| Saved projects, per guest | 10 | `limits.ts` |
| GitHub repositories and scans, per guest | 10 and 5 a day | `limits.ts` |
| Sign-in attempts | counted per address, bounded memory | `ratelimit.ts` |
| Health checks | 60 a minute per address | `server.ts` |
| Event-stream backlog | frames dropped above 1 MB waiting | `server.ts` |

The counters are in memory. They reset on restart. That is acceptable for fair use and is not meant as billing.

### Everything the browser receives

| Header | Value (summary) | Purpose |
|---|---|---|
| `Content-Security-Policy` | scripts and styles only from this site, no inline scripts, no framing, forms only to this site, connections only to this site | Limits the damage of any script injection |
| Report policy | no scripts, no network, sandboxed | A downloaded report can show screenshots and its own style block and nothing else |
| `X-Content-Type-Options` | `nosniff` | Files are never reinterpreted as a different type |
| `X-Frame-Options`, `frame-ancestors` | deny | Blocks click-jacking |
| `Referrer-Policy` | `no-referrer` | Addresses are not leaked |
| `Permissions-Policy` | camera, microphone, geolocation, payment off | No powerful features requested |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates the window |

A deliberate side effect: because scripts must come from this site, the React build must not contain inline scripts. Vite's output satisfies that, and a test checks the browser console for policy violations.

### Data protection

- Saved site sign-ins are treated as passwords: owner only, optional AES-256-GCM at rest, never committed (`data/` is in `.gitignore`), never logged.
- Passwords typed while recording become a placeholder and never appear in steps, exported scripts or error text.
- Text from tested sites is escaped everywhere. The interface uses React's text rendering, never raw HTML insertion. Links to external pages are only given a real address when they begin with `https://github.com`.
- File writes are atomic and per-folder locked, so a crash or two quick saves cannot corrupt data, and damaged files are kept rather than destroyed.
- Secrets are environment variables only. `SECURITY.md` says how to report a problem.

## What is not defended

Being honest about this is part of the design:

- A guest can still make the server fetch any public address, which is the purpose of the tool, so it can be used as a (rate-limited) way to request public pages from the server's IP address.
- Chromium vulnerabilities are outside this project. Keep Playwright updated (Dependabot helps) and keep the container unprivileged.
- There is no per-account audit log.
- There is no two-factor authentication of its own. Google, GitHub and Supabase provide theirs.
- Free hosting is a shared, ephemeral machine. Do not run the owner account with sensitive saved sign-ins there.

## Reviewing a change for security

A short checklist for pull requests:

1. Does it add a route? Does it sit behind the sign-in gate, and does a guest version clamp its inputs on the server?
2. Does it show text from a tested site? Is it rendered as text?
3. Does it read or write a file? Does it go through `store.ts` (scoped) and `fsafe.ts` (atomic)?
4. Does it make a network request on a guest's behalf? Does it go through `netguard.ts`?
5. Does it need inline script or style? It cannot. Change the design instead of the policy.
6. Does it add a configuration value? Is a weak value rejected at start-up?
