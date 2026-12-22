import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_BRAND,
  type PaceProfileName,
  type SceneInput,
  type SceneKind,
} from '@shotbook/shared'
import { resolveScenes } from '../src/align.ts'
import {
  MOTION_FEELS,
  renderTimelineScript,
  seededRandom,
  stepEndSec,
  type,
} from '../src/motion.ts'
import { planSceneMotion, resolvePaceProfile, sceneMotionContext } from '../src/scenes/plan.ts'
import { resolveSections } from '../src/sections.ts'
import { transcriptOf } from './helpers.ts'

const SCRIPT = 'marker alpha beta gamma delta marker two epsilon zeta eta theta iota'
const ITEMS = [{ text: 'Alpha' }, { text: 'Beta' }, { text: 'Gamma' }]
const LABELS = [
  { label: 'Alpha', value: 3 },
  { label: 'Beta', value: 7 },
]

/** Every kind Shotbook animates. Custom scenes draw their own motion. */
type PlannedKind = Exclude<SceneKind, 'custom'>

const KINDS: Record<PlannedKind, Partial<SceneInput>> = {
  headline: { lines: ['ALPHA BETA', 'GAMMA'], accentWords: ['gamma'], strikeWords: ['beta'] },
  chapter: { label: 'One', title: 'Alpha beta', subtitle: 'Gamma' },
  callout: { title: 'Alpha', items: ITEMS },
  list: { title: 'Alpha', items: ITEMS },
  comparison: { left: { title: 'Alpha' }, right: { title: 'Gamma' } },
  split: { left: { title: 'Alpha' }, right: { title: 'Gamma' } },
  barchart: { label: 'Alpha', items: LABELS },
  progress: { label: 'Alpha', value: 64 },
  gauge: { label: 'Alpha', value: 82 },
  flow: { items: LABELS },
  graph: { title: 'Alpha', items: LABELS },
  terminal: { lines: ['$ alpha', 'beta gamma'] },
  code: { lines: ['alpha()', 'beta()'] },
  chat: { items: [{ role: 'user', text: 'Alpha' }] },
  screen: { src: 'a.png', highlight: { x: 0, y: 0, width: 10, height: 10, atWord: 'gamma' } },
  browser: { src: 'a.png' },
  clip: { src: 'a.mp4' },
  broll: { src: 'a.mp4' },
  placeholder: { label: 'Record alpha' },
  endcard: { title: 'Alpha', subtitle: 'Beta', cta: 'Gamma' },
}

function planFor(
  inputs: SceneInput[],
  index: number,
  profile: PaceProfileName = 'punchy',
  sectionInputs = [] as Parameters<typeof resolveSections>[2],
) {
  const scenes = resolveScenes(inputs, transcriptOf(SCRIPT))
  const sections = resolveSections(scenes, DEFAULT_BRAND, sectionInputs)
  const context = sceneMotionContext(scenes, index, {
    brand: DEFAULT_BRAND,
    profile,
    width: 1080,
    height: 1920,
    sections,
  })
  const scene = scenes[index]
  if (!scene) throw new Error(`No scene ${index}`)
  return { context, plan: planSceneMotion(scene, context) }
}

