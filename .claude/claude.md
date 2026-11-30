# Project Notes

## Tooling
- This project uses **pnpm**, not npm. Use `pnpm` for all commands (e.g., `pnpm lint`, `pnpm test`, `pnpm dev`).
- Use `pnpm exec` instead of `npx` to avoid npm warnings about pnpm-specific `.npmrc` settings.

## Releasing
- `pnpm release` (module) and the CLI's own release are run by Todd (npm login). Don't publish or move dist-tags yourself; give him the command.
- **The CLI's template follows npm's `latest` tag.** `create-smile-nuxt` downloads `start/` from git tag `v<latest version of @nyuccl/smile-nuxt>`. `pnpm release` publishes with `--tag beta` and then moves `latest` to the same version (`scripts/tag-latest.js`). If you ever publish by hand, do the same (`pnpm dist-tag add @nyuccl/smile-nuxt@<version> latest`): if `latest` lags, new projects get an old template with a newer module.
- After a release, run `pnpm test:starter --published <version>` (the release prints it): it scaffolds exactly what a new user gets and runs its e2e suite.
- Template (`start/`) changes reach new users only with the next module release. The CLI needs its own release only when `create-smile-nuxt/` code changes. When both change, release the module first (it creates the tag).
