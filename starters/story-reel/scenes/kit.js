// People and props for custom scenes. This file is yours: change the looks, moods, and shapes.
// Everything is worked out from `t`, so frames match however they are drawn.

/** Change these, or add your own people. Hair: short, bun, curly, long, none. */
export const LOOKS = {
  ravi: { skin: '#B9784F', hair: 'short', hairColor: '#2A1D1A', top: '#F2842B' },
  asha: { skin: '#D79A6B', hair: 'bun', hairColor: '#3A2020', top: '#0F8B8D', glasses: true },
}

/** How a relaxed face looks. Each mood changes only what it needs. */
const CALM = {
  brow: 0, // eyebrows up
  tilt: 0, // inner ends of the eyebrows up, for worry
  skew: 0, // one eyebrow up, for doubt
  eye: 1, // eye size
  smile: 0.35, // -1 to 1
  gap: 0, // how open the mouth is, before any talking
  wide: 1, // mouth width
  blush: 0.3,
  lean: 0, // head turn
}

const MOODS = {
  calm: CALM,
  happy: { ...CALM, brow: 5, eye: 0.92, smile: 1, gap: 0.45, blush: 0.9, lean: 0.03 },
  surprised: { ...CALM, brow: 15, tilt: 1, eye: 1.4, smile: -0.8, gap: 1.15, wide: 0.62 },
  worried: { ...CALM, brow: 6, tilt: 8, eye: 1.08, smile: -0.6, blush: 0.1, lean: -0.04 },
  sad: { ...CALM, tilt: 10, eye: 0.8, smile: -1, blush: 0, lean: -0.08 },
  thinking: { ...CALM, brow: 3, tilt: -2, skew: 9, eye: 0.9, smile: -0.15, lean: 0.07 },
}

// Where each hand goes, from the middle of the person's feet, when they are 400 tall
const POSES = {
  rest: { lx: -98, ly: -52, rx: 98, ry: -52 },
  point: { lx: -98, ly: -52, rx: 172, ry: -236 },
  shrug: { lx: -152, ly: -168, rx: 152, ry: -168 },
  cheer: { lx: -140, ly: -350, rx: 140, ry: -350 },
  think: { lx: -62, ly: -70, rx: 46, ry: -194 },
  hold: { lx: -58, ly: -112, rx: 58, ry: -112 },
}

const INK = '#241B35'
const TAU = Math.PI * 2

// ---------- Timing ----------

export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const mix = (a, b, p) => a + (b - a) * p

/** 0 before `from`, 1 after `sec` more seconds, slowing down at the end. */
export const ease = (t, from, sec = 0.4) => 1 - (1 - clamp((t - from) / sec)) ** 3

/** Like `ease`, but goes a little too far and settles. Good for things that land. */
export function pop(t, from, sec = 0.45) {
  const p = clamp((t - from) / sec) - 1
  return p <= -1 ? 0 : 1 + 2.4 * p ** 3 + 1.4 * p ** 2
}

/** A shake that starts hard at `from` and dies out. */
export function shake(t, from, sec = 0.5) {
  if (t < from || t > from + sec) return 0
  return Math.sin((t - from) * 60) * (1 - (t - from) / sec) ** 2
}

/** One name, or `[[time, name], …]` to change over time. Eases from each to the next. */
function follow(table, value, t, what) {
  const steps = Array.isArray(value) ? value : [[Number.NEGATIVE_INFINITY, value]]
  const values = steps.map(([, name]) => {
    if (table[name]) return table[name]
    throw new Error(`There is no ${what} "${name}". Known: ${Object.keys(table).join(', ')}.`)
  })
  const i = Math.max(
    0,
    steps.findLastIndex(([from]) => t >= from),
  )
  if (i === 0) return values[0]
  const p = ease(t, steps[i][0], 0.22)
  return Object.fromEntries(
    Object.keys(values[i]).map((key) => [key, mix(values[i - 1][key], values[i][key], p)]),
  )
}

// ---------- Drawing helpers ----------

