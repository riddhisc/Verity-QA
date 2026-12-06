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

Never share the address without the password set. Sign-in window and recording do not work on a server.

## Sign in with GitHub (each person uses their own account)
Instead of sharing one password, let people sign in with GitHub. Only the GitHub user names you list can get in.

1. On GitHub: Settings > Developer settings > OAuth Apps > New OAuth App.
   - Homepage URL: `https://YOUR-NAME.onrender.com`
   - Authorization callback URL: `https://YOUR-NAME.onrender.com/auth/github/callback`
   Register it, then **Generate a new client secret**.
2. On Render > Environment, add:
   - `GITHUB_CLIENT_ID` = the Client ID
   - `GITHUB_CLIENT_SECRET` = the client secret
   - `ALLOWED_GITHUB_USERS` = comma-separated GitHub user names, for example `riddhisc,friend-name`
3. Save. Render redeploys. The sign-in page then shows **Continue with GitHub**.
To add or remove a person, edit `ALLOWED_GITHUB_USERS`. `APP_PASSWORD` is optional; leave it out to allow GitHub only.

Everyone allowed sees the same projects and results, and only one test runs at a time.
