---
name: smile-deploy
description: Interactive deployment interview and setup wizard for a SMILE (@nyuccl/smile-nuxt) experiment using provider CLIs (gh, vercel, turso — or alternative Nitro/libSQL targets such as Netlify, Cloudflare Pages, or self-hosted Node/SQLite). Use when the user asks to deploy, host, set up Turso/Vercel/GitHub Actions, configure deploy secrets, switch hosts or databases, or debug a deployment.
---

# SMILE Interactive Deployment Setup

Act as an interactive setup wizard for this SMILE experiment. Inspect what is
already installed and configured first, interview the user with short, focused
questions to choose their target and policy, confirm a concrete plan before
making remote changes, execute the CLI steps, pause only when a manual login or
browser step is needed, and verify the live deployment.

## Rules

- **Keep the dialog interactive and concise.** Ask 1–2 short questions per turn
  (use your structured question / multiple-choice UI tool if available,
  otherwise short numbered options with the recommended default marked). Never
  dump the whole setup manual at once.
- **Skip questions you can already answer** from the repo, git remote,
  `.vercel/project.json`, or `~/.smile/deploy.env` — state what you detected
  and let the user confirm or change it.
- **Never print, log, or commit secret values** (`TURSO_AUTH_TOKEN`,
  `VERCEL_TOKEN`, `SMILE_AUTH_SECRET`, `SMILE_DEV_PASSWORD`, `MAIL_PASSWORD`,
  `SLACK_WEBHOOK_URL`). Pass secrets via stdin (`printf '%s' ... | ...`) or let
  the CLI prompt the user interactively.
- **Never commit `.env.local` or `.vercel/`** (both must stay gitignored).
- **Show a plan and wait for confirmation** before creating remote resources
  (repos, databases, Vercel projects) or overwriting existing secrets.
- **Never bypass authentication or login walls.** When a login or browser step
  is needed, give the exact command or URL, stop, and wait for the user to say
  they are done.

---

## Phase 1 — Inspect the local environment (before asking questions)

Run non-destructive checks silently first:

```bash
for cmd in git gh vercel turso netlify wrangler; do
  command -v "$cmd" >/dev/null && echo "$cmd: installed" || echo "$cmd: missing"
done

gh auth status 2>&1 || true
vercel whoami 2>&1 || true
turso auth whoami 2>&1 || true

git remote -v
test -f .vercel/project.json && cat .vercel/project.json || echo "no .vercel/project.json"
test -f .env.local && echo ".env.local exists" || echo "no .env.local"
test -f "$HOME/.smile/deploy.env" && echo "~/.smile/deploy.env exists" || echo "no ~/.smile/deploy.env"
pnpm smile:check --json 2>&1 || true
```

Summarize what is already ready vs missing in a short checklist (3–6 lines) at
the start of your first reply, including any `pnpm smile:check` warnings or
errors that should be resolved before launching to real participants.

---

## Phase 2 — Interactive interview

Guide the user through the choices below in 2–3 short turns, skipping anything
already decided or inferred.

### Turn A — Stack (host and database)

1. **Hosting target:**
   - **Vercel** *(Recommended default)* — automatic per-branch codename URLs via
     `.github/workflows/deploy.yml`
   - **Netlify** (`NITRO_PRESET=netlify`)
   - **Cloudflare Pages** (`NITRO_PRESET=cloudflare-pages`)
   - **Self-hosted Node / Docker** (`NITRO_PRESET=node-server`)
2. **Database:**
   - **New Turso database** *(Recommended default — cleanest per-experiment exports)*
   - **Existing Turso database** *(run `turso db list` and let the user pick one)*
   - **Self-hosted libSQL (`sqld`)**
   - **Local SQLite file** *(single-instance self-hosted Node only)*

If any CLI required for the chosen stack is missing or not signed in, pause
here and give the exact install and login commands:

