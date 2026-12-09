# Verity-QA design guide

This file explains how the interface is designed: who it is for, how a screen goes from a rough sketch (lo-fi) to the finished page (hi-fi), and every colour, font and component the app uses.

Related files:

| File | What it is |
|---|---|
| `public/style.css` | The real stylesheet, imported by the React interface in `web/`. The block at the top (`:root`) is the **source of truth** for colours. |
| `docs/design-tokens.json` | A readable copy of the tokens, with the role of each one. `npm test` fails if it differs from `style.css`. |
| `docs/images/` | Screenshots of the finished (hi-fi) pages, used below. |
| [DOCUMENTATION.md](DOCUMENTATION.md) | How the whole application works. |

Contents: [1 Audience and goals](#1-audience-and-goals) · [2 Principles](#2-design-principles) · [3 Lo-fi and hi-fi](#3-lo-fi-and-hi-fi-how-a-screen-is-designed) · [4 Structure and flows](#4-structure-and-user-flows) · [5 Lo-fi wireframes](#5-lo-fi-wireframes) · [6 Hi-fi screens](#6-hi-fi-screens) · [7 Colour](#7-colour) · [8 Typography](#8-typography) · [9 Layout and spacing](#9-layout-and-spacing) · [10 Components](#10-components) · [11 States](#11-states-and-feedback) · [12 Accessibility](#12-accessibility) · [13 Responsive](#13-responsive-behaviour) · [14 Writing](#14-writing-style) · [15 Decisions](#15-design-decisions-and-why) · [16 Changing the design](#16-how-to-change-the-design)

---

## 1. Audience and goals

**Who uses it**
- A website owner or developer who wants to know what is broken on their site before visitors find out.
- A person trying the hosted demo for the first time, who may not know any testing vocabulary.
- A reviewer (for example a recruiter or teammate) opening the project to judge how it looks and works.

**The main job:** type an address, press one button, watch the test, and read a result that says what is broken and where.

**Secondary jobs:** save a site as a project so it can be re-tested, compare with the last run, download a report, and manage past results.

**What the design must do**
1. Make the main action obvious within a second of arriving.
2. Show everything the person can control without hiding it in menus.
3. Explain limits (guest account, safe mode) where the choice is made, not afterwards.
4. Stay readable while a test is running and the page is changing constantly.

## 2. Design principles

1. **One main action per screen.** On Home it is *Start test*. Everything else supports it.
2. **Show the controls, do not hide them.** The settings for a test sit on Home, next to the button, not in a drawer. Settings (the page) is only for things that belong to the whole account: projects, history, account.
3. **Never let the form promise more than the server allows.** A guest account cannot type 50 pages because the box stops at 15 and says why.
4. **Colour carries meaning, never decoration.** Green, amber and red mean passed, to review and failed, and nothing else. Teal means "you can act here".
5. **Never colour alone.** Every status has a word and a dot as well, so it is readable without colour vision.
6. **Information is quiet, actions are loud.** Explanatory text (the "What a test covers" strip) is plain text on white. Things you can click are filled, outlined or underlined.
7. **Plain words.** Say what happens ("Start test", "Save project"), not what the system does.

## 3. Lo-fi and hi-fi: how a screen is designed

**Lo-fi (low fidelity)** means a rough black-and-white layout with no colour, real fonts or polish. It answers *what is on the screen and where*. It is cheap to change, so structure problems are found here. In this project lo-fi is the ASCII wireframes in [section 5](#5-lo-fi-wireframes), kept in this file so they can be edited with any text editor and reviewed in a normal pull request.

**Hi-fi (high fidelity)** means the finished look: real colours, type, spacing, states and content. It answers *how it looks and feels*. In this project hi-fi is the running application, captured in [section 6](#6-hi-fi-screens), plus the tokens and component rules in sections 7 to 10.

**The route a screen takes**

| Step | Output | Question answered |
|---|---|---|
| 1. Task and flow | The flows in section 4 | What is the person trying to do, in what order? |
| 2. Lo-fi sketch | ASCII wireframe | What is on the screen, and what is the main action? |
| 3. Review | Notes in the decisions log (section 15) | Is anything missing, confusing or in the wrong place? |
| 4. Tokens | `style.css` `:root` and `design-tokens.json` | Which colours, type and spacing will every screen share? |
| 5. Hi-fi build | HTML and CSS, then screenshots | Does it look right at desktop and phone sizes? |
| 6. Check | Contrast table, keyboard use, responsive sizes | Can everyone use it? |
| 7. Iterate | Updated wireframe and decision entry | What changed after real use? |

When a screen changes, update its wireframe first, then the page, then the screenshot.

## 4. Structure and user flows

### Sitemap

```
Verity-QA
├── /login            Sign in, create account, forgot password   (public)
├── /reset            Choose a new password                      (public, from email link)
├── /                 Home: address, test settings, live run, results
├── /scripts          Automation scripts                         (admin only)
├── /github           GitHub workflows                           (admin, and guests with limits)
└── /settings         Settings
    ├── Projects      Saved sites: open, delete, saved sign-in (admin)
    ├── History       Past results: report, data, delete
    └── Account       Who you are, your limits, sign out
```

The top menu is the same on every page: **Home · Automation scripts · GitHub workflows · Settings**. The current page is highlighted. Guests see *Automation scripts* greyed out with an **Admin** tag, so they know it exists and why they cannot open it.

### Flow A: run a test (the main flow)

```
Open Home ──► type address ──► (optional) adjust settings ──► Start test
                                                                   │
        ┌──────────────────────────────────────────────────────────┘
        ▼
  Live run: progress bar, page list, live browser view
        │  Pause / Next step / Stop / Speed
        ▼
  Finished: summary line ──► filter (All / Problems / To review / Passed / Speed)
        │
        ├──► Download report (HTML)    └──► Download data (JSON)
        └──► Save project to test again later
```

### Flow B: test the same site again

```
Settings ► Projects ► Open and test ──► Home with the project loaded ──► Start test
                                                    │
                                                    ▼
                                  History shows "N new, N still broken, N fixed"
```

### Flow C: first visit as a stranger

```
/login ──► Google / GitHub / email + password
               │                    │
               │                    └─► Create account ► confirm email link ► signed in automatically
               ▼
        Home as a guest: notice explains the limits (can be dismissed)
```

## 5. Lo-fi wireframes

Notation: `[ ]` button or field, `( )` choice, `[x]` ticked, `▓` filled or dark area, `░` secondary or quiet area, `...` repeated content.

### 5.1 Home (before a test), desktop

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ▸ Verity-QA   [Home] Automation scripts  GitHub workflows  Settings    user  │  top bar
├──────────────────────────────────────────────────────────────────────────────┤
│▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
│▓ Find what's broken                                  ┌───────────────────┐ ▓│
│▓ before your visitors do                             │ example result    │ ▓│  hero band
│▓ One sentence on what it does.                       │ /pricing  Passed  │ ▓│
│▓ [ https://your-site.com               ][Start test] │ /checkout Problem │ ▓│
│▓ Small print: safe mode / public sites only          │ /contact  Review  │ ▓│
│▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓└───────────────────┘▓▓│
├──────────────────────────────────────────────────────────────────────────────┤
│ Pages │ Buttons and forms │ Speed │ Screens │ Report          (info strip)    │
├──────────────────────────────────────────────────────────────────────────────┤
│ ┌───────────────────────────────┐  ┌───────────────────────────────┐         │
│ │ What to check                 │  │ About this site               │         │
│ │ Mode (Safe)(Full)             │  │ Description  [..............] │         │
│ │ Screens (Desk)(Tab)(Mob)      │  │ Important pages [...........] │         │
│ │ [x] Test buttons and forms    │  │ hint                          │         │
│ └───────────────────────────────┘  └───────────────────────────────┘         │
│ ┌───────────────────────────────┐  ┌───────────────────────────────┐         │
│ │ Project                       │  │ Limits                        │         │
│ │ Open saved [v None]           │  │ [Pages] [Depth] [Controls]    │         │
│ │ Name [................]       │  │ hint                          │         │
│ │ [Save project]  Settings link │  └───────────────────────────────┘         │
│ └───────────────────────────────┘  ┌───────────────────────────────┐         │
│                                    │ ▸ Leave things out, expected  │         │
│                                    └───────────────────────────────┘         │
└──────────────────────────────────────────────────────────────────────────────┘
```

Why: the hero holds the one main action. The info strip is quiet text. The four panels hold every per-test setting, so nothing is hidden. Two columns keep the page short.

### 5.2 Home while testing and after

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ top bar                                                                      │
├──────────────────────────────────────────────────────────────────────────────┤
│ [ https://your-site.com                                        ][ Testing…] │
│ ▸ Test settings (collapsed)                                                  │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Testing: /about                       [Pause][Next step][Stop] Speed (v) │ │
│ │ ━━━━━━━━━━━━━━━░░░░░░░░░░░░░                                            │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│ ┌ Site, Desktop   4 problems found          Download report  Download data ┐ │  after finishing
│ ┌───────────────────────┐ ┌──────────────────────────────────────────────┐   │
│ │ All  Problems  Review │ │ ▓ address bar: http://…/routed               │   │
│ │ Passed  Speed         │ │ ▓                                            │   │
│ ├───────────────────────┤ │ ▓        live view of the page               │   │
│ │ /about        Passed  │ │ ▓        being tested                        │   │
│ │ /missing      Failed  │ │ ▓                                            │   │
│ │   ▸ What happened     │ │ ▓                                            │   │
│ │ ...                   │ │ ▸ Activity log                               │   │
│ └───────────────────────┘ └──────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────────────────────┘
```

Why: while a test runs, settings cannot change, so they collapse and the space goes to the live view. The result list is on the left because it is read top to bottom; the browser view is on the right and stays in place (sticky) while the list scrolls.

### 5.3 Settings page

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ top bar            Home  Automation scripts  GitHub workflows  [Settings]    │
├──────────────────────────────────────────────────────────────────────────────┤
│ Settings                                                                     │
│ One line: what this page is for, link back to Home                           │
│  Projects   History   Account          (tabs, underline marks the open one)  │
│ ──────────────────────────────────────────────────────────────────────────── │
│ PROJECTS                                                                     │
│ ┌──────────────────────────────┐ ┌──────────────────────────────┐            │
│ │ Demo site     http://…       │ │ Another site                 │            │
│ │ description                  │ │ ...                          │            │
│ │ 1 important page · Last test │ │                              │            │
│ │ [Open and test] [Delete]     │ │                              │            │
│ └──────────────────────────────┘ └──────────────────────────────┘            │
│                                                                              │
│ HISTORY                                                                      │
│ Show [All projects v]                                      3 saved results   │
│ When | Project or site | Screen | Mode | Result | Since last time | actions  │
│ ...rows, each with Report · Data · Delete                                    │
│                                                                              │
│ ACCOUNT                                                                      │
│ ┌ Your account ────────────────────────────┐                                 │
│ │ Signed in as name@example.com            │                                 │
│ │ Guest limits list                        │                                 │
│ │ [Sign out]                               │                                 │
│ └──────────────────────────────────────────┘                                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

Why: Settings is a normal page, not a side panel, because it holds lists that need room. It contains only what belongs to the whole account. Per-test options are on Home.

### 5.4 Login

```
┌──────────────────────────────────────┐
│            ▸ Verity-QA               │
│   Short line about what it does      │
│  [ Continue with Google ]            │
│  [ Continue with GitHub ]            │
│  ───────────── or ─────────────      │
│  Email    [..................]       │
│  Password [..................]       │
│  [ Sign in ]                         │
│  Create account · Forgot password?   │
│  ▸ Owner password                    │
└──────────────────────────────────────┘
```

Why: the most common ways in come first. The owner password is tucked away because most people never need it.

### 5.5 Phone (390 px wide)

```
┌──────────────────────┐
│ ▸ Verity-QA          │
│ Home  Scripts        │
│ GitHub  Settings     │
├──────────────────────┤
│▓ Find what's broken ▓│
│▓ before your        ▓│
│▓ visitors do        ▓│
│▓ sentence           ▓│
│▓ [ https://…      ] ▓│
│▓ [   Start test   ] ▓│
├──────────────────────┤
│ Pages (info strip,   │
│ one column)          │
├──────────────────────┤
│ ┌ What to check ───┐ │
│ └──────────────────┘ │
│ ┌ Project ─────────┐ │
│ └──────────────────┘ │
│ ┌ About this site ─┐ │
│ └──────────────────┘ │
│ ┌ Limits ──────────┐ │
│ └──────────────────┘ │
└──────────────────────┘
```

Why: one column, the address field and button stack, and the example result card is hidden because it is only decoration.

## 6. Hi-fi screens

These are real screenshots of the running application (taken against the bundled demo site). They are the visual reference when changing the design.

| Screen | Image |
|---|---|
| Home (before a test) | ![Home](images/01-home.png) |
| Home (a test running) | ![Running](images/02-running.png) |
| Home (finished, results and live view) | ![Results](images/03-results.png) |
| Settings, Projects | ![Projects](images/04-settings-projects.png) |
| Settings, History | ![History](images/05-settings-history.png) |
| Settings, Account | ![Account](images/06-settings-account.png) |
| GitHub workflows | ![GitHub workflows](images/07-github.png) |
| Automation scripts | ![Automation scripts](images/08-scripts.png) |
| Home on a phone | ![Home on a phone](images/09-home-mobile.png) |

**Finishing details (added after the first hi-fi)**
- **Logo and favicon:** a teal rounded square with a white check mark, used in the top bar and as the browser tab icon (an inline SVG, so it needs no extra file).
- **Hero texture:** a faint 36px grid on the dark band, like graph paper, to suggest measuring and checking.
- **One moving moment:** when Home loads, the example result card runs a short scan. Each row shows "Checking" and then settles into its result (Passed, Problem, To review) over about four seconds. It plays once and is static for people who ask for reduced motion.
- **Panel icons:** a small line icon beside each panel title (checklist, document, folder, sliders) so panels are recognisable at a glance.
- **Result health bar:** above the result list, a segmented bar (green, amber, red) with the counts, so the outcome of a test is visible before reading any row.
- **Footer:** who built it, the technology, and links to the source and documentation.
- **Link previews:** page description and Open Graph tags so a shared link shows a title and summary.

**Reading the Home hi-fi against its lo-fi**
- The hero band uses the dark teal `hero` colour so the page opens with one strong block and one bright action (`signal` green button).
- The example result card is a small, dark "browser" with the same badges as real results, so people learn the vocabulary (Passed, Problem, To review) before they run a test.
- Below the hero everything is on the light `ground` colour, with white `surface` panels, so the settings feel calm next to the banner.

## 7. Colour

All colours are CSS variables in `:root` at the top of `public/style.css`. Use the variable, never the hex value, in new code. The same values, with roles, are in `docs/design-tokens.json`.

### 7.1 Neutral

| Token | Hex | Role | Used in |
|---|---|---|---|
| `ink` | `#17212b` | Main text | Headings, body text, table text |
| `muted` | `#566573` | Secondary text | Hints, labels, inactive tabs and menu items |
| `line` | `#d8dee4` | Borders, dividers | Panels, tables, list separators |
| `line-strong` | `#bcc6cf` | Control borders | Inputs, selects, buttons, segmented controls |
| `surface` | `#fff` | Raised surfaces | Panels, inputs, top bar, strip |
| `ground` | `#f3f5f7` | Page background | Behind panels |
| `chip` | `#e9edf0` | Neutral badge | Default badge, "Admin" tag |
| `disabled` | `#8a96a1` | Locked item | Greyed menu tab for guests |

### 7.2 Brand and action (teal)

| Token | Hex | Role | Used in |
|---|---|---|---|
| `accent` | `#0a6c74` | "You can act here" | Primary buttons, links, active tab line, progress bar |
| `accent-dark` | `#075259` | Hover, pressed, active text | Button hover, selected menu item text |
| `accent-soft` | `#e3f1f2` | Selected background | Active menu item, selected segmented choice |
| `focus` | `#4aa8b0` | Keyboard focus ring | Every focusable element |

### 7.3 Status (the only colours that mean something)

| Meaning | Strong | Soft background | Where |
|---|---|---|---|
| Passed, success | `good` `#1d6b40` | `good-soft` `#e4f3e9` | Passed badge, success notices, finished summary |
| To review, warning | `review` `#855400` | `review-soft` `#fdf1d8` | Warning badge, guest notice, to-review items |
| Failed, problem, destructive | `bad` `#b3261e` | `bad-soft` `#fcebea` | Failed badge, error notices, Delete buttons |
| (history marker) | `warn-dot` `#c98a00` | none | Small warning dot in the history list |

### 7.4 Dark surfaces

| Token | Hex | Role |
|---|---|---|
| `hero` | `#0f2b31` | Start page banner |
| `hero-text` | `#b5cdd1` | Sentence under the headline |
| `hero-muted` | `#8fb0b5` | Small print under the address bar |
| `signal` | `#2fb8a5` | Start test button on the banner |
| `signal-hover` | `#54cdbc` | Its hover state |
| `signal-ink` | `#06231f` | Text on the signal colour |
| `stage` | `#1b2733` | Live browser view, example result card |
| `stage-line` | `#31414f` | Dividers on dark surfaces |
| `stage-chip` | `#2a3947` | Address bar on dark surfaces |
| `stage-text` | `#d6dee6` | Main text on dark surfaces |
| `stage-muted` | `#a9b8c6` | Secondary text on dark surfaces |
| `stage-faint` | `#8fa1b0` | Captions on dark surfaces |

### 7.5 How the palette was chosen

- **One hue for action (teal), three for status (green, amber, red).** A person can tell "clickable" from "result" at a glance.
- **Cool, neutral greys** keep the page quiet so that red and amber results stand out.
- **A dark band at the top** gives the start page a single focal point; the rest of the app is light because people read long lists of results.
- **Not used:** gradients, shadows on every card, or decorative colour. The only shadows are on the example card and on dialogs, where depth shows "this is above the page".

### 7.6 Contrast (WCAG 2.x)

Ratios were calculated from the hex values. 4.5:1 is the minimum for normal text.

| Text on background | Ratio | Result |
|---|---|---|
| `ink` on `surface` | 16.29 | Pass |
| `ink` on `ground` | 14.91 | Pass |
| `muted` on `surface` | 5.99 | Pass |
| `muted` on `ground` | 5.48 | Pass |
| white on `accent` (primary button) | 6.16 | Pass |
| `accent-dark` on `accent-soft` | 7.68 | Pass |
| `accent` on `surface` (links) | 6.16 | Pass |
| `bad` on `surface` | 6.54 | Pass |
| `bad` on `bad-soft` | 5.67 | Pass |
| `review` on `review-soft` | 5.74 | Pass |
| `good` on `good-soft` | 5.67 | Pass |
| white on `hero` | 14.89 | Pass |
| `hero-text` on `hero` | 8.95 | Pass |
| `signal-ink` on `signal` (Start test) | 6.72 | Pass |
| `stage-text` on `stage` | 11.16 | Pass |
| `stage-muted` on `stage` | 7.48 | Pass |

Not checked here: `hero-muted`, `stage-faint` and `disabled`. They are used for small print and for an intentionally disabled item. Check them before using them for anything a person must read.

## 8. Typography

**Typeface.** The system font stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif`. It loads instantly, needs no network request, and looks native on each device. Code, file paths and JSON use `ui-monospace, Menlo, Consolas, monospace`.

**Scale**

| Use | Size / line height | Weight | Notes |
|---|---|---|---|
| Hero headline | `clamp(34px, 5.2vw, 60px)` / 1.04 | 700 | Tight tracking (-0.035em), limited to about 20 characters per line |
| Hero sentence | 18px / 1.5 | 400 | Limited to about 62 characters per line |
| Page title (Settings) | 26px | 700 | |
| Panel title | 16px | 600 | |
| Body, controls | 14px / 1.5 | 400 | Base size |
| Buttons | 14px | 550 | |
| Hint, help text | 13px | 400 | `muted` colour |
| Small data | 12.5px | 400 | Table captions, log lines |
| Badge | 12px | 600 | |
| Address field on Home | 19px | 400 | Large because it is the main input |

**Rules**
- Sentence case everywhere ("Start test", not "Start Test").
- No all-capital labels, and no letter-spaced small caps.
- Keep lines under about 80 characters.
- Do not use more than two weights in one panel.

## 9. Layout and spacing

- **Container.** Content is centred up to 1448px wide (1400px plus a 24px gutter on each side). On phones the gutter is 16px.
- **The hero band is full width,** but its text lines up with the content below it (same left edge).
- **Grid.** Home uses a two-column grid for panels (`1fr 1fr`, 16px gap). Settings projects use `repeat(auto-fill, minmax(440px, 1fr))`. The result view uses `minmax(320px, 420px)` for the list and the rest for the live view.
- **Spacing steps** used in the stylesheet: 4, 6, 8, 10, 12, 14, 16, 20, 22, 24, 28px. Gaps between panels are 16px; padding inside panels is 20px by 22px; between a label and its field is 4px.
- **Radius.** 6px for controls, 8px for the hero address bar and notices, 10px for panels and tables.
- **Elevation.** Flat by default (1px border, no shadow). Two exceptions: the example result card (`0 24px 48px` at 25% black) and dialogs (`0 20px 60px` at 28% of ink).
- **Motion.** Used once, with purpose: the example result card on Home runs a short scan when the page loads. Buttons ease their colour in 0.15 seconds and press down 1px when clicked. Everything else is still. All motion is switched off for people who ask for reduced motion.

## 10. Components

Each component lists its parts, its states, and where it lives in the code. Class names are in `public/style.css`.

### Buttons

| Type | Look | Use for | Class |
|---|---|---|---|
| Primary | Teal fill, white text | The main action of a panel or page (Start test, Save project) | `button.primary` |
| Default | White, grey border | Secondary actions (Pause, Stop, Cancel) | `button` |
| Danger | Red text, grey border | Destructive but reversible-looking actions (Delete, Stop) | `button.danger` |
| Danger solid | Red fill | The confirm button in a delete dialog | `button.danger.solid` |
| Link | Underlined teal text | Low-priority actions inside text (Test all saved projects) | `button.link` |
| Start (hero) | Bright `signal` fill, dark text | Only the Start test button in the hero | `[data-view=start] .address button` |

States: hover (darker border or fill), disabled (45% opacity, no pointer), focus (3px `focus` ring with offset).

### Text fields, selects, text areas

White, 1px `line-strong` border, 6px radius, 7px by 10px padding. Labels sit above, 13px. Text areas use the monospace font because they hold paths, selectors or JSON. Number fields show their allowed maximum in the `max` attribute; a guest account lowers it.

### Segmented control (Mode, Screens)

A row of joined options. The chosen option has `accent-soft` background, `accent` border and bold text. Mode is a radio group (one choice); Screens are checkboxes (several). A disabled option is 45% opacity with a not-allowed cursor and a note that says why.

### Panel

White surface, 1px `line` border, 10px radius. A 16px title, optional one-line hint, fields, then an optional hint at the bottom. Variants: `details.panel` (collapsible, used for "Leave things out").

### Info strip

A white band under the hero with five short items: a bold name and one sentence each. It is information only: no border box, no hover, no colour.

### Navigation

Top bar with the brand and four links. The current link has an `accent-soft` pill. A locked link (guest) is `disabled` coloured with a small grey **Admin** tag and a tooltip. On phones the links wrap onto a second line.

### Tabs (Settings)

Text buttons with a 2px underline in `accent` on the open tab. Keyboard focusable; each tab controls one section (`role="tab"`, `aria-selected`).

### Badge

A small rounded label with a coloured dot and a word: Passed (green), To review (amber), Failed or Problem (red), Active (teal), neutral (grey). The word is always present, so colour is never the only signal.

### Notice

A full-width message under the form. Red for errors, green for success, amber for the guest notice. Errors say what happened and what to do. A success message uses the same verb as the button that caused it ("Project saved.", "Result deleted.").

### Result health bar

A slim segmented bar above the filter tabs. Green, amber and red segments are sized by how many checks fall in each group, with a line of text ("13 passed, 9 to review, 4 problems"). It hides until there is something to show.

### Progress

A 6px bar in `accent` on `line`, with a one-line status above it (what is being tested now).

### Result list

A scrolling list with filter tabs (All, Problems, To review, Passed, Speed, each with a count). Each row has the path, a badge, a line of facts ("Loaded in 118 ms, error code 404") and an expandable "What happened".

### Live view ("stage")

A dark panel shaped like a browser window: an address bar showing the page being tested, then the latest screenshot. A collapsible Activity log sits below. It is sticky on wide screens so it stays visible while the list scrolls.

### History table

Columns: When, Project or site, Screen, Mode, Result badge, Since last time, Actions (Report, Data, Delete). On phones each row becomes a stacked card with its column name shown before each value.

### Dialog

Used only to confirm deleting something. Title, one sentence of what will be lost, Cancel (focused by default) and a red confirm button with the same verb as the action ("Delete project").

### Guest notice

A one-line amber bar at the top for guest accounts, with a Dismiss link. Dismissing is remembered in the browser (local storage) and falls back gracefully if storage is blocked.

## 11. States and feedback

| Situation | What the person sees |
|---|---|
| Nothing saved yet | A short sentence saying what to do ("No projects yet. On Home, enter an address…") with a link |
| Test running | Settings collapse, progress bar and status line appear, live view fills in |
| Test finished | A coloured summary line (green, amber or red) with download links |
| Test stopped or incomplete | Result marked "Incomplete" instead of Passed |
| Server unreachable | A red notice: "Verity-QA is not responding…" |
| Guest over a limit | The field stops at the limit and a hint says what the limit is; the server enforces it too |
| Guest feature locked | Greyed with an **Admin** tag and a reason in a tooltip or hint |
| Destructive action | Confirmation dialog first |
| Loading a page of data | Previous content stays; the list fills in when it arrives |

## 12. Accessibility

- **Contrast:** see section 7.6. All checked pairs pass 4.5:1.
- **Keyboard:** every control can be reached and used with the keyboard. A 3px focus ring (`focus` colour, 2px offset) shows where you are.
- **Names:** every field has a visible label or an `aria-label`; the live status uses `role="status"`; errors use `role="alert"`; hidden-but-readable text uses a `sr` class.
- **Colour is never the only signal:** each status has a word and a dot.
- **Structure:** one `h1` per page, panel titles are `h2`, and tabs use tab roles.
- **Motion:** the stylesheet respects `prefers-reduced-motion`.
- **Touch:** controls are at least about 30px high; hero controls are about 56px.
- **Text safety:** page names and addresses from tested sites are always inserted as text, never as HTML.

Known gaps: no dark mode for the light pages; the live view image has a generic description; the `hero-muted`, `stage-faint` and `disabled` colours have not been contrast checked.

## 13. Responsive behaviour

| Width | Change |
|---|---|
| 1100px and wider | Hero shows headline and example card side by side; info strip has 5 columns |
| Under 1100px | Hero is a single column and the example card is hidden; info strip has 2 columns |
| 900px and below | Results and live view stack, with the live view first; page padding shrinks to 16px |
| 760px and below | Settings panels become a single column |
| 700px and below | History table turns into stacked cards |
| 520px and below | Address field and Start button stack; info strip is one column; number fields stack |

Tested sizes: 1600, 1440, 1400, 1300 and 390 pixels wide. The page has no sideways scrolling at 390px.

## 14. Writing style

- Write for someone who has never tested a website. Say "page", "button" and "form", not "DOM element" or "route".
- Use active verbs for actions: **Start test**, **Save project**, **Open and test**, **Delete result**.
- Keep one name for one thing across the app. A saved site is a *project*. A finished test is a *result*. The page for managing them is *Settings*. The first page is *Home*.
- Errors say what went wrong and how to fix it, with no apology and no blame.
- Explain a limit where it applies, in one sentence: "Guest accounts use Safe mode and up to 2 screens. Full mode is for admin accounts."
- Sentence case, no exclamation marks, no jokes in errors.

## 15. Design decisions and why

| Decision | Reason |
|---|---|
| Per-test settings (description, important pages, project, limits) are on Home | People said settings should be limited to the whole application. A test option belongs next to the button that starts the test, and showing it helps people learn what they can do. |
| Settings is its own page, not a side drawer | It holds lists (projects, history) that need room and links. A narrow drawer made them hard to scan. |
| Settings holds Projects, History and Account only | These are the things that belong to the whole account, not to one test. |
| Start page is a full-width hero with an example card | The first version was a narrow centred column that read like documentation. A wide hero and a result preview make it look like a tool and explain the output before the first run. |
| "What a test covers" became a quiet strip, not a third column | It only explains; the two columns beside it are for actions. Three equal-looking blocks made it unclear what to click. |
| Menu says **Home**, not "Test a site" | Every page has a different name. "Home" is the familiar label people look for to get back to the start. |
| Guests see locked tabs with an **Admin** tag | Hiding features made the app look smaller than it is. Showing them with a reason explains the difference between accounts. |
| Form limits match the server's limits | A box that accepts 50 when the account allows 15 silently cuts the number and confuses people. |
| Picking a third screen swaps the first | A click that does nothing feels broken. Swapping always responds and keeps the limit. |
| Status uses a word plus a dot plus colour | Works without colour vision, and in a printed report. |
| System fonts | No loading delay, no third-party request, native on every device. |
| Colours as CSS variables, plus a test that checks the JSON copy | One source of truth; the documentation cannot drift from the code. |

## 16. How to change the design

1. **Sketch first.** Edit or add the ASCII wireframe in section 5 and describe the reason in section 15.
2. **Use tokens.** Add or change a colour in the `:root` block in `public/style.css`, then add or update the same entry in `docs/design-tokens.json`. Run `npm test`; the token test fails if they differ.
3. **Reuse components.** Check section 10 before writing a new style. Prefer an existing class.
4. **Check contrast** for any new text and background pair (aim for at least 4.5:1) and add it to the table in section 7.6.
5. **Check sizes.** Look at the page at 1440px and at 390px wide. No sideways scrolling.
6. **Check the keyboard.** Tab through the page. The focus ring must always be visible.
7. **Update the screenshots** in `docs/images/` if the page looks different.
8. **Keep the words.** Use the vocabulary in section 14.
