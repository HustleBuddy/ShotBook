/**
 * Browser module the CLI serves to draw every custom scene off screen and measure its text. It has no
 * opinions: `check.ts` turns these measurements into warnings.
 */
export const CHECK_RUNTIME_JS = `import { loadStage } from '../media/shotbook/stage.js'

const STEP_SEC = 0.1
const MAX_SAMPLES = 400

// Watch for anything that would draw a frame differently the second time
const impure = new Set()
const watch = (owner, name, label) => {
  const real = owner[name]
  owner[name] = function (...args) {
    impure.add(label)
    return Reflect.apply(real, this, args)
  }
}
watch(Math, 'random', 'Math.random()')
watch(Date, 'now', 'Date.now()')
watch(performance, 'now', 'performance.now()')
watch(window, 'requestAnimationFrame', 'requestAnimationFrame()')
watch(window, 'setTimeout', 'setTimeout()')

/** Record where every piece of text lands, in canvas pixels. */
function recordText(ctx) {
  let boxes = []
  for (const name of ['fillText', 'strokeText']) {
    const real = ctx[name]
    ctx[name] = function (text, x, y, ...rest) {
      const m = ctx.measureText(text)
      const matrix = ctx.getTransform()
      const corners = [
        [x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent],
        [x + m.actualBoundingBoxRight, y - m.actualBoundingBoxAscent],
        [x - m.actualBoundingBoxLeft, y + m.actualBoundingBoxDescent],
        [x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent],
      ].map(([cx, cy]) => matrix.transformPoint({ x: cx, y: cy }))
      const xs = corners.map((p) => p.x)
      const ys = corners.map((p) => p.y)
      boxes.push({
        text: String(text),
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
        alpha: ctx.globalAlpha,
        sizePx: (parseFloat(/([\\d.]+)px/.exec(ctx.font)?.[1]) || 0) * Math.hypot(matrix.c, matrix.d),
      })
      return Reflect.apply(real, ctx, [text, x, y, ...rest])
    }
  }
  return () => boxes.splice(0)
}

async function checkScene(data) {
  const result = { id: data.scene.id, src: data.src, frames: [] }
  let t = data.scene.start
  try {
    const canvas = document.createElement('canvas')
    canvas.width = data.width
    canvas.height = data.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const takeText = recordText(ctx)
    const paint = await loadStage(canvas, data)
    const length = Math.max(0, data.scene.end - data.scene.start - 0.02)
    const pixels = (share) => {
      t = data.scene.start + length * share
      paint(t)
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data
    }
    const same = (a, b) => a.every((value, i) => value === b[i])
    const [early, late] = [pixels(0.3), pixels(0.8)]
    result.repeatable = same(early, pixels(0.3)) && same(late, pixels(0.8))
    result.empty = !early.some(Boolean) && !late.some(Boolean)
    const step = Math.max(STEP_SEC, length / MAX_SAMPLES)
    takeText()
    for (let i = 0; i * step <= length; i++) {
      t = data.scene.start + i * step
      paint(t)
      result.frames.push({ t, text: takeText() })
    }
  } catch (err) {
    result.error = { t, message: err?.message ?? String(err), stack: String(err?.stack ?? '') }
  }
  result.impure = [...impure]
  impure.clear()
  return result
}

export async function checkScenes(ids) {
  const results = []
  for (const id of ids) {
    const html = await (await fetch(id + '.html')).text()
    const page = new DOMParser().parseFromString(html, 'text/html')
    for (const node of page.querySelectorAll('link[rel="stylesheet"], style')) {
      document.head.append(document.importNode(node, true))
    }
    results.push(await checkScene(JSON.parse(page.getElementById(id + '-data').textContent)))
  }
  return results
}
`