describe('scene motion plans', () => {
  for (const [kind, input] of Object.entries(KINDS) as [PlannedKind, Partial<SceneInput>][]) {
    test(`${kind} moves, lands before it leaves, and starts on screen`, () => {
      const inputs: SceneInput[] = [
        { at: 'marker', kind, ...input },
        { at: 'marker two', kind, ...input },
      ]
      for (const profile of ['calm', 'standard', 'punchy'] as const) {
        const { context, plan } = planFor(inputs, 0, profile)
        expect(plan.steps.some((s) => s.verb === 'drift')).toBe(true)
        for (const step of plan.steps) {
          expect(Number.isFinite(step.at)).toBe(true)
          expect(step.at).toBeGreaterThanOrEqual(0)
          expect(step.at).toBeLessThan(context.durationSec)
        }
        // The still shows the finished scene, before any exit
        const leaving = plan.steps.find((s) => s.verb === 'exit')
        expect(plan.stillSec).toBeLessThan(leaving?.at ?? context.durationSec)
        const last = Math.max(...plan.steps.filter((s) => s.verb === 'enter').map(stepEndSec))
        expect(plan.stillSec).toBeGreaterThanOrEqual(Math.min(last, (leaving?.at ?? 9) - 0.021))
        // Something is visible on the video's very first frame
        const opening = plan.steps.filter((s) => ['enter', 'stamp'].includes(s.verb) && s.at === 0)
        expect(opening.some((s) => s.from.opacity === 1 || s.from.opacity === undefined)).toBe(true)
      }
    })
  }

  test('lands each headline word just before it is spoken', () => {
    const { plan } = planFor(
      [
        { at: 'marker', kind: 'broll', src: 'a.mp4' },
        { at: 'marker two', kind: 'headline', lines: ['MARKER TWO', 'EPSILON'] },
      ],
      1,
    )
    const at = (word: number) =>
      plan.steps.find((s) => s.target === `[data-w="${word}"] > .sb-w-in`)?.at
    expect(at(0)).toBe(0)
    expect(at(1)).toBeCloseTo(0.34, 2)
    expect(at(2)).toBeCloseTo(0.74, 2)
  })

  test('puts items on their cue words and falls back to even spacing', () => {
    const { plan } = planFor(
      [
        {
          at: 'marker',
          kind: 'callout',
          items: [
            { text: 'First thing', atWord: 'beta' },
            { text: 'Next thing', atWord: 'delta' },
            { text: 'Unsaid thing' },
          ],
        },
        { at: 'marker two', kind: 'headline' },
      ],
      0,
    )
    const times = [0, 1, 2].map(
      (i) => plan.steps.find((s) => s.target === `[data-cue-item="${i}"]`)?.at ?? -1,
    )
    expect(times[1]).toBeGreaterThan(times[0] as number)
    expect(times[2]).toBeGreaterThanOrEqual(times[1] as number)
    expect(times[1]).toBeLessThanOrEqual(1.6)
  })

  test('fills a long quiet scene with camera pushes, except on calm', () => {
    const quiet: SceneInput[] = [{ at: 'marker', kind: 'placeholder', label: 'Hold' }]
    const pushes = (profile: PaceProfileName) =>
      planFor(quiet, 0, profile).plan.steps.filter((s) => s.verb === 'push')
    expect(pushes('punchy').length).toBeGreaterThan(pushes('standard').length)
    expect(pushes('standard').length).toBeGreaterThan(0)
    expect(pushes('calm')).toEqual([])

    const { context, plan } = planFor(quiet, 0, 'punchy')
    const gaps = [...plan.changeSecs, context.durationSec].map((sec, i, all) =>
      i === 0 ? 0 : sec - (all[i - 1] as number),
    )
    expect(Math.max(...gaps)).toBeLessThanOrEqual(MOTION_FEELS.punchy.pushGapSec * 1.5 + 0.01)
  })

  test('finishes builds before a section wipe covers the scene', () => {
    const { context, plan } = planFor(
      [
        { at: 'marker', kind: 'list', title: 'Alpha', items: ITEMS, section: 'a' },
        { at: 'marker two', kind: 'headline', section: 'b' },
      ],
      0,
      'standard',
      [{ id: 'a' }, { id: 'b', theme: 'accent' }],
    )
    expect(context.wipeOutSec).toBe(0.4)
    const covered = context.durationSec - context.wipeOutSec
    for (const step of plan.steps.filter((s) => s.verb === 'enter')) {
      expect(stepEndSec(step)).toBeLessThanOrEqual(covered + 0.002)
    }
    expect(plan.stillSec).toBeLessThan(covered)
    expect(plan.steps.some((s) => s.verb === 'exit')).toBe(false)
  })

  test('counts letter stagger when working out when typing ends', () => {
    const typed = type('.x', 1, 0.5, 11)
    expect(stepEndSec(typed)).toBeCloseTo(1.46, 1)
  })

  test('only switches on for a pace profile or sections', () => {
    expect(resolvePaceProfile(DEFAULT_BRAND)).toBeUndefined()
    expect(resolvePaceProfile(DEFAULT_BRAND, [{ id: 'a' }])).toBe('standard')
    const calm = { ...DEFAULT_BRAND, pace: { ...DEFAULT_BRAND.pace, profile: 'calm' as const } }
    expect(resolvePaceProfile(calm, [{ id: 'a' }])).toBe('calm')
  })
})

describe('timeline script', () => {
  test('is paused, repeatable, and free of clocks and unseeded random', () => {
    const inputs: SceneInput[] = [{ at: 'marker', kind: 'headline', ...KINDS.headline }]
    const render = () => renderTimelineScript('scene-01', planFor(inputs, 0).plan.steps)
    const script = render()
    expect(render()).toBe(script)
    expect(script).toContain('gsap.timeline({ paused: true })')
    expect(script).toContain('window.__timelines["scene-01"] = tl')
    expect(script).not.toMatch(/Math\.random|Date|setTimeout|repeat|display|visibility/)
  })

  test('gives each scene its own drift, always from the same seed', () => {
    const [a, b] = [seededRandom(1), seededRandom(1)]
    const first = [a(), a(), a()]
    expect([b(), b(), b()]).toEqual(first)
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true)
    expect(seededRandom(2)()).not.toBe(first[0])
  })
})
