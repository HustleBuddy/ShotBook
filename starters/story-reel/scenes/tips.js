// The card people screenshot. Rows land as they are spoken, then the card stays still.
import { box, circle, desk, person, place, pop, shadowed, text } from './kit.js'

export function draw(t, api) {
  const { ctx, colors, params } = api
  const enter = pop(t, api.scene.start)

  place(api, { x: 540, y: 570, scale: enter }, () => {
    shadowed(ctx, () => box(ctx, -440, -290, 880, 600, 44, colors.surface))
    box(ctx, -440, -290, 880, 150, [44, 44, 0, 0], colors.accent)
    text(api, params.title, 0, -211, { size: 72, color: colors.onAccent, maxWidth: 800 })
    params.tips.forEach((tip, i) => {
      place(api, { x: -340, y: -65 + i * 142, scale: pop(t, api.cue(`tip-${i}`)) }, () => {
        circle(ctx, 0, 0, 46, colors.accent)
        text(api, String(i + 1), 0, 4, { size: 58, color: colors.onAccent })
        text(api, tip, 84, 4, { size: 62, align: 'left', maxWidth: 640 })
      })
    })
  })

  person(api, t, {
    speaker: 'asha',
    x: 540,
    y: 1420,
    height: 520,
    look: [0, -1],
    mood: 'happy',
  })
  desk(api, { y: 1130 })
}
