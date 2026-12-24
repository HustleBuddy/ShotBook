import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Find the newest numbered MP4 in `renders/`. */
export function latestRender(projectDir: string): string | undefined {
  const newest = listRenders(projectDir)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(-1)
  return newest ? join(projectDir, 'renders', newest) : undefined
}

/** Name the next render, one above the highest number so far, so no earlier video is replaced. */
export function nextRenderPath(projectDir: string, slug: string): string {
  const prefix = `${slug}_v`.toLowerCase()
  const numbers = listRenders(projectDir)
    .filter((name) => name.toLowerCase().startsWith(prefix))
    .map((name) => /^\d+(?=\.mp4$)/i.exec(name.slice(prefix.length))?.[0])
    .map((digits) => Number(digits ?? 0))
  const next = Math.max(0, ...numbers) + 1
  return join(projectDir, 'renders', `${slug}_v${String(next).padStart(2, '0')}.mp4`)
}

function listRenders(projectDir: string): string[] {
  const dir = join(projectDir, 'renders')
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.mp4')) : []
}
