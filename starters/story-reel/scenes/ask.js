// One question for the comments: does a logo in the middle break it?
import { bubble, camera, circle, desk, ease, mix, person, pop, shake } from './kit.js'
import { PAPER, qrCode } from './qr.js'

export function draw(t, api) {
  const { params } = api
  const logo = api.cue('logo')
  const asked = logo + 0.55
  const shots = [
    [api.scene.start, {}],
    [logo - 0.3, { y: 590, zoom: 1.6 }],
    [asked, {}],
    [asked + 0.9, { x: 700, y: 620, zoom: 1.25 }],
    [api.end('ask') - 0.1, { y: 600, zoom: 1.12 }],
  ]
  camera(api, t, shots, () => {
    drawCode(t, api, logo)
    person(api, t, {
      speaker: 'asha',
      x: 190,
      y: 1040,
      height: 480,
      look: [1, -0.3],
      mood: [
        [0, 'happy'],
        [logo, 'thinking'],
      ],
      pose: [
        [0, 'rest'],
        [logo, 'think'],
      ],
    })
    person(api, t, {
      speaker: 'ravi',
      x: 890,
      y: 1040,
      height: 480,
      flip: true,
      look: [-1, -0.3],
      mood: [
        [0, 'happy'],
        [asked, 'worried'],
      ],
      pose: [
        [0, 'point'],
        [asked, 'shrug'],
      ],
    })
    bubble(api, params.prompt, { x: 540, y: 880, scale: pop(t, asked), size: 58, fill: '#FFD25E' })
  })
  desk(api)
}

function drawCode(t, api, logo) {
  const lands = ease(t, logo - 0.25, 0.25)
  qrCode(api, {
    x: 540 + shake(t, logo) * 12,
    y: 560,
    size: 540,
    scale: pop(t, api.scene.start),
    onPaper(ctx) {
      if (lands <= 0) return
      ctx.save()
      ctx.translate(PAPER / 2, PAPER / 2)
      ctx.scale(mix(3, 1, lands), mix(3, 1, lands))
      ctx.globalAlpha *= lands
      circle(ctx, 0, 0, 4.4, '#FFFFFF')
      circle(ctx, 0, 0, 3.8, '#E4521B')
      star(ctx, 2.5)
      ctx.restore()
    },
  })
}

function star(ctx, radius) {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2 - Math.PI / 2
    const r = i % 2 ? radius * 0.45 : radius
    ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r)
  }
  ctx.closePath()
  ctx.fillStyle = '#FFFFFF'
  ctx.fill()
}
