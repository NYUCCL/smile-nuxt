/**
 * Assets checks: missing files referenced in code/preload, oversized static
 * media in public/, and large media referenced in views without route preloading.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'
import { parseDesignRoutes } from './timeline.js'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff', '.svg'])
const MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.ogg', '.mp3', '.wav', '.m4a', '.flac'])

const MAX_IMAGE_BYTES = 500 * 1024 // 500 kB
const MAX_MEDIA_BYTES = 5 * 1024 * 1024 // 5 MB
const PRELOAD_RECOMMEND_BYTES = 250 * 1024 // 250 kB

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} kB`
}

function publicAssetExists(ctx, relPath) {
  const clean = relPath.replace(/^\/+/, '')
  if (!clean) return true
  if (existsSync(join(ctx.projectDir, 'public', clean))) return true
  if (clean.startsWith('_smile/')) {
    const inner = clean.slice('_smile/'.length)
    if (existsSync(join(ctx.runtimeDir, 'public', inner))) return true
  }
  return false
}

registerCheck({
  id: 'missing-public-asset',
  area: 'assets',
  severity: 'warn',
  summary: 'Asset path referenced in config, design.js preload, or api.asset() is missing from public/.',
  explain: `Files referenced via brandLogoFn, design.js \`preload: [...]\`, or \`api.asset('...')\`
are served from the project's public/ directory. A typo or missing file results in broken images,
missing stimuli, or preload errors for participants.`,
  run(ctx) {
    const findings = []
    const seen = new Set()

    const reportMissing = (assetPath, file, line) => {
      const key = `${file}:${assetPath}`
      if (seen.has(key)) return
      seen.add(key)
      findings.push({
        file,
        ...(line ? { line } : {}),
        message: `referenced asset "${assetPath}" does not exist under public/`,
        fix: `Add public/${assetPath.replace(/^\/+/, '')} or fix the path reference.`,
      })
    }

    // 1. brandLogoFn in .env or design.js
    const cleanDesign = ctx.designText ? stripJsComments(ctx.designText) : null
    const designLogo = cleanDesign?.match(/setRuntimeConfig\(\s*['"]brandLogoFn['"]\s*,\s*['"]([^'"]+)['"]\s*\)/)
    const logoFn = designLogo?.[1] || ctx.env.merged.VITE_BRAND_LOGO_FN
    if (logoFn && !/^https?:\/\//i.test(logoFn) && !publicAssetExists(ctx, logoFn)) {
      const file = designLogo ? 'design.js' : (ctx.env.sources.VITE_BRAND_LOGO_FN || '.env')
      reportMissing(logoFn, file, designLogo ? lineAt(cleanDesign, designLogo.index) : undefined)
    }

    // 2. Non-glob preload strings in design.js
    if (cleanDesign) {
      for (const m of cleanDesign.matchAll(/\bpreload\s*:\s*\[([^\]]*)\]/g)) {
        const list = m[1]
        for (const item of list.matchAll(/['"]([^'"]+)['"]/g)) {
          const entry = item[1]
          if (entry.includes('*') || /^https?:\/\//i.test(entry)) continue
          if (!publicAssetExists(ctx, entry)) {
            reportMissing(entry, 'design.js', lineAt(cleanDesign, m.index + item.index))
          }
        }
      }
    }

    // 3. Static string calls to api.asset('...') or api.getPublicUrl('...')
    for (const file of ctx.codeFiles) {
      if (!file.content) continue
      const clean = stripJsComments(file.content)
      for (const m of clean.matchAll(/\bapi\.(?:asset|getPublicUrl)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const entry = m[1]
        if (entry.includes('${') || /^https?:\/\//i.test(entry)) continue
        if (!publicAssetExists(ctx, entry)) {
          reportMissing(entry, file.relPath, lineAt(clean, m.index))
        }
      }
    }

    return findings
  },
})

registerCheck({
  id: 'large-public-asset',
  area: 'assets',
  severity: 'warn',
  summary: 'Large image (> 500 kB) or audio/video file (> 5 MB) in public/ may slow participant loading.',
  explain: `Large uncompressed images and videos increase page load times and can stall trials for
participants on slower connections. Resize images to their display dimensions (2x for retina) and
compress them (WebP, JPEG, or compressed PNG/MP4).`,
  run(ctx) {
    const findings = []
    for (const f of ctx.publicFiles) {
      if (IMAGE_EXTS.has(f.ext) && f.size > MAX_IMAGE_BYTES) {
        findings.push({
          file: `public/${f.relPath}`,
          message: `image is ${formatSize(f.size)} (over ${formatSize(MAX_IMAGE_BYTES)})`,
          fix: 'Resize to display dimensions and compress (e.g. WebP or optimized PNG/JPEG).',
        })
      }
      else if (MEDIA_EXTS.has(f.ext) && f.size > MAX_MEDIA_BYTES) {
        findings.push({
          file: `public/${f.relPath}`,
          message: `media file is ${formatSize(f.size)} (over ${formatSize(MAX_MEDIA_BYTES)})`,
          fix: 'Re-encode at a lower bitrate or shorter duration for web delivery.',
        })
      }
    }
    return findings
  },
})

registerCheck({
  id: 'unpreloaded-large-media',
  area: 'assets',
  severity: 'info',
  summary: 'Large media file (> 250 kB) in public/ is referenced by a view without a preload entry in design.js.',
  explain: `SMILE supports per-route preloading via \`preload: ['stimuli/...']\` in design.js so
images, audio, and videos are downloaded before a trial view renders. Large assets referenced
without preloading can cause visible flicker or timing jitter on the first trial.`,
  run(ctx) {
    if (!ctx.designText || ctx.publicFiles.length === 0) return []
    const largeFiles = ctx.publicFiles.filter(f => (IMAGE_EXTS.has(f.ext) || MEDIA_EXTS.has(f.ext)) && f.size > PRELOAD_RECOMMEND_BYTES)
    if (largeFiles.length === 0) return []

    // Collect all preload patterns declared in design.js
    const cleanDesign = stripJsComments(ctx.designText)
    const preloadPatterns = []
    for (const m of cleanDesign.matchAll(/\bpreload\s*:\s*\[([^\]]*)\]/g)) {
      for (const item of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
        preloadPatterns.push(item[1].replace(/^\/+/, ''))
      }
    }

    const matchesPreload = rel => preloadPatterns.some((pat) => {
      if (pat === rel) return true
      if (!pat.includes('*')) return false
      const re = new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
      return re.test(rel)
    })

    // Check if any route already covers the file or if a component references it
    const routes = parseDesignRoutes(ctx.designText)
    const findings = []
    for (const asset of largeFiles) {
      if (matchesPreload(asset.relPath)) continue
      // Skip branding logos/ad images handled by welcome screen
      if (asset.relPath === 'universitylogo.png' || asset.relPath === 'helpus.svg' || asset.relPath === 'helpus.png') continue
      const referencingFile = ctx.codeFiles.find(cf => cf.relPath !== 'design.js' && cf.content.includes(asset.relPath))
      if (referencingFile && routes.length > 0) {
        findings.push({
          file: referencingFile.relPath,
          message: `references public/${asset.relPath} (${formatSize(asset.size)}) without a matching \`preload\` entry in design.js`,
          fix: `Add \`preload: ['${asset.relPath}']\` to the route in design.js so it loads before the view starts.`,
        })
      }
    }
    return findings
  },
})
