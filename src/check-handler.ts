/**
 * GET /_smile/checks: runs SMILE's static project checks for the dev tools'
 * Checks view (#65).
 *
 * Dev server only: registered via addDevServerHandler() when nuxt.options.dev
 * is true, so it runs in the Nuxt process and is never part of a build.
 * Read-only, host-gated via isAllowedHost(), and never returns secret values.
 */
import { isAllowedHost, type DevConfigRequest } from './devconfig/handler'
import { runChecks } from './runtime/check/index.js'

export const DEV_CHECKS_ROUTE = '/_smile/checks'

export interface DevChecksOptions {
  projectDir: string
  envDir: string
  runtimeDir: string
  ignore?: Record<string, string>
}

/**
 * Pure request handler for `/_smile/checks`, separated for unit testing.
 */
export function handleDevChecks(
  req: DevConfigRequest,
  opts: () => DevChecksOptions,
  allowedHosts?: string[] | true,
): { status: number, body: unknown } {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return { status: 405, body: { error: 'Read-only: only GET is supported.' } }
  }
  if (!isAllowedHost(req.host, allowedHosts)) {
    return { status: 403, body: { error: 'Open the dev tools at localhost (or a name in vite.server.allowedHosts) to run project checks.' } }
  }
  try {
    const report = runChecks(opts())
    return {
      status: 200,
      body: {
        counts: report.counts,
        checksRun: report.checksRun,
        areas: report.areas,
        findings: report.findings,
        ignored: report.ignored,
      },
    }
  }
  catch {
    return { status: 500, body: { error: 'Could not run project checks.' } }
  }
}

interface PortableEvent {
  req: Request
  res: { status: number, headers: Headers }
}

/** Nuxt portable server handler for `addDevServerHandler()`. */
export function createDevChecksHandler(opts: () => DevChecksOptions, allowedHosts?: () => string[] | true | undefined) {
  return (event: PortableEvent) => {
    const { status, body } = handleDevChecks(
      { method: event.req.method, host: event.req.headers.get('host') },
      opts,
      allowedHosts?.(),
    )
    event.res.status = status
    event.res.headers.set('cache-control', 'no-store')
    return body
  }
}