/** Draw with (0, 0) moved to `x, y`, scaled, turned, and faded. */
export function place(api, { x = 0, y = 0, scale = 1, turn = 0, alpha = 1, flip = false }, draw) {
  if (alpha <= 0 || scale <= 0) return
  const { ctx } = api
  ctx.save()
  ctx.globalAlpha *= clamp(alpha)
  ctx.translate(x, y)
  ctx.rotate(turn)
  ctx.scale(flip ? -scale : scale, scale)
  draw(ctx)
  ctx.restore()
}

/** Text that shrinks to fit `maxWidth`. Returns its width. */
export function text(api, words, x, y, options = {}) {
  const { size = 64, color = api.colors.text, align = 'center', maxWidth = 900 } = options
  const { weight = 800, font = api.fonts.display } = options
  const { ctx } = api
  const setSize = (px) => {
    ctx.font = `${weight} ${px}px ${font}`
  }
  setSize(size)
  const width = ctx.measureText(words).width
  if (width > maxWidth) setSize(Math.floor((size * maxWidth) / width))
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillText(words, x, y)
  return Math.min(width, maxWidth)
}

export function circle(ctx, x, y, r, fill) {
  oval(ctx, x, y, r, r, fill)
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath()
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, TAU)
  ctx.fillStyle = fill
  ctx.fill()
}

export function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.fillStyle = fill
  ctx.fill()
}

function stroke(ctx, color, width) {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.stroke()
}

/** Run `draw` with a soft shadow under everything it fills. */
export function shadowed(
  ctx,
  draw,
  { blur = 40, drop = 16, color = 'rgba(20, 12, 40, 0.28)' } = {},
) {
  ctx.save()
  ctx.shadowColor = color
  ctx.shadowBlur = blur
  ctx.shadowOffsetY = drop
  draw()
  ctx.restore()
}

/**
 * Move the view. `shots` is `[[time, { x, y, zoom }], …]`: the point to look at, and how close.
 * Each new shot swings in fast, then keeps creeping closer so the picture never freezes.
 */
export function camera(api, t, shots, draw) {
  const middle = { x: api.width / 2, y: 520 }
  const views = shots.map(([, view]) => ({ ...middle, zoom: 1, ...view }))
  const i = Math.max(
    0,
    shots.findLastIndex(([from]) => t >= from),
  )
  const from = views[Math.max(0, i - 1)]
  const to = views[i]
  const p = ease(t, shots[i][0], 0.35)
  const zoom = mix(from.zoom, to.zoom, p) * (1 + 0.025 * Math.max(0, t - shots[i][0]))
  place(api, { ...middle, scale: zoom }, (ctx) => {
    ctx.translate(-mix(from.x, to.x, p), -mix(from.y, to.y, p))
    draw()
  })
}

// ---------- People ----------

/**
 * Draw a person standing at `x, y`, `height` pixels tall.
 *
 * - `speaker`: who they are in story.json. Moves the mouth with that voice, and picks their look.
 * - `mood`, `pose`: one name, or `[[time, name], …]` to change as the story goes.
 * - `look`: where the eyes point, `[-1 to 1, -1 to 1]`. `flip`: mirror, so they point left.
 */
export function person(api, t, options) {
  const { speaker, x, y, height = 760, flip = false, look = [0, 0] } = options
  const { mood = 'calm', pose = 'rest', style = LOOKS[speaker] } = options
  if (!style) throw new Error(`No look for "${speaker}". Add one to LOOKS in scenes/kit.js.`)
  const face = follow(MOODS, mood, t, 'mood')
  const hands = follow(POSES, pose, t, 'pose')
  const seed = speaker ?? style.top
  const voice = speaker ? api.mouth(speaker) : 0
  const sway = Math.sin(t * 1.9 + api.random(seed) * TAU)

  place(api, { x, y, scale: height / 400, flip }, (ctx) => {
    const head = { x: sway * 2.5, y: -278 + sway * 1.5 - voice * 5 }
    drawBackHair(ctx, style, head)
    drawBody(ctx, style)
    place(api, { ...head, turn: face.lean + sway * 0.012 }, () => {
      drawHead(ctx, style)
      const eyes = [clamp(flip ? -look[0] : look[0], -1, 1), clamp(look[1], -1, 1)]
      drawFace(ctx, face, eyes, voice, blink(api, t, seed))
      if (style.glasses) drawGlasses(ctx, eyes)
    })
    drawArm(ctx, style, -1, hands.lx, hands.ly + sway * 2)
    drawArm(ctx, style, 1, hands.rx, hands.ry - sway * 2)
  })
}

