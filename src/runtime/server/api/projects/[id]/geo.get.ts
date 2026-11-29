import { eq, sql } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'h3'
import { participants, privateData } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'
import { isPublicIp, type BarItem, type GeoPoint } from '../../../utils/dashboard-stats'
import { getCachedIpGeo, resolvePublicIps } from '../../../utils/ip-geo'

function toBars(map: Map<string, number>, limit = 12): BarItem[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, value]) => ({ label, value }))
}

/**
 * GET /api/projects/:id/geo
 * Resolves unique public IPs from `private_data.browserFingerprint.ip` into
 * aggregated geographic clusters, country/city bar counts, and duplicate-IP
 * counts (never returning raw IP addresses). Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const rows = await db
    .select({
      ip: sql<string | null>`json_extract(${privateData.data}, '$.browserFingerprint.ip')`,
    })
    .from(privateData)
    .innerJoin(participants, eq(privateData.participantId, participants.id))
    .where(eq(participants.projectId, projectId!))
    .all()

  const ipCounts = new Map<string, number>()
  for (const row of rows) {
    const ip = typeof row.ip === 'string' ? row.ip.trim() : ''
    if (isPublicIp(ip)) {
      ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1)
    }
  }

  const uniqueIps = ipCounts.size
  let duplicateIps = 0
  for (const n of ipCounts.values()) {
    if (n > 1) duplicateIps += 1
  }

  if (uniqueIps === 0) {
    return { source: 'none' as const, uniqueIps: 0, duplicateIps: 0, points: [] as GeoPoint[], countries: [] as BarItem[], cities: [] as BarItem[] }
  }

  await resolvePublicIps([...ipCounts.keys()])

  const countryCounts = new Map<string, number>()
  const cityCounts = new Map<string, number>()
  const pointMap = new Map<string, GeoPoint>()

  for (const [ip, count] of ipCounts.entries()) {
    const geo = getCachedIpGeo(ip)
    if (!geo) continue
    if (geo.country) countryCounts.set(geo.country, (countryCounts.get(geo.country) || 0) + count)
    const placeLabel = [geo.city, geo.regionName, geo.country].filter(Boolean).join(', ')
    if (placeLabel) {
      cityCounts.set(placeLabel, (cityCounts.get(placeLabel) || 0) + count)
    }
    const bucketKey = `${geo.lat.toFixed(2)},${geo.lon.toFixed(2)}`
    const existing = pointMap.get(bucketKey)
    if (existing) {
      existing.count += count
    }
    else {
      pointMap.set(bucketKey, {
        lat: geo.lat,
        lon: geo.lon,
        label: placeLabel || geo.country,
        country: geo.country,
        countryCode: geo.countryCode,
        regionName: geo.regionName,
        city: geo.city,
        count,
      })
    }
  }

  const points = [...pointMap.values()].sort((a, b) => b.count - a.count)
  return {
    source: points.length > 0 ? 'ip' as const : 'none' as const,
    uniqueIps,
    duplicateIps,
    points,
    countries: toBars(countryCounts),
    cities: toBars(cityCounts, 10),
  }
})
