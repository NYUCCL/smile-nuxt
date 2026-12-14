---
description: "Create a new SMILE experiment by pasting a prompt into your coding agent or with pnpm create @nyuccl/smile-nuxt, start the dev server, try the developer, presentation and participant modes, and make a first edit."
---

# Quick Start

This page gets a basic <SmileText/> starter project running on your own
computer. Start here if you are exploring for the first time or starting a new
project.

## Give it to your coding agent

If you use a coding agent (Claude Code, Cursor, Codex and so on), the quickest
way is to paste this into it. Change `my-experiment` to the name you want.

```text
Set up a new SMILE experiment for me in a folder called my-experiment.

1. Check that Node.js is 24.13 or newer (node -v) and that pnpm 10 or newer is
   installed (pnpm -v). If either is missing or too old, tell me how to
   install it and stop.
2. Run: pnpm create @nyuccl/smile-nuxt my-experiment --install --git
3. In my-experiment, read AGENTS.md. It says where SMILE's documentation is
   (in node_modules, for the installed version) and how the project is laid
   out. Use those docs instead of guessing at SMILE's API.
4. Start the dev server with pnpm dev and tell me the address it prints.
5. Tell me in a few lines what is in design.js and which files I would edit
   first to build my own task.
```

The project the agent creates has an `AGENTS.md` and a copy of these docs for
the exact version installed, so the agent can keep helping you build the
experiment afterwards. Skip to [the three modes](#explore-the-three-modes) once
the dev server is running.

## Or run the commands yourself

:::: details Prerequisites, and the two commands

**Prerequisites**

Before you start, install:

- **Node.js 24.13 or newer.** <SmileText/> requires Node ≥ 24.13 — older
  versions will fail to install or build. Check your version with `node -v`,
  and download a current release from [nodejs.org](https://nodejs.org/) (pick
  the LTS line that is 24 or higher).
- **pnpm** (the package manager <SmileText/> recommends). Install with:
  ```bash
  npm install -g pnpm
  ```
  Check with `pnpm -v` — you want pnpm 10 or newer.

**1. Create the project**

Use your preferred package manager's `create` command:

::: code-group

```sh [pnpm]
pnpm create @nyuccl/smile-nuxt my-experiment
```

```sh [npm]
npm create @nyuccl/smile-nuxt my-experiment
```

```sh [yarn]
yarn create @nyuccl/smile-nuxt my-experiment
```

```sh [bun]
bun create @nyuccl/smile-nuxt my-experiment
```

:::

Replace `my-experiment` with whatever you want to call your project. The CLI
will ask whether to install dependencies and whether to initialize a git
repository — say yes to both. It will install
[`@nyuccl/smile-nuxt`](https://www.npmjs.com/package/@nyuccl/smile-nuxt) and
everything else the starter needs, and leave you with a fresh git repo
containing the initial scaffold.

**2. Start the dev server**

```sh
cd my-experiment
```

::: code-group

```sh [pnpm]
pnpm dev
```

```sh [npm]
npm run dev
```

```sh [yarn]
yarn dev
```

```sh [bun]
bun dev
```

:::

::::

## What you should see

You should see Nuxt boot up and log a URL — usually
`http://localhost:3000`. Open it in your browser and
you should see the welcome page of a working experiment. (The first load can be
slow as it pre-bundles dependencies.)

On first run, <SmileText/> creates a local SQLite database at
`.data/experiment.db` and runs migrations against it. Participant records,
trial data, and route history will be written there as you walk through the
experiment.

## Explore the three modes

The same dev server exposes three views of your experiment:

| URL                                   | What it is                                                           |
| ------------------------------------- | -------------------------------------------------------------------- |
| `http://localhost:3000/`              | The production experiment flow — what a participant would see.       |
| `http://localhost:3000/dev/`          | Dev mode with the sidebar, route jumper, autofill, and data console. |
| `http://localhost:3000/presentation/` | Presentation mode for screenshots, demos, and lab meetings.          |

In local development, the `/dev/` and `/presentation/` routes are open — no
password required. When you deploy to production/the cloud you and choose to
password protect or omit the functionality of those extra tools so they are not
inadvertently available to participants.

## Make your first edit

Open the project in your editor of choice. The two files you'll touch first:

- **`design.js`** — the experiment timeline. Add, remove, and reorder pages
  here.
- **`components/MyTaskView.vue`** — your custom task. Replace it with whatever
  experiment you're building.

Saving a file triggers a hot-reload — the browser updates without losing your
place in the experiment.

## Next steps

- Read [Key Concepts](/concepts) for the mental model behind <SmileText/>.
- Skim the [Developing](/coding/developing) guide for the dev-mode tools.
- Run `pnpm test:e2e` and read [Testing your experiment](/coding/testing) to
  keep your task's tests up to date as you build it.
- When you're ready to put your experiment online
  in a publicly available spot see [Cloud Hosting](/recruit/deploying).
