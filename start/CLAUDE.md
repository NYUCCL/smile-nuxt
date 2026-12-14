@AGENTS.md

For questions about SMILE itself (its API, the timeline, data, deploying,
recruiting), use the `smile-docs` skill: it searches the docs installed with
the module.

To configure or troubleshoot a live cloud deployment (GitHub, Vercel, Turso, or
an alternative Nitro/libSQL host), use the `smile-deploy` skill: it checks what
CLIs are installed and signed in, guides the user through any missing setup,
runs the CLI commands, and verifies the live URL.

Before deploying or launching data collection, run `pnpm smile:check --json`
to catch template leftovers, unlayered vendor CSS, `Math.random()`, missing
assets, or misconfigured env vars.
