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
