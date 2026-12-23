# Verity-QA on Render (free plan)

Limits of the free plan: it sleeps after 15 minutes without visits (about a minute to wake),
and saved projects, sign-ins and reports are erased whenever it restarts or sleeps.
The machine may be too small for Chromium; if tests crash, that is the likely cause. Not tested on Render.

1. Push this repo to GitHub, then sign up at https://render.com with GitHub.
2. New > Web Service > connect `Verity-QA`. Runtime: Docker. Instance type: Free.
3. Environment variables: `APP_PASSWORD` = a long password (12+ characters), and `SITETESTER_NO_SANDBOX` = `1`
   (Chromium's own sandbox is unavailable on Render; the container is the sandbox).
   If the log says "No open ports detected", also add `HOST` = `0.0.0.0` and `PUBLIC_HOST` = your address without `https://` (for example `verity-qa.onrender.com`).
4. Deploy. Open the `https://....onrender.com` address, type any user name and your password.

Render health check: `render.yaml` sets `healthCheckPath: /health`, which the app answers without sign-in. If you create the service by hand, set **Health Check Path** to `/health`.
The image starts the app under `tini` (an init program), which is what Render needs for clean stops and redeploys.
Render has one proxy in front of the app, so `TRUST_PROXY_HOPS` defaults to 1 there; you do not need to set it.
Add `SESSION_SECRET` (a long random text) so sign-ins are signed with a key of your own. Sign-ins last 7 days; change that with `SESSION_DAYS`.
For repeatable builds, create `package-lock.json` once with `npm install --package-lock-only` and commit it. The Dockerfile uses it automatically.

Never share the address without the password set. Sign-in window and recording do not work on a server.

## Sign-in: every person has their own account
People sign in with Google or GitHub. Each person sees only their own tests, projects and reports.
There are two kinds of account:
- **Owner** (shown as Admin in the app): every feature (full mode, recording, unlimited GitHub workflows, saved site sign-ins). You, and people you trust.
- **Guest**: anyone else, if you turn on open sign-up. Safe mode only, public websites only, up to 15 pages per test,
  2 screen sizes, 10 tests a day, 5 minutes per test, two tests at once on the whole server.
  GitHub workflows are limited to 10 repositories a scan and 5 scans a day. No recording, describing scripts or saved site sign-ins.

### Email and password (Supabase)
1. Create a free project at https://supabase.com.
2. Authentication > Sign In / Providers: make sure **Email** is on and **Confirm email** is on.
3. Authentication > URL Configuration:
   - Site URL: `https://YOUR-NAME.onrender.com`
   - Redirect URLs: add `https://YOUR-NAME.onrender.com/**`
4. Project Settings > API Keys: copy the **Project URL** and the **publishable key** (never the secret key).
5. In Render set `SUPABASE_URL` and `SUPABASE_KEY` (the publishable key).
People can then create an account, confirm their email, sign in, and use "Forgot password". Supabase's built-in email sending is limited to a few emails an hour;
for many users, add your own email provider under Authentication > Emails > SMTP Settings.

### Google (https://console.cloud.google.com)
1. Create a project > APIs and services > OAuth consent screen. User type **External**. Fill in the app name and your email.
   Under Audience, press **Publish app** so that anyone (not only 100 test users) can sign in. Basic email sign-in needs no review.
2. Credentials > Create credentials > OAuth client ID > Web application.
   Authorized redirect URI: `https://YOUR-NAME.onrender.com/auth/google/callback`
3. Copy the Client ID and Client secret.

### GitHub
Settings > Developer settings > OAuth Apps > New OAuth App.
Callback URL: `https://YOUR-NAME.onrender.com/auth/github/callback`. Generate a client secret.

### GitHub accounts are kept by number
A person's folder is named after their GitHub number (`github-<id>`), not their user name, so a renamed or reused name cannot take over someone else's data. People who signed in before have their old folder renamed automatically the next time they sign in. Find a GitHub id at `https://api.github.com/users/NAME` (the `id` field).
Guests can scan public GitHub repositories only.

### Render environment variables
| Name | Meaning |
|---|---|
| `SUPABASE_URL`, `SUPABASE_KEY` | Email and password accounts (optional) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in (optional) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in (optional) |
| `OWNER_EMAILS` | Confirmed emails (Google or email accounts) that are owners, comma separated |
| `ALLOWED_GITHUB_USERS` | GitHub user names **or numeric ids** that are owners, comma separated. Ids are safer because a user name can be renamed |
| `SESSION_SECRET`, `SESSION_DAYS`, `TRUST_PROXY_HOPS` | Cookie signing key (set it), days a sign-in lasts (default 7), proxies in front of the app (1 on Render) |
| `SITETESTER_DATA_KEY` | Optional. Encrypts saved site sign-ins on disk |
| `OPEN_SIGNUP` | `1` lets anyone else sign in as a guest. Leave out to allow owners only |
| `APP_PASSWORD` | Optional owner password (12+ characters) |
| `SITETESTER_GUEST_DAILY_RUNS`, `SITETESTER_GUEST_MAX_PAGES`, `SITETESTER_GUEST_GITHUB_REPOS`, `SITETESTER_GUEST_GITHUB_SCANS`, `SITETESTER_MAX_CONCURRENT` | Optional limits |

Set at least one sign-in method. Guest accounts are blocked from private and internal addresses (localhost, 10.x, 192.168.x, 169.254.x, internal names).
This is a safeguard, not a guarantee: only open the app to the public if you accept the risk of strangers using your server.
Test counts and live state are kept in memory and reset when the server restarts.


## Your own domain (for example verity.yourname.com)

1. Render > your service > Settings > Custom Domains > Add Custom Domain. Enter `verity.yourname.com`. Render shows the address to point to (your `...onrender.com` address).
2. At your domain seller, add a **CNAME** record: Host `verity`, Points to `your-service.onrender.com`. Leave your other records alone.
3. Back in Render, press Verify. Wait until the certificate says issued (a few minutes, sometimes an hour).
4. In Render > Environment set `PUBLIC_HOST` = `verity.yourname.com`. The onrender.com address keeps working as well. You can list more than one, separated by commas.
5. Update the sign-in settings that name your address: Supabase Site URL and Redirect URLs, and the Google or GitHub callback URLs if you use them.
