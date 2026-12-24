// The twist: most of the code is spare data. Then a lost corner is rebuilt from it.
import { camera, desk, ease, person, place, pop, shade, text } from './kit.js'
import { between, drawSquare, isTorn, qrCode, SQUARES } from './qr.js'

const MESSAGE = '#E4521B'
const REPAIR = '#0F8B8D'
const repairSquares = SQUARES.filter((square) => square.part === 'repair')

export function draw(t, api) {
  const { message, repair, lost, back } = times(api)
  const shots = [
    [api.scene.start, {}],
    [message - 0.05, { x: 745, y: 650, zoom: 1.55 }],
    [api.start('inside', 1) - 0.05, {}],
    [repair + 0.75, { x: 590, y: 610, zoom: 1.35 }],
    [api.start('rebuild') - 0.05, {}],
    [lost, { x: 760, y: 690, zoom: 1.6 }],
    [lost + 0.9, { x: 470, y: 600, zoom: 1.15 }],
    [back - 0.1, { x: 740, y: 660, zoom: 1.5 }],
    [back + 0.9, {}],
  ]
  camera(api, t, shots, () => {
    drawCode(t, api)
    drawTags(t, api)
    person(api, t, {
      speaker: 'asha',
      x: 170,
      y: 1040,
      height: 480,
      look: [1, -0.4],
      mood: [
        [0, 'calm'],
        [repair, 'happy'],
        [lost, 'worried'],
        [back, 'happy'],
      ],
      pose: [
        [0, 'point'],
        [lost, 'shrug'],
        [back, 'cheer'],
      ],
    })
  })
  desk(api)
}

/** Sounds and pictures share these moments. They are set in shots.json. */
function times(api) {
  const [message, repair, lost, back] = ['message', 'repair', 'lost', 'back'].map(api.cue)
  return { message, repair, lost, back }
}

function drawCode(t, api) {
  const { message, repair, lost, back } = times(api)
  /** When each lost square lands back in place, spread over most of a second. */
  const landsAt = (square) => back + api.random(square.id) * 0.8

  qrCode(api, {
    x: 625,
    y: 545,
    size: 580 + 30 * ease(t, repair, 0.3) - 30 * ease(t, repair + 0.3, 0.4),
    paint(square) {
      const wave = (square.x + square.y) / 110
      if (isTorn(square) && t >= lost) {
        const gone = ease(t, lost + api.random(square.id) * 0.25, 0.3)
        const scale = t < landsAt(square) ? 1 - gone : pop(t, landsAt(square), 0.3)
        return { color: MESSAGE, scale }
      }
      if (square.part === 'message' && t >= message + wave / 2) {
        return { color: MESSAGE, scale: pop(t, message + wave / 2, 0.3) }
      }
      if (square.part === 'repair' && t >= repair + wave) {
        return { color: REPAIR, scale: pop(t, repair + wave, 0.3) }
      }
      // Everything else fades back, so the coloured squares stand out
      if (!square.dark || t < message) return undefined
      return { color: shade('#17131F', ease(t, message, 0.4) * 0.8) }
    },
    onPaper(ctx) {
      for (const square of SQUARES.filter(isTorn)) {
        const p = (t - (landsAt(square) - 0.5)) / 0.5
        if (p <= 0 || p >= 1) continue
        const pick = Math.floor(api.random(`from ${square.id}`) * repairSquares.length)
        const flying = { ...between(repairSquares[pick], square, p), dark: true }
        drawSquare(ctx, flying, { color: REPAIR, scale: 0.8 })
      }
    },
  })
}

function drawTags(t, api) {
  const { message, repair, lost, back } = times(api)
  const shown = (from, to) => pop(t, from) - ease(t, to - 0.15, 0.15)
  tag(api, 'Your message', { x: 745, color: MESSAGE, scale: shown(message, repair) })
  tag(api, 'Repair data', { x: 640, color: REPAIR, scale: shown(repair, lost) })
  tag(api, 'Piece lost', { x: 745, color: '#B3263A', scale: shown(lost, back) })
  tag(api, 'Rebuilt!', { x: 745, color: '#1C8A4C', scale: pop(t, back + 0.5) })
}

function tag(api, words, { x, color, scale }) {
  place(api, { x, y: 895, scale }, (ctx) => {
    ctx.font = `800 58px ${api.fonts.display}`
    const width = ctx.measureText(words).width + 80
    ctx.beginPath()
    ctx.roundRect(-width / 2, -50, width, 100, 50)
    ctx.fillStyle = color
    ctx.fill()
    text(api, words, 0, 4, { size: 58, color: '#FFFFFF' })
  })
}
