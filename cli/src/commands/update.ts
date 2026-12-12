import { SHOTBOOK_VERSION } from '@shotbook/shared'
import { CliError, info, ok, printSuccess, warn } from '../output.ts'
import { readBuildInfo, resolveShotbookRepoRoot, runCommand } from '../project.ts'
import { checkSkillSync, syncSkillsQuiet } from './skill.ts'

export interface UpdateOptions {
  check?: boolean
  force?: boolean
  json: boolean
}

function readGitHead(repoRoot: string): {
  shortCommit: string
  fullCommit: string
  branch: string
} {
  const shortRes = runCommand('git', ['rev-parse', '--short', 'HEAD'], repoRoot)
  const fullRes = runCommand('git', ['rev-parse', 'HEAD'], repoRoot)
  const branchRes = runCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoRoot)
  return {
    shortCommit: shortRes.status === 0 ? shortRes.stdout.trim() : '',
    fullCommit: fullRes.status === 0 ? fullRes.stdout.trim() : '',
    branch: branchRes.status === 0 ? branchRes.stdout.trim() : '',
  }
}

export function updateCommand(opts: UpdateOptions): void {
  const repo = resolveShotbookRepoRoot()
  const buildInfo = readBuildInfo()

  if (!repo?.hasGit) {
    const synced = opts.check ? { agents: [], folders: [] } : syncSkillsQuiet()
    const payload = {
      mode: 'standalone',
      version: SHOTBOOK_VERSION,
      ...(buildInfo?.commit ? { commit: buildInfo.commit } : {}),
      updated: false,
      syncedAgents: synced.agents,
      hint: 'Installed from npm: run `npm i -g shotbook@latest` (or use `npx -y shotbook@latest`) to update, then `shotbook skill`. From source: clone https://github.com/HustleBuddy/ShotBook.git and run `bun install && bun run build && bun run cli skill`.',
    }
    if (opts.json) {
      printSuccess(payload, true)
      return
    }
    if (!opts.check && synced.agents.length > 0) {
      ok(`Synced bundled Shotbook skill for ${synced.agents.join(', ')}`)
    }
    warn(payload.hint)
    return
  }

  const before = readGitHead(repo.repoRoot)
  const distMatchesHead = Boolean(
    !buildInfo?.commit || !before.shortCommit || buildInfo.commit === before.shortCommit,
  )

  if (opts.check) {
    const remoteRes = runCommand('git', ['ls-remote', 'origin', 'HEAD'], repo.repoRoot)
    const remoteFull = remoteRes.status === 0 ? (remoteRes.stdout.trim().split(/\s+/)[0] ?? '') : ''
    const remoteReachable = remoteRes.status === 0 && remoteFull.length > 0
    const upToDate = remoteReachable ? remoteFull === before.fullCommit : null
    const skillSync = checkSkillSync()

    const payload = {
      mode: 'git',
      repoRoot: repo.repoRoot,
      branch: before.branch,
      version: SHOTBOOK_VERSION,
      localCommit: before.shortCommit,
      ...(buildInfo?.commit ? { distCommit: buildInfo.commit } : {}),
      distMatchesHead,
      remoteReachable,
      ...(remoteFull ? { remoteCommit: remoteFull.slice(0, 7) } : {}),
      upToDate,
      skillSync,
    }
    if (opts.json) {
      printSuccess(payload, true)
      return
    }

    info(
      `Shotbook ${SHOTBOOK_VERSION} (${before.shortCommit || 'unknown'} on ${before.branch || 'HEAD'})`,
    )
    if (upToDate === true) ok('Local checkout matches origin/HEAD')
    else if (upToDate === false) {
      warn(
        `Update available (${before.shortCommit} -> ${remoteFull.slice(0, 7)}); run \`shotbook update\``,
      )
    } else {
      warn('Could not reach origin to check remote commits')
    }
    if (!distMatchesHead) {
      warn(
        `CLI dist (${buildInfo?.commit}) differs from HEAD (${before.shortCommit}); run \`bun run build\``,
      )
    }
    if (skillSync.status !== 'synced' && skillSync.status !== 'no-agents') {
      warn(`Agent skills are ${skillSync.status}; run \`shotbook skill\``)
    }
    return
  }

  const statusRes = runCommand('git', ['status', '--porcelain'], repo.repoRoot)
  const isDirty = statusRes.status === 0 && statusRes.stdout.trim().length > 0
  if (isDirty && !opts.force) {
    throw new CliError(
      'DIRTY_WORKTREE',
      `Shotbook checkout at ${repo.repoRoot} has uncommitted local changes.`,
      'Commit or stash local edits before pulling, or re-run `shotbook update --force` to rebuild and sync skills without pulling.',
    )
  }

  let pulled = false
  if (!isDirty) {
    const pullRes = runCommand('git', ['pull', '--ff-only'], repo.repoRoot)
    if (pullRes.status !== 0) {
      throw new CliError(
        'GIT_PULL_FAILED',
        `Couldn't fast-forward Shotbook checkout at ${repo.repoRoot}.`,
        pullRes.stderr.trim() ||
          pullRes.stdout.trim() ||
          'Check git remote/branch status and retry.',
      )
    }
    pulled = true
  }

  const installRes = runCommand('bun', ['install'], repo.repoRoot)
  if (installRes.status !== 0) {
    throw new CliError(
      'BUN_INSTALL_FAILED',
      'Installing Shotbook workspace dependencies failed.',
      installRes.stderr.trim() ||
        installRes.stdout.trim() ||
        'Run `bun install` in the Shotbook repo.',
    )
  }

  const buildRes = runCommand('bun', ['run', 'build'], repo.repoRoot)
  if (buildRes.status !== 0) {
    throw new CliError(
      'BUILD_FAILED',
      'Building Shotbook CLI bundle failed.',
      buildRes.stderr.trim() ||
        buildRes.stdout.trim() ||
        'Run `bun run build` in the Shotbook repo.',
    )
  }

  const synced = syncSkillsQuiet()
  const after = readGitHead(repo.repoRoot)
  const afterBuildInfo = readBuildInfo()

  const payload = {
    mode: 'git',
    repoRoot: repo.repoRoot,
    version: SHOTBOOK_VERSION,
    beforeCommit: before.shortCommit,
    afterCommit: after.shortCommit || afterBuildInfo?.commit || '',
    pulled,
    skippedPullBecauseDirty: isDirty,
    updated: before.fullCommit !== after.fullCommit,
    syncedAgents: synced.agents,
    skillFolders: synced.folders,
  }

  if (opts.json) {
    printSuccess(payload, true)
    return
  }

  if (isDirty) {
    warn(`Skipped \`git pull\` because ${repo.repoRoot} has local changes (--force)`)
  }
  const commitSummary =
    before.shortCommit && after.shortCommit && before.shortCommit !== after.shortCommit
      ? `${before.shortCommit} -> ${after.shortCommit}`
      : after.shortCommit || SHOTBOOK_VERSION
  ok(`Shotbook is built and synced (${commitSummary})`)
  if (synced.agents.length > 0) {
    info(`  Synced skill for: ${synced.agents.join(', ')}`)
  }
}
