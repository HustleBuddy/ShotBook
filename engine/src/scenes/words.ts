import type { ResolvedScene, TranscriptWord } from '@shotbook/shared'
import { normalizeToken } from '../align.ts'
import { escapeHtml } from '../html.ts'

/** One on-screen word that can land on its own. */
export interface DisplayWord {
  text: string
  line: number
  accent: boolean
  struck: boolean
}

export function headlineLines(scene: ResolvedScene): string[] {
  return scene.input.lines ?? (scene.input.title ? [scene.input.title] : [scene.at])
}

export function splitDisplayWords(scene: ResolvedScene, lines: string[]): DisplayWord[] {
  const accents = new Set((scene.input.accentWords ?? []).map(normalizeToken))
  const struck = new Set((scene.input.strikeWords ?? []).map(normalizeToken))
  return lines.flatMap((text, line) =>
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => ({
        text: word,
        line,
        accent: accents.has(normalizeToken(word)),
        struck: struck.has(normalizeToken(word)),
      })),
  )
}

/** Mark up words so each can move, underline, or get crossed out separately. */
export function renderLiveWords(words: DisplayWord[], trails: boolean): string[] {
  return words.map((w, i) => {
    const text = escapeHtml(w.text)
    // The text sits in an attribute, so nothing reads the word out three times
    const ghost = `<i class="sb-ghost" data-text="${text}" data-layout-ignore></i>`
    return [
      `<span class="sb-w${w.accent ? ' sb-accent' : ''}" data-w="${i}">`,
      w.accent && trails ? `${ghost}${ghost}` : '',
      `<span class="sb-w-in">${text}</span>`,
      w.accent && !w.struck ? '<i class="sb-underline"></i>' : '',
      w.struck ? '<i class="sb-strike"></i>' : '',
      '</span>',
    ].join('')
  })
}

/** Split text into letters for typed reveals. */
export function renderLetters(text: string): string {
  return [...text].map((ch) => `<span class="sb-ch">${escapeHtml(ch)}</span>`).join('')
}

/** Build digit columns that roll onto their final value. The final digit is the resting row. */
export function renderRollingNumber(text: string): string {
  const columns = [...text]
    .map((ch) => {
      if (!/\d/.test(ch)) return `<span>${escapeHtml(ch)}</span>`
      const final = Number(ch)
      const rows = Array.from({ length: 10 }, (_, i) => `<b>${(final - i + 10) % 10}</b>`).join('')
      return `<span class="sb-roll"><span class="sb-roll-strip">${rows}</span></span>`
    })
    .join('')
  return `<span class="sb-num" role="img" aria-label="${escapeHtml(text)}" data-layout-ignore>${columns}</span>`
}

/** Match display tokens to spoken words in order. Tokens nobody says come back undefined. */
export function findSpokenSecs(
  tokens: string[],
  words: TranscriptWord[],
): Array<number | undefined> {
  const spoken = words.map((w) => normalizeToken(w.word))
  let cursor = 0
  return tokens.map((token) => {
    const wanted = normalizeToken(token)
    const hit = wanted ? spoken.indexOf(wanted, cursor) : -1
    if (hit < 0) return undefined
    cursor = hit + 1
    return words[hit]?.startSec
  })
}
