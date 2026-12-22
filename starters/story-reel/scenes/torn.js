// The code tears, a phone scans it anyway, and Ravi guesses why.
import {
  badge,
  box,
  bubble,
  camera,
  desk,
  ease,
  mix,
  person,
  phone,
  pop,
  shake,
  text,
} from './kit.js'
import { qrCode } from './qr.js'

export function draw(t, api) {
  const guess = api.start('guess')
  const no = api.start('no')
  const shots = [
    [api.scene.start, {}],
    [api.start('hook') + 1, { x: 640, y: 660, zoom: 1.5 }],
    [api.start('hook', 1) - 0.1, {}],
    [api.cue('scan'), { x: 330, y: 690, zoom: 1.45 }],
    [guess - 0.1, {}],
    [guess + 0.75, { x: 740, y: 600, zoom: 1.4 }],
    [no - 0.1, { x: 480, y: 620, zoom: 1.2 }],
    [api.cue('no') + 0.7, {}],
  ]
  camera(api, t, shots, () => {
    drawCode(t, api)
    drawPhone(t, api)
    drawPeople(t, api)
    drawGuess(t, api)
  })
  desk(api)
}

function drawCode(t, api) {
  const tear = api.cue('tear')
  const zoomOut = ease(t, api.start('guess') - 0.1, 0.5)
  qrCode(api, {
    x: mix(440, 540, zoomOut) + shake(t, tear) * 16,
    y: mix(590, 540, zoomOut),
    size: mix(660, 500, zoomOut),
    turn: -0.04 + shake(t, tear) * 0.02,
    // Already coming apart in the first frame, so the reel opens on the tear
    torn: 0.12 + ease(t, tear, 0.9) * 1.48,
  })
}

function drawPhone(t, api) {
  const scan = api.cue('scan')
  const arrive = pop(t, api.start('hook', 1) - 0.1)
  const leave = ease(t, api.start('guess') - 0.1, 0.3)
  const where = { x: 215, y: mix(1500, 790, arrive), height: 470 * (1 - leave), turn: -0.1 }
  phone(api, where, (ctx, w, h) => {
    if (t < scan) {
      box(ctx, 0, 0, w, h, 0, '#3A2F52')
      qrCode(api, { x: w / 2, y: h * 0.4, size: w * 0.86, torn: 2 })
      box(ctx, 14, h * 0.4 + Math.sin(t * 6) * 90, w - 28, 8, 4, '#4ADE80')
      return
    }
    box(ctx, 0, 0, w, h, 0, '#E6F6EC')
    const mark = { radius: 64, scale: pop(t, scan), drawn: ease(t, scan, 0.35) }
    badge(api, { x: w / 2, y: h * 0.36, ...mark })
    text(api, 'It scans!', w / 2, h * 0.62, { size: 52, color: '#1C6B3C', maxWidth: w - 24 })
  })
}

function drawPeople(t, api) {
  const guess = api.start('guess')
  const no = api.start('no')
  person(api, t, {
    speaker: 'asha',
    x: mix(-220, 210, pop(t, no - 0.45)),
    y: 1040,
    height: 500,
    look: [1, 0],
    mood: [
      [0, 'calm'],
      [no, 'happy'],
    ],
  })
  person(api, t, {
    speaker: 'ravi',
    x: 870,
    y: 1040,
    height: 500,
    flip: true,
    look: t < guess ? [-1, 0.4] : [-0.6, -0.8],
    mood: [
      [0, 'surprised'],
      [guess, 'thinking'],
      [no + 0.3, 'worried'],
    ],
    pose: [
      [0, 'shrug'],
      [api.start('hook', 1), 'point'],
      [guess, 'think'],
    ],
  })
}

function drawGuess(t, api) {
  const refused = api.cue('no')
  bubble(api, 'Just a guess?', {
    x: 690,
    y: 480,
    tail: 1,
    scale: pop(t, api.cue('guess')),
    size: 62,
  })
  const mark = { radius: 58, scale: pop(t, refused), drawn: ease(t, refused, 0.3) }
  badge(api, { x: 925, y: 420, ok: false, ...mark })
}
