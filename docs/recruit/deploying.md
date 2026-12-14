---
description: "Deploying an experiment to the web with GitHub, Vercel, and Turso (or alternative Nitro/libSQL targets): CLI tools, agent-assisted setup via smile-deploy, route access controls, notifications, and per-branch experiment URLs."
---

# Cloud Hosting

To collect data from participants online, host your experiment at a public URL.
Local development needs none of this: if you are still building and testing
locally, [Quick Start](/quickstart) is enough. Come back here when you are
ready to deploy.

::: info What you get
With the default setup, every branch of your repository deploys as a separate
**experiment** to two stable URLs:

- a **codename** URL — e.g. `tiger-brave-castle.vercel.app`
- an explicit **owner-repo-branch** URL — e.g. `nyuccl-myexp-pilot.vercel.app`

Pushing to `main` creates a *production* deploy; pushing any other branch
creates a *preview* deploy. See [Branch = experiment](#branch-experiment).
:::

## How it fits together

The starter template wires three services together via
`.github/workflows/deploy.yml`:

| Service | Role |
| --- | --- |
| [**GitHub**](https://github.com) | Stores your code and runs the deploy workflow on every push |
| [**Vercel**](https://vercel.com) | Hosts the live site with automatic HTTPS |
| [**Turso**](https://turso.tech) | Managed libSQL database that stores participant data |

Database migrations run automatically on the first request to the deployed
server.

## One-time setup: install and sign in to the CLIs

GitHub, Vercel, and Turso all provide command-line tools. Install and sign in
once; every experiment reuses the same accounts and tools.

| Tool | Install | Sign in |
| --- | --- | --- |
| Node ≥24.13 | [nodejs.org](https://nodejs.org/) (or `nvm install 24`) | — |
| pnpm ≥10 | `npm install -g pnpm` | — |
| git | [git-scm.com](https://git-scm.com/) | — |
| GitHub CLI | [cli.github.com](https://cli.github.com/) (`brew install gh`) | `gh auth login` |
| Vercel CLI | `pnpm add -g vercel` | `vercel login` |
| Turso CLI | [docs.turso.tech/cli](https://docs.turso.tech/cli/installation) (`brew install tursodatabase/tap/turso`) | `turso auth login` |

Create free accounts on [GitHub](https://github.com),
[Vercel](https://vercel.com), and [Turso](https://turso.tech) before signing in
with the CLIs. If your lab shares projects, create a GitHub organization and a
Vercel team so labmates can share credentials.

## Recommended: let a coding agent configure the deploy

Every new <SmileText/> project ships with a `smile-deploy` skill
(`.claude/skills/smile-deploy/SKILL.md`, also referenced from `AGENTS.md`).
Rather than copying IDs and environment variables by hand, install the CLIs
above, start your coding agent in the project folder, and ask:

> "Set up cloud deployment for this experiment."

The agent runs an interactive setup dialog: it checks which CLIs are already
installed and signed in, asks a few short questions (hosting target, new vs
existing database, team scope, Preview `/dev/` access, and notifications),
confirms the plan, runs the CLI commands, pauses only when a manual login or
browser toggle is needed, and verifies that the live URL loads publicly. It can
also configure [alternative hosts and databases](#alternative-targets) through
the same dialog.

See [Leveraging agents](/agents) for supported agents and how to copy the skill
into an older project.

## Manual CLI setup (reference)

If you prefer to run the setup commands yourself from your project directory:

### 1. Create a Turso database

```sh
turso db create my-experiment
turso db show my-experiment --url      # libsql://my-experiment-<org>.turso.io
turso db tokens create my-experiment   # keep secret
```

To test against Turso locally, copy `.env.local.example` to `.env.local` and
set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, then run `pnpm dev` and
check that the startup log prints `Database initialized (Turso: ...)`.
Remove those lines from `.env.local` to return to `.data/experiment.db`.

### 2. Create the GitHub repo and link Vercel

```sh
gh repo create <owner>/my-experiment --private --source . --remote origin --push
vercel link    # writes orgId and projectId to .vercel/project.json without deploying
```

### 3. Set app environment variables in Vercel {#step-4-secrets}

Set these for **both Production and Preview** so `main` and every experiment
branch can reach the database:

```sh
vercel env add TURSO_DATABASE_URL production
vercel env add TURSO_DATABASE_URL preview
vercel env add TURSO_AUTH_TOKEN production
vercel env add TURSO_AUTH_TOKEN preview

# Recommended: dedicated signing secret (e.g. `openssl rand -hex 32`) so
# rotating TURSO_AUTH_TOKEN does not invalidate active participant sessions
vercel env add SMILE_AUTH_SECRET production
vercel env add SMILE_AUTH_SECRET preview

# Optional: enable /dev/ on Preview deploys only (hash password via `pnpm smile:hash-password`)
vercel env add SMILE_DEV_TOOLS preview       # value: include
vercel env add SMILE_DEV_PASSWORD preview
```

### 4. Disable Vercel Deployment Protection {#deployment-protection}

::: danger Do not skip this
New Vercel projects — especially under a Vercel **Team** — enable **Vercel
Authentication** by default. Your own browser is logged in so the site looks
normal to you, while participants see a Vercel login wall.
:::

In the Vercel dashboard: **Project → Settings → Deployment Protection →
Vercel Authentication → Disabled → Save** (or via the Vercel REST API:
`PATCH /v9/projects/<projectId>` with `{"ssoProtection": null}`). Verify by
opening the live URL in a private/incognito window.

### 5. Set the GitHub Actions secrets and deploy {#step-6-secrets}

App secrets (`TURSO_*`, `SMILE_*`) live in Vercel — `vercel pull` downloads
them during the deploy. Only the three `VERCEL_*` secrets go in GitHub
(`orgId` and `projectId` come from `.vercel/project.json`; create
`VERCEL_TOKEN` at [vercel.com/account/tokens](https://vercel.com/account/tokens),
scoped to the team that owns the project):

```sh
gh secret set VERCEL_ORG_ID     -R <owner>/my-experiment -b "<orgId>"
gh secret set VERCEL_PROJECT_ID -R <owner>/my-experiment -b "<projectId>"
gh secret set VERCEL_TOKEN      -R <owner>/my-experiment

git push
gh run watch -R <owner>/my-experiment
```

Open the printed `<codename>.vercel.app` URL in an incognito window — that
is the link to share with participants.

## Reusing deploy settings across experiments {#reuse-deploy-config}

- **GitHub organization + Vercel team (recommended for labs):** Set
  `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and optional notification secrets once as
  GitHub **organization** Actions secrets, and set shared `TURSO_*` / `SMILE_*`
  variables once as Vercel **team** shared environment variables. Each new repo
  then only needs `VERCEL_PROJECT_ID`.
- **Single user (no organization):** Save reusable values once in a local
  gitignored file at `~/.smile/deploy.env` (`VERCEL_TOKEN`, plus optional
  `SLACK_WEBHOOK_URL` / `MAIL_*`), then run `pnpm smile:setup-deploy` in each
  new repo after pushing it to GitHub. It links Vercel and uploads the GitHub
  secrets in one command.

## Getting notified of your deploy URL {#notifications}

The workflow reports each deploy's codename URL in three ways:

1. **GitHub run summary (always on):** Listed at the top of every deploy run
   under **GitHub repo → Actions**, including a `/api/qr` link.
2. **Slack (optional):** Create an
   [Incoming Webhook](https://api.slack.com/messaging/webhooks) and save its
   URL as the GitHub Actions secret `SLACK_WEBHOOK_URL`.
3. **Email (optional):** Set GitHub Actions secrets `MAIL_USERNAME`,
   `MAIL_PASSWORD` (e.g. a Gmail
   [app password](https://support.google.com/accounts/answer/185833)), and
   `MAIL_TO` (optionally `MAIL_SERVER` / `MAIL_PORT`; defaults are
   `smtp.gmail.com` / `465`).

::: tip Why not the Vercel GitHub app?
Vercel's GitHub integration only knows Vercel's generated URLs, not the
`<codename>.vercel.app` alias created by `.github/workflows/deploy.yml`, and
its automatic builds conflict with the workflow's per-branch deploys.
:::

## Dev & presentation route access {#dev-password}

Your site includes two non-participant routes:

- `/dev/` — developer bar, data console, route jumper, autofill, and the
  participant Data Dashboard (plus the API endpoints that read collected data).
- `/presentation/` — presentation mode for demos and screenshots.

### Including the dev tools in a deploy {#dev-tools-build}

**Production builds omit `/dev/` by default.** The route, its data endpoints,
and `/dev-login` are not compiled into the build, so they return 404 regardless
of access settings and participants download none of that code. To opt in for a
deploy environment (for example Preview branches only), set at build time:

| Variable | Purpose |
| --- | --- |
| `SMILE_DEV_TOOLS` | `include` to build `/dev/` into this deploy; `exclude` (default) leaves it out |

You can also set `smile: { devTools: true }` in `nuxt.config.ts` (the env var
takes precedence). Locally (`pnpm dev`) the dev tools are always included.
`/presentation/` is always built; its access setting alone controls it.

### Who can open them

Both routes default to **`disabled`** (HTTP 404) on a deployed site:

| Mode | Behavior on a deployed site | How to set |
| --- | --- | --- |
| `disabled` *(default)* | **404** | leave unset |
| `password` | Redirects to `/dev-login`; valid password sets a 7-day cookie | set the route's password (or `…_ACCESS = password`) |
| `open` | Public, no password | set `…_ACCESS = open` |

The two routes use separate passwords so sharing presentation mode does not
grant access to participant data:

| Variable | Purpose |
| --- | --- |
| `SMILE_DEV_ACCESS` | `disabled` \| `password` \| `open` for `/dev/` |
| `SMILE_DEV_PASSWORD` | password (plaintext or bcrypt hash from `pnpm smile:hash-password`) |
| `SMILE_PRESENTATION_ACCESS` | `disabled` \| `password` \| `open` for `/presentation/` |
| `SMILE_PRESENTATION_PASSWORD` | password for `/presentation/` |

Locally (`pnpm dev`), both routes are always open without a password.

## Branch = experiment {#branch-experiment}

<SmileText/> maps experimental iterations onto git: **one repository per
project, one branch per experiment.** Every branch deploys to its own pair of
URLs.

![branching nature of experiments](../images/branchingexps.svg)

```text
gureckis/                    <- GitHub owner
└── my_cool_project/         <- repository (one research project)
    ├── main                 <- production experiment
    ├── pilot                <- an experiment branch (preview deploy)
    ├── exp1
    └── exp2b
```

Start a new experiment branch by branching and pushing:

```sh
git switch -c pilot
git push -u origin pilot
```

Every push deploys **except** pushes that change only files under `docs/` and
pushes to branches named `analysis`, `models`, or `docs`. Edit the `on:` block
in `.github/workflows/deploy.yml` to change these rules.

The deterministic **codename** URL (e.g. `tiger-brave-castle.vercel.app`) gives
you a shareable link that does not expose your GitHub username, repository
name, or branch name.

## Alternative hosts and databases {#alternative-targets}

Vercel and Turso are the default path, not a hard requirement of
`@nyuccl/smile-nuxt`:

- **Any Nitro hosting preset:** Build with `NITRO_PRESET=<preset> pnpm build`
  (for example `netlify`, `cloudflare-pages`, or `node-server` for a
  self-hosted server or Docker container). Only `.github/workflows/deploy.yml`
  (which sets codename aliases via `vercel alias set`) is Vercel-specific.
- **Any libSQL or SQLite database:** The database layer uses `@libsql/client`
  and Drizzle, so `TURSO_DATABASE_URL` works with managed Turso (`libsql://`),
  a self-hosted `sqld` server (`https://` or `http://`), or a persistent local
  SQLite file on a single-instance Node server (`file:/var/data/experiment.db`).

If you want to deploy to Netlify, Cloudflare Pages, or your own server, install
that provider's CLI (if applicable) and ask your coding agent to configure it —
the `smile-deploy` skill includes instructions for alternative Nitro and libSQL
targets.

## Deploying a specific past commit

To deploy an older commit (for example, to share an exact version with a
reviewer) without changing the branch tip:

```sh
gh workflow run deploy.yml -f github_sha=<full-commit-sha>
```

## Debugging deployment issues

1. **Check the Actions tab.** Open **GitHub repo → Actions** (or run
   `gh run list` / `gh run view --log-failed`) and read the failing step's log.

   ![debugging github actions](../images/githubactions.png)

2. **Participants see a Vercel login screen:** Deployment Protection is still
   enabled — see [Disable Vercel Deployment Protection](#deployment-protection).
3. **"No Output Directory named dist":** Ensure `NITRO_PRESET=vercel` is set
   during the Vercel build (the starter's `deploy.yml` sets this).
4. **Site loads but does not save data:** Confirm `TURSO_DATABASE_URL` and
   `TURSO_AUTH_TOKEN` are set in Vercel for the environment being deployed
   (Production for `main`, **Preview** for other branches).
5. **Reproduce locally:** Run `pnpm build` and `pnpm preview`.

## Blocking web crawlers

Add `public/robots.txt` so search engines do not index your experiment:

```text
User-agent: *
Disallow: /
```

## Anonymous deployment

For double-blind review, set `VITE_ANONYMOUS_MODE = true` (in `.env`,
`.env.local`, or Vercel environment variables) to omit default lab branding,
and share the codename URL. See [Configuration](/coding/configuration).
