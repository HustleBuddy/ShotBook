/**
 * Browser module copied to `project/media/shotbook/stage.js`. Renders and the layout check both load
 * it, so a scene is checked exactly as it is drawn. Kept as text because engine code runs in Node.
 */
export const STAGE_RUNTIME_JS = `const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))

/** Build the helpers passed to \`draw(t, api)\`. \`at(t)\` sets the time they answer for. */
export function createApi(ctx, data, images = new Map()) {
  let now = data.scene.start
  const lines = new Map(data.lines.map((line) => [line.id, line]))
  const speakers = new Set(data.lines.map((line) => line.speaker))
  const cues = new Map(Object.entries(data.cues))

  const pick = (map, key, what) => {
    if (map.has(key)) return map.get(key)
    const known = [...map.keys()].join(', ') || 'none'
    throw new Error('There is no ' + what + ' called "' + key + '". Known: ' + known + '.')
  }
  const span = (id, part) => {
    const line = pick(lines, id, 'story line')
    if (part === undefined) return line
    if (line.parts[part]) return line.parts[part]
    throw new Error('Line "' + id + '" has no part ' + part + '. Parts count from 0.')
  }
  const speaking = () => data.lines.find((line) => now >= line.start && now < line.end)

  const api = Object.freeze({
    ctx,
    width: data.width,
    height: data.height,
    scene: Object.freeze({ ...data.scene }),
    params: data.params,
    colors: Object.freeze({ ...data.colors }),
    fonts: Object.freeze({ ...data.fonts }),
    start: (line, part) => span(line, part).start,
    end: (line, part) => span(line, part).end,
    cue: (id) => pick(cues, id, 'sound'),
    speaker: () => speaking()?.speaker ?? null,
    mouth(speaker) {
      if (speaker !== undefined && speakers.size > 0) {
        if (!speakers.has(speaker)) {
          throw new Error('Nobody called "' + speaker + '" speaks. Known: ' + [...speakers].join(', ') + '.')
        }
        if (speaking()?.speaker !== speaker) return 0
      }
      const { perSec, from, values } = data.levels
      const at = now * perSec - from
      const i = Math.floor(at)
      const level = (values[i] ?? 0) + ((values[i + 1] ?? 0) - (values[i] ?? 0)) * (at - i)
      return clamp((level - 0.12) / 0.75, 0, 1)
    },
    random(seed) {
      let h = 2166136261
      for (const c of String(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619)
      h = Math.imul(h ^ (h >>> 15), 2246822519)
      h = Math.imul(h ^ (h >>> 13), 3266489917)
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296
    },
    image: (path) => pick(images, path, 'image in this scene\\'s \`images\`'),
  })
  return { api, at: (t) => { now = t } }
}

/** Wait for font stylesheets. Until they arrive, asking for a font finds nothing and says it's done. */
function stylesheetsReady() {
  const waiting = [...document.querySelectorAll('link[rel="stylesheet"]')].filter((link) => !link.sheet)
  return Promise.all(
    waiting.map((link) => new Promise((done) => {
      link.addEventListener('load', done, { once: true })
      link.addEventListener('error', done, { once: true })
    })),
  )
}

/** Load a scene's code, fonts, and images, and return \`paint(t)\`. */
export async function loadStage(canvas, data) {
  const ctx = canvas.getContext('2d')
  const images = new Map()
  const media = (path) => new URL('../' + path, import.meta.url).href
  // Canvas text falls back silently when a font isn't ready, so ask for each one first
  await stylesheetsReady()
  const fonts = Object.values(data.fonts).flatMap((family) =>
    [400, 700, 800].map((weight) => document.fonts.load(weight + ' 40px ' + family, data.sampleText)),
  )
  const [scene] = await Promise.all([
    import(media(data.src)),
    Promise.allSettled(fonts),
    ...Object.entries(data.images).map(async ([name, path]) => {
      const image = new Image()
      image.src = media(path)
      await image.decode().catch(() => {
        throw new Error('Could not load the image "' + name + '".')
      })
      images.set(name, image)
    }),
  ])
  if (typeof scene.draw !== 'function') {
    throw new Error(data.src + ' must export a draw(t, api) function.')
  }
  const { api, at } = createApi(ctx, data, images)
  return (t) => {
    ctx.reset()
    at(t)
    scene.draw(t, api)
  }
}

/** Draw a scene whenever HyperFrames moves to a new time. */
export async function mountScene(id) {
  const data = JSON.parse(document.getElementById(id + '-data').textContent)
  const canvas = document.getElementById(id + '-canvas')
  const paint = await loadStage(canvas, data)
  const paintOrExplain = (t) => {
    try {
      paint(t)
    } catch (err) {
      showError(canvas, data.src + ' at ' + t.toFixed(2) + 's: ' + err.message)
      throw err
    }
  }
  window.addEventListener('hf-seek', (event) => {
    const t = event.detail.time
    if (t >= data.scene.start - 0.05 && t <= data.scene.end + 0.05) paintOrExplain(t)
  })
  paintOrExplain(data.scene.start)
}

/** Put a crash on screen, because HyperFrames otherwise renders an empty scene without a word. */
function showError(canvas, message) {
  const ctx = canvas.getContext('2d')
  const size = Math.round(canvas.width / 28)
  ctx.reset()
  ctx.fillStyle = '#7f1d1d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#ffffff'
  ctx.font = '600 ' + size + 'px sans-serif'
  let line = ''
  let y = canvas.height * 0.3
  for (const word of message.split(' ')) {
    if (line && ctx.measureText(line + ' ' + word).width > canvas.width * 0.84) {
      ctx.fillText(line, canvas.width * 0.08, y)
      line = ''
      y += size * 1.4
    }
    line = line ? line + ' ' + word : word
  }
  ctx.fillText(line, canvas.width * 0.08, y)
}
`
