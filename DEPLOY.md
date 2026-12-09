# Put Verity-QA on a server

Result: `https://your-name.duckdns.org`, protected by a password. This is for you and people you trust.
Everyone who has the password shares the same projects, results and saved sign-in sessions.

## 1. Get a server
An Ubuntu virtual machine with at least 2 GB of memory (suggestion; not load tested).
Oracle Cloud Always Free (Ampere A1) is one free option. Capacity may be unavailable in some regions.
In the cloud console, allow incoming TCP ports **80** and **443**. Keep port 3000 closed.

## 2. Get a free address
At https://www.duckdns.org create a name and set its IP to your server's public IP.

## 3. Install and start
Connect with `ssh ubuntu@YOUR_SERVER_IP`, then:

    curl -fsSL https://get.docker.com | sudo sh
    git clone https://github.com/riddhisc/Verity-QA.git
    cd Verity-QA
    nano .env

Put these two lines in `.env` (no `https://` in DOMAIN). Use a long password, with no `$` characters:

    DOMAIN=your-name.duckdns.org
    APP_PASSWORD=choose-a-long-password

Start it:

    sudo docker compose up -d --build

Open `https://your-name.duckdns.org`. The browser asks for a user name and password:
type any user name, then your password. The certificate can take a minute the first time.

## Behind a proxy
Caddy is one proxy in front of the app, so `compose.yaml` already sets `TRUST_PROXY_HOPS: "1"` for the app.

With the wrong number, wrong-password limits either see everyone as one address (too many) or can be dodged with a fake `X-Forwarded-For` header (too few). If you add another proxy in front of Caddy (for example a CDN), use 2.
Also set `SESSION_SECRET` to a long random text so sign-ins stay valid and are signed with a key of your own.

The app answers `GET /health` with `{"ok":true}`; the Docker image checks it automatically.
Builds use `package-lock.json` when it exists. Create it once on your computer with `npm install --package-lock-only` and commit it.

## Everyday commands
    sudo docker compose logs -f                      # see what is happening (Ctrl+C to leave)
    git pull && sudo docker compose up -d --build    # update after you push changes
    sudo docker compose down                         # stop

## What does not work on a server
- **Open sign-in window** and **recording** need a screen. Use the app on your own computer for these.
- Describing scripts with Ollama is not set up here.
- `localhost` addresses mean the server, not your computer.
