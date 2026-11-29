import { createHash } from 'node:crypto'
import { TIMEZONE_COORDS, isPublicIp } from './dashboard-stats'

export interface IpGeoRecord {
  country: string
  countryCode: string
  regionName: string
  city: string
  lat: number
  lon: number
  timezone: string
  isp: string
  org: string
}

export interface ParticipantGeolocation {
  source: 'ip' | 'timezone'
  country: string
  countryCode: string
  regionName?: string
  city?: string
  lat: number
  lon: number
  timezone?: string
  isp?: string
  org?: string
}

const ipGeoCache = new Map<string, IpGeoRecord | null>()

/**
 * Returns a short, non-reversible SHA-256 hex digest of an IP address so the
 * dashboard can display duplicate-IP indicators without exposing the raw IP.
 */
export function hashIp(ip: string): string {
  return createHash('sha256').update(ip.trim()).digest('hex')
}

export function getCachedIpGeo(ip: string): IpGeoRecord | null | undefined {
  return ipGeoCache.get(ip)
}

/**
 * Resolves up to 100 uncached public IPs in a single batch request with a
 * short timeout so offline or rate-limited environments fail gracefully.
 */
export async function resolvePublicIps(ips: string[]): Promise<void> {
  const missing = ips.filter(ip => isPublicIp(ip) && !ipGeoCache.has(ip)).slice(0, 100)
  if (missing.length === 0) return

  try {
    const res = await fetch(
      'http://ip-api.com/batch?fields=status,query,country,countryCode,regionName,city,lat,lon,timezone,isp,org',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(missing.map(query => ({ query }))),
        signal: AbortSignal.timeout(2500),
      },
    )
    if (!res.ok) return
    const items = await res.json()
    if (!Array.isArray(items)) return
    for (const item of items) {
      if (typeof item?.query !== 'string') continue
      if (item.status === 'success' && typeof item.lat === 'number' && typeof item.lon === 'number') {
        ipGeoCache.set(item.query, {
          country: String(item.country || ''),
          countryCode: String(item.countryCode || ''),
          regionName: String(item.regionName || ''),
          city: String(item.city || ''),
          lat: item.lat,
          lon: item.lon,
          timezone: String(item.timezone || ''),
          isp: String(item.isp || ''),
          org: String(item.org || ''),
        })
      }
      else {
        ipGeoCache.set(item.query, null)
      }
    }
  }
  catch {
    // Offline or timed out — leave uncached so a later refresh can retry
  }
}

/**
 * Resolves a single participant's geolocation from their public IP (cached via
 * ip-api.com), falling back to an approximate coordinate lookup from their
 * recorded IANA timezone when offline or when no public IP is available.
 */
export async function resolveParticipantGeolocation(
  ip: unknown,
  timezone: unknown,
): Promise<ParticipantGeolocation | null> {
  const cleanIp = typeof ip === 'string' ? ip.trim() : ''
  if (isPublicIp(cleanIp)) {
    await resolvePublicIps([cleanIp])
    const geo = ipGeoCache.get(cleanIp)
    if (geo) {
      return {
        source: 'ip',
        country: geo.country,
        countryCode: geo.countryCode,
        regionName: geo.regionName || undefined,
        city: geo.city || undefined,
        lat: geo.lat,
        lon: geo.lon,
        timezone: geo.timezone || undefined,
        isp: geo.isp || undefined,
        org: geo.org || undefined,
      }
    }
  }

  const tz = typeof timezone === 'string' ? timezone.trim() : ''
  const coords = tz ? TIMEZONE_COORDS[tz] : undefined
  if (coords) {
    return {
      source: 'timezone',
      country: coords[2],
      countryCode: coords[3],
      lat: coords[0],
      lon: coords[1],
      timezone: tz,
    }
  }

  return null
}
