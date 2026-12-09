# Security

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private reporting instead:
**Security tab > Report a vulnerability** on https://github.com/riddhisc/Verity-QA.

Tell us what you found, how to repeat it, and which version you used. We will answer as soon as we can and
tell you when it is fixed.

## What is covered

- Sign-in, sessions and the owner and guest rules.
- The limits for guest accounts, including the rule that guests can only test public websites.
- Anything that could let one person see another person's saved projects, logins or reports.

## Good to know

- Saved logins for tested sites are stored in `data/sessions/` with owner-only file permissions. Keep `data/` private and out of Git.
- Set `SESSION_SECRET` to a long random value on any shared server (see docs/DOCUMENTATION.md, section 10).
- Only the latest release is supported.
