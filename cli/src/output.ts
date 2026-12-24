import { AlignError } from '@shotbook/engine'
import type { ApiError } from '@shotbook/shared'

const stdoutTty = process.stdout.isTTY && !process.env.NO_COLOR
const stderrTty = process.stderr.isTTY && !process.env.NO_COLOR
const paintOut = (code: number) => (s: string) => (stdoutTty ? `\x1b[${code}m${s}\x1b[0m` : s)
const paintErr = (code: number) => (s: string) => (stderrTty ? `\x1b[${code}m${s}\x1b[0m` : s)

export const c = {
  green: paintOut(32),
  red: paintOut(31),
  yellow: paintOut(33),
  dim: paintOut(2),
  bold: paintOut(1),
  cyan: paintOut(36),
}

export const ok = (msg: string) => console.log(`${c.green('✓')} ${msg}`)
export const info = (msg: string) => console.log(msg)
export const warn = (msg: string) => console.log(`${c.yellow('⚠')} ${msg}`)

/** An error with an actionable code and fix hint for humans and agents. */
export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly hint?: string,
  ) {
    super(message)
  }

  static from(err: ApiError): CliError {
    return new CliError(err.code, err.message, err.hint)
  }
}

export function printSuccess<T extends Record<string, unknown>>(data: T, json: boolean): void {
  if (json) {
    console.log(JSON.stringify({ ok: true, data }))
  }
}

export function printError(err: unknown, json: boolean, verbose = false): void {
  const e =
    err instanceof CliError || err instanceof AlignError
      ? err
      : new CliError('UNEXPECTED', err instanceof Error ? err.message : String(err))
  if (json) {
    console.log(
      JSON.stringify({
        ok: false,
        error: { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}) },
      }),
    )
    return
  }
  console.error(`${paintErr(31)('✗')} ${e.message}`)
  if (e.hint) console.error(`\n  ${e.hint}`)
  if ((verbose || process.env.SHOTBOOK_DEBUG) && err instanceof Error && err.stack) {
    console.error(paintErr(2)(err.stack))
  }
}

export function table(rows: string[][]): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ANSI escape codes for column width
  const width = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length
  const widths: number[] = []
  for (const row of rows) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, width(cell))
    })
  }
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell + ' '.repeat((widths[i] ?? 0) - width(cell)))
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}
