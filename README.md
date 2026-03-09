# AI Tool Usage Survey Among NEU Students

This project is a full-stack research survey website for a between-subject A/B experiment on how interface quality affects survey behavior.

## Tech Stack

- Node.js 20+
- Express
- EJS
- SQLite via `better-sqlite3`
- Cookie-based participant tracking
- `express-session` for the tiny admin login
- Plain CSS and vanilla JavaScript

## Features

- Neutral consent page before randomization
- Desktop or laptop gate that requires JavaScript and a viewport of at least `1024x700`
- Block randomization with block size `4`
- Two study conditions:
  - `good` UI
  - `bad` UI
- Configurable bad response mode:
  - `tiny-radio` (default)
  - `typed-code`
- One-question-per-page survey flow with 13 survey pages
- First-party event logging with `performance.now()`, `sendBeacon()`, and long-task capture
- Neutral debrief page with data retention or withdrawal choice
- Minimal password-protected admin dashboard with CSV and JSONL exports

## Setup

1. Copy the environment example:

   ```bash
   cp .env.example .env
   ```

2. Update the secrets in `.env`.

3. Install dependencies:

   ```bash
   npm install
   ```

4. Start the app:

   ```bash
   npm start
   ```

5. Open:

   ```text
   http://localhost:3000
   ```

## Make It Public

If you want other people to access the survey on the internet instead of only on `localhost`, the simplest fit for this app is a Node web host with persistent disk storage.

This repo now includes a [`render.yaml`](./render.yaml) file for Render. That is important because this app stores survey data in SQLite, and SQLite needs persistent storage. A host that only gives you temporary filesystem storage will lose your data after redeploys or restarts.

### Recommended path: Render

1. Create a Git repository for this project if you have not already:

   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   ```

2. Create a GitHub repository and push this project:

   ```bash
   git branch -M main
   git remote add origin <your-github-repo-url>
   git push -u origin main
   ```

3. Go to Render and create a new Blueprint deployment from your GitHub repo.

4. Render will read `render.yaml` and create one public web service.

5. In the Render dashboard, fill in the required secret environment variables:
   - `COOKIE_SECRET`
   - `SESSION_SECRET`
   - `ADMIN_PASSWORD`

6. Deploy the service.

7. After the deploy finishes, Render gives you a public URL like:

   ```text
   https://neu-ai-tool-usage-survey.onrender.com
   ```

### What the Render config does

- Runs your app with `npm ci` and `npm start`
- Uses `NODE_ENV=production`
- Exposes a health check at `/healthz`
- Stores the SQLite file at `/var/data/study.sqlite`
- Mounts a persistent disk at `/var/data` so your survey data survives restarts and redeploys

### Important notes

- This app is not a good fit for a fully ephemeral host because SQLite is file-based.
- If you attach a persistent disk, the service should stay on a paid Render instance type.
- If you want a free deployment, the better long-term path is to migrate from SQLite to a managed database such as Postgres.
- For a temporary demo link only, you can use a tunnel such as `ngrok`, but that is not the same as a proper public deployment.

## Environment Variables

- `PORT`: server port, default `3000`
- `COOKIE_SECRET`: secret used to sign participant cookies
- `SESSION_SECRET`: secret used for the admin session
- `ADMIN_PASSWORD`: password for `/admin/login`
- `BAD_RESPONSE_MODE`: `tiny-radio` or `typed-code`
- `DB_FILE`: SQLite database path, default `./data/study.sqlite`

## Admin

- Login page: `/admin/login`
- Dashboard: `/admin`
- Exports:
  - `/admin/export/participants.csv`
  - `/admin/export/events.jsonl`

By default, `participants.csv` excludes withdrawn participants. Add `?includeWithdrawn=1` if you need them included.

## File Structure

- `server.js`: Express app, routes, validation, and exports
- `db.js`: SQLite setup, randomization, event storage, and derived metrics
- `survey.js`: question definitions and navigation helpers
- `views/`: EJS templates
- `public/css/styles.css`: shared styling for neutral, good, bad, and admin pages
- `public/js/logger.js`: event queue, flushing, performance capture, and error logging
- `public/js/survey.js`: client-side survey instrumentation and validation
- `public/js/consent.js`: device gate and consent form setup

## Notes

- The SQLite database is created automatically on first run.
- Detailed logging starts only after consent.
- No third-party analytics or session replay tools are used.
- The public deployment health check lives at `/healthz`.