/** 1 with eyes open, 0 at the bottom of a blink. Each person blinks at their own times. */
function blink(api, t, seed) {
  const every = 2.9
  const shifted = t + api.random(`${seed} starts`) * every
  const turn = Math.floor(shifted / every)
  const at = 0.3 + api.random(`${seed} ${turn}`) * (every - 0.6)
  return clamp(Math.abs(shifted - turn * every - at) / 0.09)
}

function drawBody(ctx, style) {
  ctx.beginPath()
  ctx.moveTo(-104, 0)
  ctx.bezierCurveTo(-106, -110, -92, -196, 0, -198)
  ctx.bezierCurveTo(92, -196, 106, -110, 104, 0)
  ctx.closePath()
  ctx.fillStyle = style.top
  ctx.fill()
  // Neck, then a collar over it
  box(ctx, -22, -214, 44, 40, 20, shade(style.skin, -0.12))
  ctx.beginPath()
  ctx.arc(0, -196, 31, 0.12 * Math.PI, 0.88 * Math.PI)
  stroke(ctx, shade(style.top, -0.2), 11)
}

function drawArm(ctx, style, side, x, y) {
  const from = { x: side * 74, y: -146 }
  // Bend the elbow outward, more when the hand is close to the shoulder
  const reach = Math.hypot(x - from.x, y - from.y)
  const bend = clamp(1.2 - reach / 170, 0.12, 0.9) * 62
  const elbow = { x: (from.x + x) / 2 + side * bend, y: (from.y + y) / 2 + bend * 0.7 }
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.quadraticCurveTo(elbow.x, elbow.y, x, y)
  stroke(ctx, shade(style.top, -0.14), 37)
  circle(ctx, x, y, 22, style.skin)
}

function headShape(ctx, grow = 0) {
  ctx.beginPath()
  ctx.roundRect(-84 - grow, -88 - grow, 168 + grow * 2, 176 + grow * 2, [84, 84, 72, 72])
}

function drawHead(ctx, style) {
  for (const side of [-1, 1]) circle(ctx, side * 84, 12, 17, shade(style.skin, -0.12))
  headShape(ctx)
  ctx.fillStyle = style.skin
  ctx.fill()
  drawFrontHair(ctx, style)
}

function drawBackHair(ctx, style, head) {
  ctx.save()
  ctx.translate(head.x, head.y)
  if (style.hair === 'bun') circle(ctx, 0, -112, 38, shade(style.hairColor, 0.06))
  if (style.hair === 'long') box(ctx, -102, -92, 204, 212, [102, 102, 40, 40], style.hairColor)
  if (style.hair === 'curly') {
    for (let i = 0; i <= 8; i++) {
      const angle = Math.PI * (0.94 + (i / 8) * 1.12)
      circle(ctx, Math.cos(angle) * 86, Math.sin(angle) * 86 - 6, 34, style.hairColor)
    }
  }
  ctx.restore()
}

function drawFrontHair(ctx, style) {
  if (!FRINGES[style.hair]) {
    throw new Error(`There is no hair "${style.hair}". Known: ${Object.keys(FRINGES).join(', ')}.`)
  }
  ctx.save()
  headShape(ctx, 3)
  ctx.clip()
  ctx.beginPath()
  FRINGES[style.hair](ctx)
  ctx.fillStyle = style.hairColor
  ctx.fill()
  ctx.restore()
}

