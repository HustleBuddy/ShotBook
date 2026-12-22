import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import {
  CHECK_RUNTIME_JS,
  type CustomSceneMeasurement,
  confinePath,
  evaluateCustomScenes,
  type ProjectLintIssue,
} from '@shotbook/engine'
import type { BrandDesign } from '@shotbook/shared'
import { resolveHyperframesCommand, runCommand } from './project.ts'

const TIMEOUT_MS = 90_000
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/** Draw every custom scene off screen in HyperFrames' browser and report crashes and bad layout. */
export async function checkCustomScenes(opts: {
  /** The compiled `project/` folder. */
  buildDir: string
  sceneIds: string[]
  brand: BrandDesign
  width: number
  height: number
}): Promise<ProjectLintIssue[]> {
  if (opts.sceneIds.length === 0) return []
  const skipped = (reason: string, hint: string): ProjectLintIssue[] => [
    {
      severity: 'warning',
      code: 'CUSTOM_SCENES_UNCHECKED',
      message: `Custom scenes weren't checked, because ${reason}.`,
      hint,
    },
  ]
  const hf = resolveHyperframesCommand()
  const browserPath = hf
    ? runCommand(hf.cmd, [...hf.prefixArgs, 'browser', 'path'])
        .stdout.trim()
        .split(/\r?\n/)
        .at(-1)
    : undefined
  if (!browserPath || !existsSync(browserPath)) {
    return skipped("HyperFrames' browser isn't installed", 'Run `hyperframes browser ensure`.')
  }
  try {
    const measured = await measureInBrowser(browserPath, opts.buildDir, opts.sceneIds)
    const portrait = opts.height > opts.width
    return evaluateCustomScenes(measured, {
      width: opts.width,
      height: opts.height,
      captionBottomPx: portrait ? (opts.brand.captions.byAspect?.['9:16']?.maxBottomY ?? 0) : 0,
    })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return skipped(reason, 'Look at every custom scene in the storyboard before rendering.')
  }
}

function measureInBrowser(
  browserPath: string,
  buildDir: string,
  sceneIds: string[],
): Promise<CustomSceneMeasurement[]> {
  const profileDir = mkdtempSync(join(tmpdir(), 'shotbook-browser-'))
  return new Promise<CustomSceneMeasurement[]>((resolve, reject) => {
    const server = serveCheckPage(buildDir, sceneIds, (body) => {
      const report = JSON.parse(body) as { scenes?: CustomSceneMeasurement[]; error?: string }
      finish(() => (report.scenes ? resolve(report.scenes) : reject(new Error(report.error))))
    })
    let browser: ReturnType<typeof spawn> | undefined
    const timer = setTimeout(
      () => finish(() => reject(new Error('the browser took too long'))),
      TIMEOUT_MS,
    )
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      server.close()
      server.closeAllConnections()
      browser?.kill()
      settle()
    }
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      browser = spawn(
        browserPath,
        [
          ...['--headless', '--no-first-run', '--disable-extensions', '--mute-audio'],
          // CI containers often can't start Chrome's sandbox. The page is the creator's own code.
          ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
          `--user-data-dir=${profileDir}`,
          `http://127.0.0.1:${port}/compositions/shotbook-check`,
        ],
        { stdio: 'ignore', windowsHide: true },
      )
      browser.on('error', (err) => finish(() => reject(err)))
    })
  }).finally(() => {
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    } catch {
      // Windows can hold the browser's files for a moment; the OS clears its temp folder later
    }
  })
}

/** Serve the compiled project on this computer only, plus a page that measures its custom scenes. */
function serveCheckPage(
  buildDir: string,
  sceneIds: string[],
  onReport: (body: string) => void,
): Server {
  const page = `<!doctype html><meta charset="utf-8"><script type="module">
const send = (report) => fetch('/shotbook-report', { method: 'POST', body: JSON.stringify(report) })
try {
  const { checkScenes } = await import('./shotbook-check.js')
  await send({ scenes: await checkScenes(${JSON.stringify(sceneIds)}) })
} catch (err) {
  await send({ error: String(err?.message ?? err) })
}
</script>`
  return createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    const reply = (type: string, body: string) => {
      res.setHeader('content-type', CONTENT_TYPES[type] ?? 'application/octet-stream')
      res.end(body)
    }
    if (path === '/shotbook-report' && req.method === 'POST') {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        res.end()
        onReport(Buffer.concat(chunks).toString('utf8'))
      })
      return
    }
    if (path === '/compositions/shotbook-check') return reply('.html', page)
    if (path === '/compositions/shotbook-check.js') return reply('.js', CHECK_RUNTIME_JS)
    try {
      const file = confinePath(buildDir, path.slice(1))
      if (!statSync(file).isFile()) throw new Error('Not a file')
      res.setHeader(
        'content-type',
        CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      )
      createReadStream(file).pipe(res)
    } catch {
      res.statusCode = 404
      res.end()
    }
  })
}
