# Verity-QA system design

This folder explains how Verity-QA is built, why it is built that way, and what each choice costs. It is written for three readers: a new contributor who needs the big picture, a reviewer judging the engineering, and the author, six months from now.

If you only have five minutes, read [01 Overview](01-overview.md) and look at the diagrams in [02 Architecture](02-architecture.md).

| Chapter | Answers |
|---|---|
| [01 Overview](01-overview.md) | What problem does it solve? Who uses it? What is in and out of scope? What assumptions does the design rest on? |
| [02 Architecture](02-architecture.md) | What are the parts, how do they talk to each other, and where does state live? |
| [03 Technology choices](03-technology-choices.md) | What is used, why, what was the alternative, and how does each choice affect the system? |
| [04 Data flow](04-data-flow.md) | What happens, step by step, in a test, a sign-in, a GitHub scan and a recording? What is stored where? |
| [05 Security and safety](05-security-and-safety.md) | What can go wrong, which layers prevent it, and what risk remains? |
| [06 Deployment and operations](06-deployment-and-operations.md) | How is it built, shipped, configured, watched and shut down? How far does it scale? |
| [07 Decisions and trade-offs](07-decisions-and-trade-offs.md) | The important decisions in one table, the known limits, and what to change first when the project grows. |
| [08 Testing strategy](08-testing-strategy.md) | How do we know it works, and what is deliberately not tested? |

## The system in one paragraph

Verity-QA is a single Node.js process. It serves a React interface, accepts a website address, and drives a real Chromium browser (through Playwright) to open every reachable page, try each button and form, measure load times and record failures. Everything it sees is pushed live to the person's browser over server-sent events, saved as JSON files, compared with the previous run and turned into a shareable report. A safe mode blocks anything that would send data, and guest accounts are fenced in by limits and network rules so the tool can be hosted publicly.

## Conventions used in these pages

- File names such as `src/crawler.ts` are relative to the repository root.
- "Person" means one signed-in account. Each person has their own data folder and their own live state.
- "Owner" is the admin. "Guest" is any other signed-in account.
- "Safe mode" is the code's `dry` mode. "Full mode" is `full`.
- Numbers (limits, thresholds) are the defaults in the code at the time of writing. The source file is named next to each so you can check them.