const FRINGES = {
  short(ctx) {
    ctx.moveTo(-100, 6)
    ctx.lineTo(-74, 2)
    ctx.quadraticCurveTo(-74, -44, -50, -56)
    ctx.quadraticCurveTo(8, -42, 58, -62)
    ctx.quadraticCurveTo(76, -44, 76, 2)
    ctx.lineTo(100, 6)
    ctx.lineTo(100, -100)
    ctx.lineTo(-100, -100)
  },
  bun(ctx) {
    ctx.moveTo(-100, 4)
    ctx.quadraticCurveTo(-70, -26, -22, -72)
    ctx.quadraticCurveTo(48, -58, 100, 4)
    ctx.lineTo(100, -100)
    ctx.lineTo(-100, -100)
  },
  curly(ctx) {
    for (const x of [-68, -34, 0, 34, 68]) {
      ctx.moveTo(x + 27, -80 + Math.abs(x) * 0.36)
      ctx.arc(x, -80 + Math.abs(x) * 0.36, 27, 0, TAU)
    }
  },
  long(ctx) {
    ctx.moveTo(-100, 30)
    ctx.quadraticCurveTo(-74, -14, -64, -56)
    ctx.quadraticCurveTo(0, -40, 64, -56)
    ctx.quadraticCurveTo(74, -14, 100, 30)
    ctx.lineTo(100, -100)
    ctx.lineTo(-100, -100)
  },
  none() {},
}

function drawFace(ctx, face, eyes, voice, open) {
  const dx = eyes[0] * 9
  const dy = eyes[1] * 7
  for (const side of [-1, 1]) {
    oval(ctx, side * 52, 38, 17, 10, `rgba(232, 80, 91, ${face.blush * 0.5})`)

    const x = side * 34 + dx
    const y = 9 + dy
    const height = 15 * face.eye
    if (open > 0.25) {
      oval(ctx, x, y, 11 * Math.sqrt(face.eye), height * open, INK)
      circle(ctx, x + 3.5, y - height * 0.38 * open, 3.6 * open, '#FFFFFF')
    } else {
      ctx.beginPath()
      ctx.moveTo(x - 12, y)
      ctx.quadraticCurveTo(x, y + 6, x + 12, y)
      stroke(ctx, INK, 5)
    }

    const lift = -20 - face.brow - (side === 1 ? face.skew : 0) + dy * 0.6
    ctx.beginPath()
    ctx.moveTo(x - side * 14, lift - face.tilt)
    ctx.quadraticCurveTo(x, lift - 6, x + side * 15, lift + face.tilt * 0.6)
    stroke(ctx, INK, 6.5)
  }
  drawMouth(ctx, face, dx * 0.7, 49 + dy * 0.5, voice)
}

function drawMouth(ctx, face, x, y, voice) {
  const width = (25 + Math.max(0, face.smile) * 6 - voice * 5) * face.wide
  const lift = face.smile * 9
  const gap = Math.max(face.gap * 17, voice * 25)
  const lips = () => {
    ctx.beginPath()
    ctx.moveTo(x - width, y - lift)
    ctx.quadraticCurveTo(x, y + lift, x + width, y - lift)
    if (gap < 2.5) return
    ctx.quadraticCurveTo(x, y + lift + gap * 2.1, x - width, y - lift)
    ctx.closePath()
  }
  if (gap >= 2.5) {
    ctx.save()
    lips()
    ctx.clip()
    box(ctx, x - 60, y - 60, 120, 140, 0, '#6B1E2E')
    oval(ctx, x, y + lift * 0.6 + gap * 1.15, width * 0.62, gap * 0.55, '#F0787F')
    ctx.restore()
  }
  lips()
  stroke(ctx, INK, 5.5)
}

function drawGlasses(ctx, eyes) {
  const dx = eyes[0] * 4
  for (const side of [-1, 1]) {
    ctx.beginPath()
    ctx.roundRect(side * 35 + dx - 27, -16, 54, 50, 22)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)'
    ctx.fill()
    stroke(ctx, INK, 5)
  }
  ctx.beginPath()
  ctx.moveTo(dx - 9, 6)
  ctx.quadraticCurveTo(dx, 1, dx + 9, 6)
  stroke(ctx, INK, 5)
}