- GitHub CLI: `brew install gh` (or https://cli.github.com/) -> `gh auth login`
- Vercel CLI: `pnpm add -g vercel` -> `vercel login`
- Turso CLI: `brew install tursodatabase/tap/turso` (or https://docs.turso.tech/cli/installation) -> `turso auth login`
- Netlify CLI: `pnpm add -g netlify-cli` -> `netlify login`
- Cloudflare Wrangler: `pnpm add -g wrangler` -> `wrangler login`

Re-check auth once the user says they are logged in.

### Turn B — Scope, route access, and notifications

3. **Account / team scope** *(ask only if creating a repo or Vercel project)*:
   - Personal account vs GitHub organization / Vercel team (note that org/team
     shared secrets avoid re-entering `VERCEL_TOKEN` or `TURSO_*` per repo).
4. **Dev and presentation routes:**
   - **Production `/dev/`:** excluded from the build by default (404,
     recommended). Ask only if they need to change this.
   - **Preview `/dev/`:** disabled (default) or password-protected
     (`SMILE_DEV_TOOLS=include` + bcrypt-hashed `SMILE_DEV_PASSWORD`)?
   - **`/presentation/`:** disabled (default), password-protected, or open?
5. **Deploy notifications** *(Vercel + GitHub Actions path)*:
   - GitHub Actions run summary only *(default, no setup)*, Slack webhook, or
     Email (SMTP)?

### Turn C — Confirm the plan before executing

Present a compact summary of the exact actions you are about to run (names of
any DB, repo, Vercel project, env vars, and GitHub secrets — never values) and
ask the user to confirm before running mutating commands.

---

## Phase 3A — Execute: GitHub + Vercel + Turso (default)

Skip any step already satisfied in Phase 1.

### 1. Turso database

```bash
turso db create <db-name>                     # if creating a new DB
turso db show <db-name> --url                 # -> libsql://<db-name>-<org>.turso.io
turso db tokens create <db-name>              # mint token (keep secret, never print)
```

Offer to verify Turso locally first: write `TURSO_DATABASE_URL` and
`TURSO_AUTH_TOKEN` into `.env.local` (gitignored), start `pnpm dev`, and check
the log for `[SMILE] Database initialized (Turso: ...)`. Remind the user they
can remove those lines from `.env.local` afterwards to return to local SQLite
(`.data/experiment.db`).

### 2. GitHub repository

If `git remote -v` has no `origin`:

```bash
gh repo create <owner>/<repo> --private --source . --remote origin --push
```

### 3. Link Vercel project

If `.vercel/project.json` does not exist, run `vercel link` (creates the project
without deploying and writes `orgId` and `projectId` to `.vercel/project.json`).
`vercel link` may append `VERCEL_OIDC_TOKEN` to `.env.local` and add `.vercel`
to `.gitignore` — both are expected.

### 4. Set Vercel environment variables

App secrets live in **Vercel** (not GitHub) — `.github/workflows/deploy.yml`
downloads them via `vercel pull`. Set for **both `production` and `preview`**
so `main` and every experiment branch reach the database:

```bash
printf '%s' "$TURSO_DATABASE_URL" | vercel env add TURSO_DATABASE_URL production
printf '%s' "$TURSO_DATABASE_URL" | vercel env add TURSO_DATABASE_URL preview
printf '%s' "$TURSO_AUTH_TOKEN"   | vercel env add TURSO_AUTH_TOKEN production
printf '%s' "$TURSO_AUTH_TOKEN"   | vercel env add TURSO_AUTH_TOKEN preview

# Recommended: dedicated signing secret independent of the Turso token
AUTH_SECRET=$(openssl rand -hex 32)
printf '%s' "$AUTH_SECRET" | vercel env add SMILE_AUTH_SECRET production
printf '%s' "$AUTH_SECRET" | vercel env add SMILE_AUTH_SECRET preview
unset AUTH_SECRET
```

If the user enabled Preview `/dev/`, hash the password with
`pnpm smile:hash-password` (never store plaintext when a hash works) and set:

```bash
printf '%s' "include" | vercel env add SMILE_DEV_TOOLS preview
printf '%s' "$HASHED_DEV_PASSWORD" | vercel env add SMILE_DEV_PASSWORD preview
```

Verify variable names and environments with `vercel env ls`.

### 5. Disable Vercel Deployment Protection

New Vercel projects — especially under a Vercel **Team** — enable **Vercel
Authentication** by default, which blocks participants with a Vercel login wall.

- If a `VERCEL_TOKEN` scoped to the project's team is available, disable it via
  the Vercel REST API:
  `PATCH https://api.vercel.com/v9/projects/<projectId>?teamId=<orgId>` with
  body `{"ssoProtection": null}`.
- Otherwise, pause and ask the user to open **Vercel -> Project -> Settings ->
  Deployment Protection -> Vercel Authentication -> Disabled -> Save**, and
  wait for confirmation.

### 6. Set GitHub Actions secrets

Check existing secrets first (`gh secret list -R <owner>/<repo>`).
`.github/workflows/deploy.yml` needs three GitHub Actions secrets (repo or org
level):

- `VERCEL_ORG_ID` (`orgId` from `.vercel/project.json`)
- `VERCEL_PROJECT_ID` (`projectId` from `.vercel/project.json`)
- `VERCEL_TOKEN` (created at https://vercel.com/account/tokens, scoped to the
  team that owns the project)

If `~/.smile/deploy.env` exists, `pnpm smile:setup-deploy` uploads
`VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`, and optional
`SLACK_WEBHOOK_URL` / `MAIL_*` secrets in one command. Otherwise set missing
secrets with `gh secret set <NAME> -R <owner>/<repo>` (let the user paste
sensitive tokens interactively rather than echoing them into chat).

### 7. Deploy and verify

Push a commit (or run `gh workflow run deploy.yml`) and watch the run:

```bash
gh run watch -R <owner>/<repo>
```

Read the codename URL (`https://<codename>.vercel.app`) from the run output and
verify before finishing:

1. **Public access (no login wall):** `curl -sI "https://<codename>.vercel.app"`
   returns HTTP `200` (not `401` or a redirect to `vercel.com/login`).
2. **Route protection:** on Production without `SMILE_DEV_TOOLS=include`,
   `curl -sI "https://<codename>.vercel.app/dev/"` returns `404`.
3. **Database initialized:** check `turso db shell <db-name> ".tables"` after
   hitting the site once (migrations run automatically on first request).

Report the final live codename URL, alternate URL, and verification results.

---

## Phase 3B — Execute: Alternative hosts and databases

`@nyuccl/smile-nuxt` is not locked to Vercel or Turso:

- **Hosting (Nitro presets):** Build with `NITRO_PRESET=<preset> pnpm build`
  (https://nitro.build/deploy). Only `.github/workflows/deploy.yml` is
  Vercel-specific (for `vercel alias set` codename URLs).
- **Database (`@libsql/client` + Drizzle):** `TURSO_DATABASE_URL` accepts:
  - Managed Turso: `libsql://<name>-<org>.turso.io` (+ `TURSO_AUTH_TOKEN`)
  - Self-hosted libSQL (`sqld`): `https://<host>` or `http://<host>:<port>` (+ optional `TURSO_AUTH_TOKEN`)
  - Local SQLite file (single-instance Node only): `file:/var/data/experiment.db`
  - Non-libSQL databases (Postgres, MySQL, Cloudflare D1) require replacing the
    Drizzle adapter in `@nyuccl/smile-nuxt` and are not supported out of the box.

Target-specific steps:

- **Netlify (`NITRO_PRESET=netlify`):**
  1. Add `netlify.toml` with `NITRO_PRESET = "netlify"`, build command
     `pnpm build`, and Nitro's Netlify output directory.
  2. Link the site (`netlify link` or `netlify init`) and set
     `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `SMILE_AUTH_SECRET`, and any
     `SMILE_DEV_*` vars via `netlify env:set`.
  3. Replace or disable `.github/workflows/deploy.yml` if using Netlify's own
     Git deploys.
- **Cloudflare Pages (`NITRO_PRESET=cloudflare-pages`):**
  1. Require a remote libSQL database (Turso or `sqld`; local SQLite files are
     not available on Cloudflare).
  2. Set runtime secrets via `wrangler pages secret put` and deploy with
     `NITRO_PRESET=cloudflare-pages pnpm build` + `wrangler pages deploy dist`.
- **Self-hosted Node / Docker (`NITRO_PRESET=node-server`):**
  1. Build with `NITRO_PRESET=node-server pnpm build`.
  2. Run `node .output/server/index.mjs` with `PORT`, `HOST`,
     `TURSO_DATABASE_URL`, `SMILE_AUTH_SECRET`, and any `SMILE_DEV_*` env vars.
  3. If using local SQLite (`file:/var/data/experiment.db`), store it on a
     persistent volume and run a single server process.

Verify every alternative target with a local `NITRO_PRESET=<preset> pnpm build`,
an anonymous HTTP check on the live URL, a test participant save to the
configured database, and a check that `/dev/` matches the chosen access policy.
