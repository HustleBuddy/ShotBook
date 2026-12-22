import type { ProjectLintIssue } from '../lint.ts'
import { REELS_SAFE_AREA } from '../safe-area.ts'

interface TextBox {
  text: string
  left: number
  right: number
  top: number
  bottom: number
  alpha: number
  sizePx: number
}

/** What the browser measured for one custom scene. */
export interface CustomSceneMeasurement {
  id: string
  src: string
  frames: Array<{ t: number; text: TextBox[] }>
  repeatable?: boolean
  empty?: boolean
  impure?: string[]
  error?: { t: number; message: string; stack: string }
}

/** Shorter problems are entrances and exits passing the edge, not mistakes. */
const MIN_PROBLEM_SEC = 0.3
/** Glyph boxes reach a little past what the eye sees. */
const SLACK_PX = 4

interface Problem {
  text: string
  side: string
  px: number
}

/** Turn browser measurements into the same kind of issues `lint` reports. */
export function evaluateCustomScenes(
  scenes: CustomSceneMeasurement[],
  frame: { width: number; height: number; captionBottomPx: number },
): ProjectLintIssue[] {
  return scenes.flatMap((scene) => {
    if (scene.error) {
      const where = new RegExp(`${scene.src.split('/').at(-1)}[^:]*:(\\d+)`).exec(scene.error.stack)
      return [
        issue('error', 'CUSTOM_SCENE_CRASHED', scene.id, {
          message: `${scene.src}${where ? ` line ${where[1]}` : ''} stopped at ${scene.error.t.toFixed(2)}s: ${scene.error.message}`,
          hint: 'Fix the scene file. The scene shows this message instead of a picture until then.',
        }),
      ]
    }
    const impure = scene.impure ?? []
    return [
      ...(scene.repeatable === false || impure.length > 0
        ? [
            issue('error', 'CUSTOM_SCENE_NOT_REPEATABLE', scene.id, {
              message: `${scene.src} ${impure.length > 0 ? `uses ${impure.join(', ')}` : 'keeps something between frames'}, so its frames can flicker in the final video.`,
              hint: 'Work everything out from `t` alone. For scattered values, use `api.random(seed)`.',
            }),
          ]
        : []),
      ...(scene.empty
        ? [
            issue('warning', 'CUSTOM_SCENE_EMPTY', scene.id, {
              message: `${scene.src} draws nothing in ${scene.id}.`,
              hint: 'Check that `draw(t, api)` uses `api.ctx`, and that `t` is seconds in the whole video.',
            }),
          ]
        : []),
      ...describeProblem(scene, 'TEXT_CUT_OFF', (box) => findCutOff(box, frame), {
        verb: 'is cut off',
        hint: 'Use a smaller font, a shorter line, or move it in.',
      }),
      ...describeProblem(scene, 'TEXT_UNDER_APP_BUTTONS', (box) => findCovered(box, frame), {
        verb: 'sits where Instagram puts its own buttons and text',
        hint: `On a 1080x1920 frame, keep text between y ${Math.round(REELS_SAFE_AREA.top * 1920)} and ${Math.round(REELS_SAFE_AREA.bottom * 1920)}. To allow lower text, raise \`captions.byAspect["9:16"].maxBottomY\` in brand/design.json.`,
      }),
    ]
  })
}

function issue(
  severity: ProjectLintIssue['severity'],
  code: string,
  sceneId: string,
  text: { message: string; hint: string },
): ProjectLintIssue {
  return { severity, code, sceneId, ...text }
}

/** Report the longest stretch of time a problem lasts, with its worst piece of text. */
function describeProblem(
  scene: CustomSceneMeasurement,
  code: string,
  find: (box: TextBox) => Problem | undefined,
  words: { verb: string; hint: string },
): ProjectLintIssue[] {
  let best: { from: number; to: number; worst: Problem } | undefined
  let open: typeof best
  for (const { t, text } of scene.frames) {
    const worst = text
      .filter((box) => box.alpha >= 0.35 && box.sizePx >= 18 && box.text.trim())
      .map(find)
      .filter((p): p is Problem => p !== undefined)
      .sort((a, b) => b.px - a.px)[0]
    if (!worst) {
      open = undefined
      continue
    }
    open = open
      ? { from: open.from, to: t, worst: worst.px > open.worst.px ? worst : open.worst }
      : { from: t, to: t, worst }
    if (!best || open.to - open.from > best.to - best.from) best = open
  }
  if (!best || best.to - best.from < MIN_PROBLEM_SEC) return []
  const { from, to, worst } = best
  const label = worst.text.length > 40 ? `${worst.text.slice(0, 39)}…` : worst.text
  return [
    issue('warning', code, scene.id, {
      message: `"${label}" in ${scene.id} ${words.verb} from ${from.toFixed(1)}s to ${to.toFixed(1)}s (${Math.round(worst.px)}px past the ${worst.side}).`,
      hint: words.hint,
    }),
  ]
}

function isOffScreen(box: TextBox, frame: { width: number; height: number }): boolean {
  return box.right <= 0 || box.left >= frame.width || box.bottom <= 0 || box.top >= frame.height
}

function findCutOff(box: TextBox, frame: { width: number; height: number }): Problem | undefined {
  if (isOffScreen(box, frame)) return undefined
  return worstSide(box, { left: 0, right: frame.width, top: 0, bottom: frame.height }, 'edge')
}

function findCovered(
  box: TextBox,
  frame: { width: number; height: number; captionBottomPx: number },
): Problem | undefined {
  if (frame.height <= frame.width) return undefined
  if (isOffScreen(box, frame) || findCutOff(box, frame)) return undefined
  return worstSide(
    box,
    {
      left: frame.width * REELS_SAFE_AREA.left,
      right: frame.width * REELS_SAFE_AREA.right,
      top: frame.height * REELS_SAFE_AREA.top,
      bottom: Math.max(frame.height * REELS_SAFE_AREA.bottom, frame.captionBottomPx),
    },
    'limit',
  )
}

function worstSide(
  box: TextBox,
  area: { left: number; right: number; top: number; bottom: number },
  noun: string,
): Problem | undefined {
  const sides: Array<[string, number]> = [
    ['left', area.left - box.left],
    ['right', box.right - area.right],
    ['top', area.top - box.top],
    ['bottom', box.bottom - area.bottom],
  ]
  const [side, px] = sides.sort((a, b) => b[1] - a[1])[0] as [string, number]
  return px > SLACK_PX ? { text: box.text, side: `${side} ${noun}`, px } : undefined
}
