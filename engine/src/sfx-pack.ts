const SAMPLE_RATE = 48_000

/** A sound's value from -1 to 1 at `t` seconds, given fresh noise from -1 to 1. */
type Voice = (t: number, noise: number) => number

const sine = (phase: number) => Math.sin(2 * Math.PI * phase)
const decay = (t: number, perSec: number) => Math.exp(-t * perSec)

/** Phase of a tone that slides from one pitch to another, both in Hz. */
function slide(t: number, fromHz: number, toHz: number, perSec: number): number {
  return toHz * t + ((fromHz - toHz) * (1 - decay(t, perSec))) / perSec
}

/** Let through noise around a pitch that moves over time. Filtering twice takes out the hiss. */
function sweptNoise(centerHz: (t: number) => number, width = 0.7): Voice {
  const stages = [
    { low: 0, band: 0 },
    { low: 0, band: 0 },
  ]
  return (t, noise) => {
    const f = 2 * Math.sin((Math.PI * centerHz(t)) / SAMPLE_RATE)
    return stages.reduce((input, stage) => {
      stage.low += f * stage.band
      stage.band += f * (input - stage.low - width * stage.band)
      return stage.band
    }, noise)
  }
}

/** Notes that each ring out, as [start seconds, Hz, loudness, decay per second]. */
function notes(list: Array<[number, number, number, number]>): Voice {
  return (t) => {
    let sum = 0
    for (const [at, hz, gain, fade] of list) {
      if (t >= at) sum += gain * sine(hz * (t - at)) * decay(t - at, fade)
    }
    return sum
  }
}

interface SoundRecipe {
  name: string
  use: string
  durationSec: number
  /** Loudest sample, from 0 to 1. Sharp sounds feel louder, so they peak lower. */
  peak: number
  voice: () => Voice
}

const RECIPES: SoundRecipe[] = [
  {
    name: 'whoosh',
    use: 'Scene changes',
    durationSec: 0.5,
    peak: 0.6,
    voice: () => {
      const air = sweptNoise((t) => 350 + 2600 * Math.sin(Math.PI * Math.min(1, t / 0.5)) ** 2)
      return (t, noise) => air(t, noise) * Math.sin((Math.PI * t) / 0.5) ** 3
    },
  },
  {
    name: 'riser',
    use: 'Building up to an answer',
    durationSec: 1.4,
    peak: 0.5,
    voice: () => {
      const air = sweptNoise((t) => 300 + 2200 * (t / 1.4) ** 2, 0.4)
      return (t, noise) => (air(t, noise) + 0.25 * sine(160 * t + 130 * t * t)) * (t / 1.4) ** 2.5
    },
  },
  {
    name: 'pop',
    use: 'Something small appears',
    durationSec: 0.14,
    peak: 0.55,
    voice: () => (t) => sine(slide(t, 1100, 330, 45)) * decay(t, 32),
  },
  {
    name: 'tick',
    use: 'List items and counters',
    durationSec: 0.05,
    peak: 0.35,
    voice: () => (t, noise) => (sine(2300 * t) + 0.35 * noise) * decay(t, 130),
  },
  {
    name: 'thud',
    use: 'Something heavy lands',
    durationSec: 0.4,
    peak: 0.8,
    voice: () => (t, noise) =>
      sine(slide(t, 170, 52, 28)) * decay(t, 11) + 0.18 * noise * decay(t, 110),
  },
  {
    name: 'ding',
    use: 'The right answer',
    durationSec: 1,
    peak: 0.4,
    voice: () =>
      notes([
        [0, 1174.7, 1, 5],
        [0, 2352, 0.35, 8],
        [0, 3890, 0.12, 14],
      ]),
  },
  {
    name: 'wrong',
    use: 'The wrong answer',
    durationSec: 0.45,
    peak: 0.45,
    voice: () => (t) => {
      const second = t >= 0.2
      const hz = second ? 147 : 185
      const local = second ? t - 0.2 : t
      return Math.tanh(3 * sine(hz * t)) * decay(local, 9) * Math.min(1, local / 0.004)
    },
  },
  {
    name: 'sparkle',
    use: 'A reveal or a win',
    durationSec: 0.9,
    peak: 0.35,
    voice: () =>
      notes([
        [0, 1318.5, 0.7, 9],
        [0.07, 1568, 0.75, 9],
        [0.14, 1975.5, 0.8, 8],
        [0.21, 2637, 1, 6],
      ]),
  },
]

export interface PackSound {
  name: string
  use: string
  durationSec: number
  wav: Uint8Array
}

/** Make Shotbook's starter sounds from maths, so projects need no downloads or licences. */
export function makeSfxPack(): PackSound[] {
  return RECIPES.map(({ name, use, durationSec, peak, voice }) => {
    const count = Math.round(durationSec * SAMPLE_RATE)
    const play = voice()
    let state = 20_011
    const samples = Float32Array.from({ length: count }, (_, i) => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
      const noise = state / 2 ** 31 - 1
      // A short fade at the end stops the click of a cut-off wave
      const fade = Math.min(1, (count - i) / (0.015 * SAMPLE_RATE))
      return play(i / SAMPLE_RATE, noise) * fade
    })
    const loudest = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
    return { name, use, durationSec, wav: encodeWav(samples, peak / loudest) }
  })
}

function encodeWav(samples: Float32Array, gain: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at)
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (const [i, value] of samples.entries()) {
    view.setInt16(44 + i * 2, Math.round(value * gain * 32_767), true)
  }
  return bytes
}
