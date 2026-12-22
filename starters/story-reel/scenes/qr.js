// A real QR code that says IT STILL SCANS, at the strongest repair level (H).
// Letters: d = message data, s = spare repair data, f = fixed marks. A capital letter is a dark square.
import { box, mix, place, shade, shadowed } from './kit.js'

const ROWS = `
FFFFFFFffsSSSssSSfFFFFFFF
FfffffFffsSSSSsSsfFfffffF
FfFFFfFfFsSsSSSSsfFfFFFfF
FfFFFfFfFSsSsSSssfFfFFFfF
FfFFFfFffsssSSSsSfFfFFFfF
FfffffFffsSSsSSSSfFfffffF
FFFFFFFfFfFfFfFfFfFFFFFFF
fffffffffsSsssSsSffffffff
fffFFfFFfsSSSsSsSffffFFff
ssSsSSfSSSsSsSsSsDDdddDdd
SSSSsSFsSsSssSSsSdddDdddd
SSSsSSfSSSSSSsSsSDDddDDDD
sSsssSFSsSsSssssdDDdDDDdd
FssSSSfssssSSsSdddDdddDDd
FFsSssFSSsSssSsDdDdDdDdDD
FfsssSfssSSSSSsdDDddDDDdd
FfsSSSFsSSSsSsSDFFFFFdddD
ffffffffFSsSssSdFfffFDddd
FFFFFFFfFsSssSSDFfFfFDdDD
FfffffFffsSSSssDFfffFddDd
FfFFFfFfFssSsSSdFFFFFddDD
FfFFFfFfFSSsSssddDddDDDdD
FfFFFfFffsSSsSsdDDDDDDDDD
FfffffFffssSsSsDDDDddDDDd
FFFFFFFffSssSSsDDdDDDddDD`
  .trim()
  .split('\n')

const PARTS = { d: 'message', s: 'repair', f: 'fixed' }
const QUIET = 4
/** The paper is 33 squares wide: 25 for the code, and an empty border of 4 on each side. */
export const PAPER = ROWS.length + QUIET * 2

/** Every square: where it sits on the paper, whether it is dark, and what it is for. */
export const SQUARES = ROWS.flatMap((row, y) =>
  [...row].map((letter, x) => ({
    id: `${x},${y}`,
    x: x + QUIET,
    y: y + QUIET,
    dark: letter === letter.toUpperCase(),
    part: PARTS[letter.toLowerCase()],
  })),
)

/** The ragged line where the bottom right corner tears off. */
const TEAR = [
  [33, 15.2],
  [30.6, 18.6],
  [29.4, 18.4],
  [27, 21.8],
  [25.6, 21.7],
  [23.6, 25.2],
  [22, 25.4],
  [20.2, 28.6],
  [18.4, 29.3],
  [15.8, 33],
]

/** True for squares on the piece that tears off. */
export const isTorn = (square) => square.x + square.y + 1 > 48

/**
 * Draw the code on paper, `size` pixels wide, centred on `x, y`.
 *
 * - `torn`: 0 is whole. As it grows, the corner falls away.
 * - `paint(square)`: return `{ color, scale }` to change a square, or nothing to leave it. Light
 *   squares hold data too, so a coloured one is filled with a paler version.
 */
export function qrCode(api, { x, y, size, turn = 0, scale = 1, torn = 0, paint, onPaper }) {
  place(api, { x, y, turn, scale: (scale * size) / PAPER }, (ctx) => {
    ctx.translate(-PAPER / 2, -PAPER / 2)
    if (torn <= 0) {
      drawPiece(ctx, paint, () => ctx.rect(0, 0, PAPER, PAPER))
    } else {
      drawPiece(ctx, paint, () => {
        ctx.moveTo(0, 0)
        ctx.lineTo(PAPER, 0)
        for (const [px, py] of TEAR) ctx.lineTo(px, py)
        ctx.lineTo(0, PAPER)
      })
      place(api, { x: torn * 5, y: torn * 9, turn: torn * 0.35, alpha: 1.6 - torn }, () => {
        drawPiece(ctx, paint, () => {
          for (const [px, py] of TEAR) ctx.lineTo(px, py)
          ctx.lineTo(PAPER, PAPER)
        })
      })
    }
    onPaper?.(ctx)
  })
}

function drawPiece(ctx, paint, outline) {
  const trace = () => {
    ctx.beginPath()
    outline()
    ctx.closePath()
  }
  shadowed(ctx, () => {
    trace()
    ctx.fillStyle = '#FFFFFF'
    ctx.fill()
  })
  ctx.save()
  trace()
  ctx.clip()
  for (const square of SQUARES) {
    const look = paint?.(square)
    if (square.dark || look) drawSquare(ctx, square, { color: '#17131F', ...look })
  }
  ctx.restore()
}

/** One square of the code, in paper units. */
export function drawSquare(ctx, { x, y, dark }, { color, scale = 1 }) {
  if (scale <= 0) return
  // A hair bigger than its cell, so no white lines show between neighbours
  const side = scale === 1 ? 1.03 : scale
  const fill = dark ? color : shade(color, 0.72)
  box(ctx, x + (1 - side) / 2, y + (1 - side) / 2, side, side, 0, fill)
}

/** Move from one square to another, for pieces that fly across the paper. */
export const between = (from, to, p) => ({
  x: mix(from.x, to.x, p),
  y: mix(from.y, to.y, p) - Math.sin(p * Math.PI) * 3,
  dark: to.dark,
})