/** Lighten (above 0) or darken (below 0) a `#RRGGBB` colour. */
export function shade(color, amount) {
  const target = amount > 0 ? 255 : 0
  const channels = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
  return `rgb(${channels.map((c) => Math.round(mix(c, target, Math.abs(amount)))).join(', ')})`
}

// ---------- Props ----------

/** A desk across the frame. People stand behind it, and captions sit on its clean front. */
export function desk(api, { y = 995, color = api.colors.surface, edge = api.colors.accent } = {}) {
  const { ctx, width, height } = api
  shadowed(ctx, () => box(ctx, -40, y, width + 80, height - y + 40, 0, color), { drop: -10 })
  box(ctx, -40, y, width + 80, 22, 0, edge)
  // Drawers, low enough to stay clear of captions
  for (const left of [70, width / 2 + 20]) {
    const top = y + 340
    ctx.beginPath()
    ctx.roundRect(left, top, width / 2 - 90, height - top + 60, 28)
    stroke(ctx, api.colors.border, 6)
    box(ctx, left + width / 4 - 105, top + 70, 120, 22, 11, edge)
  }
}

/** A phone centred on `x, y`. `screen(ctx, w, h)` draws inside it, from its top left corner. */
export function phone(api, { x, y, height = 520, turn = 0 }, screen) {
  place(api, { x, y, scale: height / 520, turn }, (ctx) => {
    shadowed(ctx, () => box(ctx, -132, -260, 264, 520, 44, INK))
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(-118, -246, 236, 492, 32)
    ctx.clip()
    ctx.translate(-118, -246)
    box(ctx, 0, 0, 236, 492, 0, '#FFFFFF')
    screen?.(ctx, 236, 492)
    ctx.restore()
    box(ctx, -30, -232, 60, 12, 6, INK)
  })
}

/** A speech bubble centred on `x, y`, pointing down to the left (-1), middle (0), or right (1). */
export function bubble(api, words, options) {
  const { x, y, scale = 1, size = 60, tail = 0, fill = '#FFFFFF', color = INK } = options
  place(api, { x, y, scale }, (ctx) => {
    ctx.font = `800 ${size}px ${api.fonts.display}`
    const w = ctx.measureText(words).width + size * 1.3
    const h = size * 1.85
    shadowed(ctx, () => {
      ctx.beginPath()
      ctx.roundRect(-w / 2, -h / 2, w, h, h / 2)
      ctx.moveTo(tail * w * 0.24 + 24, h / 2 - 6)
      ctx.lineTo(tail * w * 0.34, h / 2 + 38)
      ctx.lineTo(tail * w * 0.24 - 24, h / 2 - 6)
      ctx.fillStyle = fill
      ctx.fill()
    })
    text(api, words, 0, size * 0.06, { size, color, maxWidth: 960 })
  })
}

/** A round badge with a tick (`ok: true`) or a cross. `drawn` goes from 0 to 1 as the mark appears. */
export function badge(api, { x, y, radius = 60, ok = true, scale = 1, drawn = 1 }) {
  place(api, { x, y, scale: (scale * radius) / 60 }, (ctx) => {
    shadowed(ctx, () => circle(ctx, 0, 0, 60, ok ? api.colors.positive : api.colors.danger))
    const strokes = ok
      ? [
          [-26, 2, -8, 21],
          [-8, 21, 27, -18],
        ]
      : [
          [-20, -20, 20, 20],
          [20, -20, -20, 20],
        ]
    strokes.forEach(([x1, y1, x2, y2], i) => {
      const p = clamp(drawn * 2 - i)
      if (p <= 0) return
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(mix(x1, x2, p), mix(y1, y2, p))
      stroke(ctx, '#FFFFFF', 14)
    })
  })
}
