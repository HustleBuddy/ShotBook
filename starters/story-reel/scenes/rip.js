// Ravi gets carried away and rips the whole code in two. Asha stops him.
import { badge, camera, desk, ease, mix, person, pop, shake } from './kit.js'
import { PAPER, qrCode } from './qr.js'

export function draw(t, api) {
  const rip = api.cue('rip')
  const no = api.start('limit')
  const shots = [
    [api.scene.start, {}],
    [rip - 0.05, { y: 560, zoom: 1.2 }],
    [no - 0.05, { x: 300, y: 660, zoom: 1.6 }],
  ]
  camera(api, t, shots, () => {
    drawPaper(t, api, rip)
    person(api, t, {
      speaker: 'ravi',
      x: 540,
      y: 1040,
      height: 450,
      look: t < no ? [0, -0.8] : [-1, 0],
      mood: [
        [0, 'thinking'],
        [rip - 0.1, 'happy'],
        [no, 'worried'],
      ],
      pose: [
        [0, 'hold'],
        [rip - 0.1, 'cheer'],
      ],
    })
    person(api, t, {
      speaker: 'asha',
      x: mix(-220, 200, pop(t, no - 0.35)),
      y: 1040,
      height: 480,
      look: [1, 0],
      mood: 'surprised',
      pose: 'shrug',
    })
    badge(api, { x: 400, y: 560, ok: false, scale: pop(t, no), drawn: ease(t, no, 0.25) })
  })
  desk(api)
}

function drawPaper(t, api, rip) {
  const { ctx, width, height } = api
  const arrive = pop(t, api.start('rip') - 0.1)
  const paper = { x: 540, y: 490 + (1 - arrive) * 300, size: PAPER * 14 }
  if (t < rip) {
    qrCode(api, paper)
    return
  }
  const apart = ease(t, rip, 0.5)
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(paper.x + side * apart * 150, paper.y + apart * 30)
    ctx.rotate(side * apart * 0.22 + shake(t, rip) * 0.03)
    // Each half shows only its own side of the same jagged line
    ctx.beginPath()
    ctx.moveTo(side * width, -height)
    for (let i = 0; i <= 14; i++) ctx.lineTo(i % 2 ? 14 : -14, -350 + i * 50)
    ctx.lineTo(side * width, height)
    ctx.clip()
    qrCode(api, { ...paper, x: 0, y: 0 })
    ctx.restore()
  }
}
