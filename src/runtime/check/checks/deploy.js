/**
 * Environment & deploy checks: secrets tracked in git, open dev access,
 * incomplete Turso database configuration, and uncommitted changes.
 */
import { registerCheck } from '../registry.js'

const SECRET_KEYS = [
  'TURSO_AUTH_TOKEN',
  'TURSO_DATABASE_URL',
  'SMILE_DEV_PASSWORD',
  'SMILE_PRESENTATION_PASSWORD',
  'SMILE_AUTH_SECRET',
]

const PLACEHOLDER_SECRET_RE = /your-db-name|your-turso-auth-token|your-secure-password|changeme|example/i

registerCheck({
  id: 'tracked-env-secrets',
  area: 'deploy',
  severity: 'error',
  summary: 'Secrets are present in a git-tracked .env file or .env.local is tracked by git.',
  explain: `Secrets such as TURSO_AUTH_TOKEN, TURSO_DATABASE_URL, SMILE_DEV_PASSWORD, and
SMILE_AUTH_SECRET must never be committed to git. Store local secrets in .env.local (gitignored)
and production secrets in your hosting provider's environment variable settings (e.g. Vercel).`,
  run(ctx) {
    const findings = []

    if (ctx.git.isRepo) {
      for (const localFile of ['.env.local', '.env.production.local']) {
        if (ctx.git.trackedFiles.has(localFile)) {
          findings.push({
            file: localFile,
            message: `${localFile} is tracked by git and may contain secrets`,
            fix: `Run \`git rm --cached ${localFile}\`, ensure it is in .gitignore, and rotate any exposed credentials.`,
          })
        }
      }
    }

    for (const envName of ['.env', '.env.production']) {
      const entry = ctx.env.files[envName]
      if (!entry?.exists) continue
      // Only treat as git-tracked if not a git repo (conservative) or explicitly tracked
      const isTracked = !ctx.git.isRepo || ctx.git.trackedFiles.has(envName)
      if (!isTracked) continue
      for (const key of SECRET_KEYS) {
        const val = entry.values[key]
        if (val && val.trim().length > 0) {
          findings.push({
            file: envName,
            message: `secret variable ${key} is set in tracked file ${envName}`,
            fix: `Remove ${key} from ${envName}, put it in .env.local (local) or Vercel Environment Variables (deployed), and rotate the secret if already pushed.`,
          })
        }
      }
    }

    return findings
  },
})

registerCheck({
  id: 'dev-tools-open-access',
  area: 'deploy',
  severity: 'warn',
  summary: 'SMILE_DEV_ACCESS or SMILE_PRESENTATION_ACCESS is set to "open" (unauthenticated).',
  explain: `Setting SMILE_DEV_ACCESS=open allows anyone on the internet to access /dev/ and
view or export participant data when SMILE_DEV_TOOLS=include is set. Always use password
protection (SMILE_DEV_ACCESS=password with SMILE_DEV_PASSWORD) or keep dev tools excluded
from production builds.`,
  run(ctx) {
    const findings = []
    const devAccess = (ctx.processEnv.SMILE_DEV_ACCESS || ctx.env.merged.SMILE_DEV_ACCESS || '').trim().toLowerCase()
    const presAccess = (ctx.processEnv.SMILE_PRESENTATION_ACCESS || ctx.env.merged.SMILE_PRESENTATION_ACCESS || '').trim().toLowerCase()

    if (devAccess === 'open') {
      findings.push({
        file: ctx.env.sources.SMILE_DEV_ACCESS || 'environment',
        severity: 'error',
        message: 'SMILE_DEV_ACCESS=open exposes /dev/ and participant data without a password',
        fix: 'Set SMILE_DEV_ACCESS=password with SMILE_DEV_PASSWORD, or leave SMILE_DEV_TOOLS unset in production.',
      })
    }

    if (presAccess === 'open') {
      findings.push({
        file: ctx.env.sources.SMILE_PRESENTATION_ACCESS || 'environment',
        severity: 'info',
        message: 'SMILE_PRESENTATION_ACCESS=open makes /presentation/ publicly reachable without a password',
        fix: 'Keep as-is if public slides are intended, or set SMILE_PRESENTATION_ACCESS=password.',
      })
    }

    return findings
  },
})

registerCheck({
  id: 'turso-incomplete-config',
  area: 'deploy',
  severity: 'warn',
  summary: 'Turso database URL and auth token are mismatched or still contain template placeholders.',
  explain: `Remote Turso libSQL connections require both TURSO_DATABASE_URL (libsql://...) and
TURSO_AUTH_TOKEN. Setting only one of them or leaving example placeholders causes database
connection failures at runtime.`,
  run(ctx) {
    const findings = []
    const url = (ctx.processEnv.TURSO_DATABASE_URL || ctx.env.merged.TURSO_DATABASE_URL || '').trim()
    const token = (ctx.processEnv.TURSO_AUTH_TOKEN || ctx.env.merged.TURSO_AUTH_TOKEN || '').trim()
    const src = ctx.env.sources.TURSO_DATABASE_URL || ctx.env.sources.TURSO_AUTH_TOKEN || 'environment'

    if (!url && !token) return findings

    if (url && !token && /^libsql:\/\//i.test(url)) {
      findings.push({
        file: src,
        message: 'TURSO_DATABASE_URL is set but TURSO_AUTH_TOKEN is missing',
        fix: 'Set TURSO_AUTH_TOKEN alongside TURSO_DATABASE_URL (e.g. via `turso db tokens create <db>`).',
      })
    }
    if (token && !url) {
      findings.push({
        file: src,
        message: 'TURSO_AUTH_TOKEN is set but TURSO_DATABASE_URL is missing',
        fix: 'Set TURSO_DATABASE_URL alongside TURSO_AUTH_TOKEN.',
      })
    }
    if (url && PLACEHOLDER_SECRET_RE.test(url)) {
      findings.push({
        file: src,
        message: `TURSO_DATABASE_URL looks like a placeholder ("${url}")`,
        fix: 'Replace TURSO_DATABASE_URL with your real Turso database URL.',
      })
    }
    if (token && PLACEHOLDER_SECRET_RE.test(token)) {
      findings.push({
        file: src,
        message: 'TURSO_AUTH_TOKEN looks like a template placeholder',
        fix: 'Replace TURSO_AUTH_TOKEN with a token from `turso db tokens create`.',
      })
    }

    return findings
  },
})

registerCheck({
  id: 'git-uncommitted-changes',
  area: 'deploy',
  severity: 'info',
  summary: 'Git working tree has uncommitted changes.',
  explain: `SMILE records the current git commit hash in every participant record so you can match
data back to the exact code version that collected it. Deploying with uncommitted local edits means
the recorded commit hash will not match the running experiment.`,
  run(ctx) {
    if (!ctx.git.isRepo || ctx.git.statusLines.length === 0) return []
    const count = ctx.git.statusLines.length
    return [{
      message: `git working tree has ${count} uncommitted ${count === 1 ? 'change' : 'changes'}`,
      fix: 'Commit your changes before deploying so recorded git hashes match the deployed code.',
    }]
  },
})
