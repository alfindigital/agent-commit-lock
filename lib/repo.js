'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CONFIG_NAME = 'agent-guard.json';
const LOCK_NAME = 'agent-lock.json';
const cache = new Map();

/**
 * The same facts read from the files themselves, for when git cannot be run from Node: Codex's Windows
 * sandbox denies Node the pipe it needs to read a child's output (EPERM).
 */
function infoFromFiles(dir) {
  for (let top = dir; ; top = path.dirname(top)) {
    const dotGit = path.join(top, '.git');
    if (fs.existsSync(dotGit)) {
      // a directory, or in a linked worktree or submodule a file that says "gitdir: <path>"
      const gitDir = fs.statSync(dotGit).isDirectory() ? dotGit
        : path.resolve(top, fs.readFileSync(dotGit, 'utf8').replace(/^gitdir:/, '').trim());
      const link = path.join(gitDir, 'commondir');
      return { top, gitDir, common: fs.existsSync(link) ? path.resolve(gitDir, fs.readFileSync(link, 'utf8').trim()) : gitDir };
    }
    if (path.dirname(top) === top) return null;
  }
}

/**
 * Git facts for the repo containing `dir`, or null when `dir` is not inside a work tree.
 * `common` is the shared .git directory (the same for every worktree), where config and lock live.
 */
function repoInfo(dir) {
  const key = path.resolve(dir);
  if (cache.has(key)) return cache.get(key);
  let info = null;
  try {
    const out = execFileSync('git', ['-C', key, 'rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    const [top, gitDir, common] = out.split(/\r?\n/);
    if (top) info = { top, gitDir: path.resolve(key, gitDir), common: path.resolve(key, common) };
  } catch (e) {
    // An exit status means git ran and said no. Without one, git could not be run at all.
    info = typeof e.status === 'number' ? null : infoFromFiles(key);
  }
  cache.set(key, info);
  return info;
}

/** The guard config of a repo ({requireLock}), or null when the repo is not guarded. */
function guardConfig(info) {
  if (!info) return null;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(info.common, CONFIG_NAME), 'utf8'));
    return cfg && typeof cfg === 'object' ? cfg : { requireLock: false };
  } catch (e) {
    return e.code === 'ENOENT' ? null : { requireLock: false };
  }
}

/** True while git is finishing a merge, cherry-pick or revert (a commit then takes no pathspec). */
function finishingOperation(info) {
  return ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some((f) => fs.existsSync(path.join(info.gitDir, f)));
}

module.exports = { repoInfo, guardConfig, finishingOperation, CONFIG_NAME, LOCK_NAME };
