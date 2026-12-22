// The cover picture. Profile grids crop the top and bottom, so the words stay in the middle.
import { desk, person, text } from './kit.js'
import { qrCode } from './qr.js'

export function draw(t, api) {
  const { colors, params } = api
  qrCode(api, { x: 480, y: 470, size: 640, turn: -0.06, torn: 0.35 })
  person(api, t, {
    speaker: 'ravi',
    x: 830,
    y: 1010,
    height: 560,
    flip: true,
    mood: 'surprised',
    pose: 'shrug',
    look: [-1, -0.4],
  })
  desk(api, { y: 960 })
  text(api, params.lines[0], 540, 1070, { size: 150, color: colors.accent })
  text(api, params.lines[1], 540, 1205, { size: 130 })
}
