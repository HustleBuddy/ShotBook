import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, utimesSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { BrandDesign } from '@shotbook/shared'
import { buildGoogleFontsLinks } from './brand.ts'
import { escapeHtml } from './html.ts'

/** Confine output paths inside `baseDir` to prevent traversal outside project folders. */
export function confinePath(baseDir: string, childName: string): string {
  const baseResolved = resolve(baseDir)
  const targetResolved = resolve(baseResolved, childName)
  const prefix = baseResolved.endsWith(sep) ? baseResolved : `${baseResolved}${sep}`
  if (targetResolved !== baseResolved && !targetResolved.startsWith(prefix)) {
    throw new Error(`Path "${childName}" escapes base directory "${baseResolved}".`)
  }
  return targetResolved
}

export function copyIfChanged(srcPath: string, dstPath: string): void {
  mkdirSync(dirname(dstPath), { recursive: true })
  const srcStat = statSync(srcPath)
  if (existsSync(dstPath)) {
    const dstStat = statSync(dstPath)
    if (
      srcStat.size === dstStat.size &&
      Math.floor(srcStat.mtimeMs) === Math.floor(dstStat.mtimeMs)
    ) {
      return
    }
  }
  copyFileSync(srcPath, dstPath)
  try {
    utimesSync(dstPath, srcStat.atime, srcStat.mtime)
  } catch {
    // Ignore timestamp preservation failure on restricted filesystems
  }
}

/** Stage an existing file inside `project/media/` so HyperFrames never sees `../` escapes. */
export function stageMediaFile(
  absSrcPath: string,
  projectDir: string,
  mediaDir: string,
  fallbackSubdir: string,
): string {
  const projectResolved = resolve(projectDir)
  const srcResolved = resolve(absSrcPath)
  const relFromProject = relative(projectResolved, srcResolved)
  const insideProject =
    relFromProject.length > 0 && !relFromProject.startsWith('..') && !isAbsolute(relFromProject)

  const stagedPath = insideProject
    ? confinePath(mediaDir, relFromProject)
    : confinePath(join(mediaDir, fallbackSubdir), basename(srcResolved))

  if (existsSync(srcResolved)) {
    copyIfChanged(srcResolved, stagedPath)
  }
  return stagedPath
}

/** Find the file behind a scene's `src`, in the project or the sibling `../assets/` folder. */
export function findMediaFile(projectDir: string, rawSrc: string): string | undefined {
  const normalized = rawSrc.trim().replaceAll('\\', '/')
  if (!normalized || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized) || normalized.startsWith('//')) {
    return undefined
  }
  const root = resolve(projectDir)
  const file = normalized.startsWith('../assets/')
    ? resolve(dirname(root), 'assets', normalized.slice('../assets/'.length))
    : resolve(root, normalized)
  return existsSync(file) ? file : undefined
}

/** Validate media `src` as a safe relative project (or sibling `../assets/`) path and stage inside `project/media/`. */
export function resolveSceneMediaSrc(
  rawSrc: string | undefined,
  projectDir: string,
  htmlSubdir: string,
  mediaDir = join(resolve(projectDir), 'project', 'media'),
): string {
  if (!rawSrc || rawSrc.trim().length === 0) return ''
  const trimmed = rawSrc.trim()
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith('//')) {
    throw new Error(
      `Unsafe media URL scheme in "${trimmed}". Use a local relative asset path inside the project folder.`,
    )
  }
  if (isAbsolute(trimmed)) {
    throw new Error(
      `Absolute media path "${trimmed}" is not allowed in scenes. Use a relative path inside the project.`,
    )
  }
  if (/\.svg(?:$|\?)/i.test(trimmed)) {
    throw new Error(
      `SVG media "${trimmed}" is disallowed in scene media tags; use PNG, JPG, WebP, or MP4.`,
    )
  }

  const projectResolved = resolve(projectDir)
  const normalizedSlashes = trimmed.replaceAll('\\', '/')
  if (normalizedSlashes.startsWith('../assets/')) {
    const parentAssetsRoot = resolve(dirname(projectResolved), 'assets')
    const relInsideAssets = normalizedSlashes.slice('../assets/'.length)
    const absShared = confinePath(parentAssetsRoot, relInsideAssets)
    const stagedDest = confinePath(join(mediaDir, 'shared-assets'), relInsideAssets)
    if (existsSync(absShared)) {
      copyIfChanged(absShared, stagedDest)
    }
    return relative(htmlSubdir, stagedDest).replaceAll('\\', '/')
  }

  const absAsset = confinePath(projectDir, trimmed)
  const relFromProject = relative(projectResolved, absAsset)
  const stagedDest = confinePath(mediaDir, relFromProject)
  if (existsSync(absAsset)) {
    copyIfChanged(absAsset, stagedDest)
  }
  return relative(htmlSubdir, stagedDest).replaceAll('\\', '/')
}

const LOCAL_FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf'])

export function buildBrandFontHead(
  brand: BrandDesign,
  projectDir: string,
  htmlSubdir: string,
  mediaDir: string,
): { linkTags: string; fontFacesCss: string } {
  const linkTags = buildGoogleFontsLinks(brand)
  const fontDirs = [
    join(resolve(projectDir), 'brand', 'fonts'),
    join(dirname(resolve(projectDir)), 'brand', 'fonts'),
  ]
  const fontDir = fontDirs.find((d) => existsSync(d))
  if (!fontDir) return { linkTags, fontFacesCss: '' }

  const primaryDisplay =
    brand.fonts.display
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') || 'BrandDisplay'
  const faces: string[] = []
  for (const entry of readdirSync(fontDir).sort()) {
    const ext = extname(entry).toLowerCase()
    if (!LOCAL_FONT_EXTS.has(ext)) continue
    const absFont = join(fontDir, entry)
    const staged = confinePath(join(mediaDir, 'fonts'), entry)
    copyIfChanged(absFont, staged)
    const relUrl = relative(htmlSubdir, staged).replaceAll('\\', '/')
    const format =
      ext === '.woff2'
        ? 'woff2'
        : ext === '.woff'
          ? 'woff'
          : ext === '.otf'
            ? 'opentype'
            : 'truetype'
    const stem = entry.slice(0, -ext.length)
    const family =
      stem.replace(/[-_](?:regular|medium|semibold|bold|extrabold|\d{3})$/i, '') || primaryDisplay
    const weight = /extrabold|800/i.test(stem)
      ? 800
      : /bold|700/i.test(stem)
        ? 700
        : /semibold|600/i.test(stem)
          ? 600
          : /medium|500/i.test(stem)
            ? 500
            : 400
    faces.push(
      `@font-face { font-family: '${family.replaceAll("'", '')}'; src: url('${escapeHtml(relUrl)}') format('${format}'); font-weight: ${weight}; font-display: swap; }`,
    )
  }
  return { linkTags, fontFacesCss: faces.join('\n') }
}
