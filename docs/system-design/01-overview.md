# 01 Overview

## The problem

A small team or a solo developer ships a website and wants to know, quickly, whether it is broken. Writing and maintaining automated browser tests is slow, so most small sites are only checked by hand. The things that break are ordinary: a link that leads nowhere, a button that does nothing after a refactor, a form that throws an error, a page that has become very slow.

Verity-QA finds those without anyone writing a test. You give it an address. It walks the site like a visitor, tries what it finds, and tells you what failed, in plain language.

## Goals

| Goal | What it means in practice |
|---|---|
| Zero setup per site | Enter an address and press Start. No test code, no selectors to write. |
| Plain results | Every result is "Passed", "Warning", "Failed" or one of four control verdicts, with a sentence that says what happened. |
| Watch it work | The person sees the browser and each result as they happen, so they trust it and can stop it. |
| Safe by default | Safe mode never submits a form or sends data. Controls that sound destructive are skipped in every mode. |
| Compare over time | Each run is compared with the last one: what is new, still broken or fixed. |
| Can be hosted for others | Guests can use it without being able to use the server against its own network or exhaust it. |
| Easy to run and read | One process, JSON files, no database to install. A reader can follow it end to end. |

## Non-goals

These are choices, not gaps:

- It is not a load-testing tool. It measures how long one visitor waits.
- It is not an accessibility auditor or a visual-diff tool. It checks that pages load and controls work.
- It does not replace hand-written tests for business rules. It cannot know that "the total should be 40.00".
- It does not scale horizontally. One process holds live state in memory (see [07](07-decisions-and-trade-offs.md)).

## Users and roles

```mermaid
flowchart LR
  O["Owner (admin)<br/>every feature, any address,<br/>full mode, scripts, saved sign-ins"]
  G["Guest<br/>safe mode, public sites only,<br/>small limits"]
  C["CI job / developer<br/>command line, no browser UI"]
  O --- S["Verity-QA"]
  G --- S
  C --- S
```

| Role | Can do | Cannot do |
|---|---|---|
| Owner | Everything: full mode, automation scripts, private and local addresses, saved site sign-ins, GitHub scans of any repo the token can read | |
| Guest | Safe-mode tests of public websites, save a few projects, scan public GitHub repositories | Full mode, scripts, local or private addresses, saved site sign-ins. Pages and speed are capped. |
| Command line | The same engine, started from `npm run cli` or the GitHub Action, with JUnit output for CI | It has no accounts. It runs as whoever runs it. |

On your own computer there is no sign-in at all: the server listens only on `127.0.0.1` and the person is the owner. The moment the server is reachable by other computers it refuses to start without sign-in configured.

## Features, grouped by what they are for

1. **Site testing** (Home): crawl, interact, measure speed, report, compare.
2. **Projects and history** (Settings): saved settings per site, saved sign-in for pages behind a login, past results.
3. **Automation scripts** (owner only): record actions in a real window, or describe a task to a local AI model, edit the steps, run them, export a standalone Playwright script.
4. **GitHub workflows**: read a profile's or repository's GitHub Actions runs and say which need a fix, an investigation or a re-run. Read-only.

## Assumptions the design rests on

| Assumption | Why it matters |
|---|---|
| A handful of concurrent users, not thousands | Lets state live in memory and data live in files. |
| Tests are slow (seconds to minutes) and heavy (a whole browser) | The hard resource is Chromium, so concurrency is capped at two by default (`limits.ts`). |
| The tested sites are not trusted | Everything from a tested site is treated as hostile text and never shown as HTML. |
| The host may be tiny (a free 512 MB instance) | Fail safely, keep memory bounded, keep the image simple. |
| The owner is one person or a small team | Single owner account plus guests is enough. There is no team or permission model. |

## Quality attributes, ranked

1. **Safety**: never harm the tested site by accident, never let a guest reach the host's network.
2. **Correctness of verdicts**: a "Broken" must be broken, and "No visible effect" must be honest about uncertainty.
3. **Clarity**: results and errors in plain English.
4. **Simplicity**: few moving parts, so it can be hosted free and understood fully.
5. **Speed and scale**: last, because one test is dominated by the tested site's own speed.
