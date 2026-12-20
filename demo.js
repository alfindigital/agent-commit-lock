#!/usr/bin/env node
/**
 * Try agent-commit-lock in about a minute, without registering any agent hook.
 *
 *   node demo.js
 *
 * Makes a throwaway repo in your temp folder, turns the guard and the commit lock on there, and sends
 * the same hook events an agent would send. Your own repos and agent settings are not touched.
 * The throwaway repo is deleted at the end.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = __dirname;
const DEMO_ENV = {
  ...process.env,
  AGENT_LOCK_TOKEN: '', AGENT_LOCK_BYPASS: '',
  GIT_AUTHOR_NAME: 'demo', GIT_AUTHOR_EMAIL: 'demo@example.invalid',
  GIT_COMMITTER_NAME: 'demo', GIT_COMMITTER_EMAIL: 'demo@example.invalid',
};

const git = (repo, args, env = {}) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...DEMO_ENV, ...env } });
const node = (script, args, input) => spawnSync(process.execPath, [path.join(ROOT, script), ...args], { encoding: 'utf8', input, env: DEMO_ENV });

/** Send one shell command to guard.js the way Claude Code or Codex would. */
function agentRuns(repo, command) {
  const r = node('guard.js', [], JSON.stringify({ tool_name: 'Bash', cwd: repo, tool_input: { command } }));
  return { blocked: r.status === 2, reason: r.stderr.trim().split('\n')[0].replace(/^agent-commit-lock: /, '') };
}

function main(out = (s) => process.stdout.write(`${s}\n`)) {
  try { execFileSync('git', ['--version'], { stdio: 'ignore' }); } catch {
    out('git was not found on PATH; install git first.');
    return 1;
  }
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-commit-lock-demo-')));
  let failures = 0;
  const expect = (label, command, shouldBlock) => {
    const r = agentRuns(repo, command);
    const ok = r.blocked === shouldBlock;
    if (!ok) failures++;
    out(`${ok ? '  ok ' : '  !! '} ${r.blocked ? 'BLOCKED' : 'allowed'}  ${command}`);
    if (r.blocked) out(`             ${r.reason}`);
    return r;
  };
  try {
    git(repo, ['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(repo, 'README.md'), 'demo\n');
    git(repo, ['add', 'README.md']);
    git(repo, ['commit', '-q', '-m', 'init', '--', 'README.md']);
    const inst = node('install.js', [repo, '--require-lock']);
    if (inst.status !== 0) { out(`install.js failed: ${inst.stderr || inst.stdout}`); return 1; }

    // Two agents share this working tree. Ours changed mine.txt; another agent is halfway through cart.js.
    fs.writeFileSync(path.join(repo, 'mine.txt'), 'my change\n');
    fs.writeFileSync(path.join(repo, 'cart.js'), '// another agent, half done\n');

    out(`Throwaway repo: ${repo}`);
    out('Our agent changed mine.txt. Another agent is halfway through cart.js.\n');
    out('1. Habits that would sweep up or throw away the other agent\'s work:');
    expect('add all', 'git add -A', true);
    expect('commit all', 'git commit -am "update"', true);
    expect('reset', 'git reset --hard', true);
    expect('stash', 'git stash', true);
    expect('force push', 'git push --force', true);
    expect('hidden in a chain', 'cd . && bash -c "git add ."', true);

    out('\n2. The safe forms the block messages point to:');
    expect('add own path', 'git add mine.txt', false);
    git(repo, ['add', 'mine.txt']);
    expect('commit without the lock', 'git commit -m "update mine" -- mine.txt', true);

    out('\n3. Take the commit lock, commit with its token, release it:');
    const acq = node('agent-lock.js', ['acquire', '-C', repo, '--name', 'demo']);
    const token = (/token=(\S+)/.exec(acq.stdout) || [])[1];
    if (!token) { out(`acquire failed: ${acq.stdout}${acq.stderr}`); return 1; }
    out(`  ok  ${acq.stdout.split('\n')[0]}`);
    const other = node('agent-lock.js', ['acquire', '-C', repo, '--name', 'other-agent']);
    out(`  ${other.status === 3 ? 'ok ' : '!! '} a second agent asking now gets: ${other.stdout.trim()}`);
    if (other.status !== 3) failures++;
    const cmd = `AGENT_LOCK_TOKEN=${token} git commit -m "update mine" -- mine.txt`;
    expect('commit with token', cmd, false);
    const done = git(repo, ['commit', '-q', '-m', 'update mine', '--', 'mine.txt'], { AGENT_LOCK_TOKEN: token });
    if (done.status !== 0) { failures++; out(`  !!  git commit failed: ${done.stderr}`); }
    const rel = node('agent-lock.js', ['release', '-C', repo, '--token', token]);
    out(`  ok  ${rel.stdout.trim()}`);

    const committed = git(repo, ['show', '--name-only', '--format=', 'HEAD']).stdout.trim();
    const untouched = git(repo, ['status', '--porcelain', '--', 'cart.js']).stdout.trim();
    out('\nResult:');
    out(`  last commit contains: ${committed || '(nothing)'}`);
    out(`  the other agent's cart.js: ${untouched.startsWith('??') ? 'still there, uncommitted, untouched' : untouched || 'missing!'}`);
    if (committed !== 'mine.txt' || !untouched.startsWith('??')) failures++;
    out(failures ? `\n${failures} step(s) did not behave as expected.` : '\nAll steps behaved as expected. Next: README "Install" to guard a real repo.');
    return failures ? 1 : 0;
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

if (require.main === module) process.exitCode = main();

module.exports = { main };
