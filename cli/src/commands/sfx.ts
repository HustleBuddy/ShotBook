import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeSfxPack } from '@shotbook/engine'
import { CliError, info, ok, printSuccess } from '../output.ts'
import { resolveProjectDir } from '../project.ts'

export function sfxCommand(opts: {
  action?: string
  force: boolean
  projectDir?: string
  json: boolean
}): void {
  if (opts.action !== 'init') {
    throw new CliError(
      'UNKNOWN_SFX_ACTION',
      opts.action ? `There's no \`shotbook sfx ${opts.action}\`.` : 'Say what to do with sounds.',
      'Run `shotbook sfx init` to add the starter sound pack.',
    )
  }
  const sfxDir = join(resolveProjectDir(opts.projectDir), 'sfx')
  const { created, kept } = writeSfxPack(sfxDir, opts.force)
  if (opts.json) {
    printSuccess({ sfxDir, created, kept: kept.map((sound) => sound.name) }, true)
    return
  }
  const count = (n: number) => `${n} sound${n === 1 ? '' : 's'}`
  ok(`Added ${count(created.length)} to ${sfxDir}`)
  for (const sound of created) info(`  ${sound.name.padEnd(9)} ${sound.use}`)
  if (kept.length > 0) {
    info(`  Kept ${count(kept.length)} you already had. Use --force to replace them.`)
  }
}

/** Write the starter sounds, leaving any file that is already there unless forced. */
export function writeSfxPack(sfxDir: string, force = false) {
  mkdirSync(sfxDir, { recursive: true })
  const pack = makeSfxPack().map(({ wav, ...sound }) => {
    const file = join(sfxDir, `${sound.name}.wav`)
    const write = force || !existsSync(file)
    if (write) writeFileSync(file, wav)
    return { sound, write }
  })
  return {
    created: pack.filter((p) => p.write).map((p) => p.sound),
    kept: pack.filter((p) => !p.write).map((p) => p.sound),
  }
}
