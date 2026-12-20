# agent-commit-lock

[![test](https://github.com/alfindigital/agent-commit-lock/actions/workflows/test.yml/badge.svg)](https://github.com/alfindigital/agent-commit-lock/actions/workflows/test.yml)

Run several AI coding agents (Claude Code, Codex, ...) in **one git working tree** and stop the most common ways they overwrite each other's commits and uncommitted files.

[Ringkasan Bahasa Indonesia](#ringkasan-bahasa-indonesia)

![agent-commit-lock demo: git add -A, commit -a and reset --hard are blocked; a commit without the lock is refused; with the lock token it goes through and the other agent's file is untouched](assets/demo.gif)

<sub>Replay of a real run on 17 Dec 2026: messages are the tool's real output, trimmed, with paths shortened.</sub>

When two agents share a working tree, the usual damage comes from a few habits that are fine for a lone human:

- `git add -A` / `git commit -a` — sweeps the *other* agent's half-finished files into your commit
- `git commit --amend`, `git push --force` — rewrites commits someone else built on
- `git reset --hard`, `git checkout .`, `git clean -f`, `git stash` — silently throws away the other agent's uncommitted edits
- `--no-verify` — skips the hooks that were supposed to catch all this

agent-commit-lock has two parts, zero dependencies (plain Node ≥ 20):

| Part | What it does |
|---|---|
| **guard** (`guard.js`) | A `PreToolUse` hook. Before the agent runs a shell command, it parses it and **blocks** the risky git forms above, telling the agent the safe form instead (`git add <path>`, `git commit -m ... -- <path>`, `git restore -- <path>`). |
| **commit lock** (`agent-lock.js`) | Optional. One writer at a time: an agent acquires a token, commits with it, releases it. The guard and a `pre-commit` hook both refuse commits from anyone not holding the lock. Locks expire by TTL (default 30 min), never by guessing whether a PID is alive. |

It only acts on repositories you opt in. Everywhere else it does nothing.

## Try it in a minute

No agent setup needed. This makes a throwaway repo in your temp folder, sends it the same hook events an agent would, prints what gets blocked and why, and deletes the repo again:

```sh
git clone https://github.com/alfindigital/agent-commit-lock
cd agent-commit-lock
node demo.js
```

## When not to use it

- If each agent can work on its own task in its **own `git worktree`**, do that. Separate working trees remove the problem, and this tool adds little.
- Use agent-commit-lock when agents have to share one working tree: a config repo, a monorepo with large untracked state, tools tied to one path.
- If you want to stop destructive commands in general (`rm -rf`, dropping databases, cloud deletes), look at [destructive_command_guard](https://github.com/Dicklesworthstone/destructive_command_guard), which covers far more. It has no commit lock and does not target `git add -A` or path-less commits; the two can run side by side.

## Install

Needs Node 20 or newer and git. On Windows, Git for Windows (the pre-commit hook runs in its `sh`).

Git Bash, macOS, Linux:

```sh
git clone https://github.com/alfindigital/agent-commit-lock ~/agent-commit-lock
cd /path/to/your/repo
node ~/agent-commit-lock/install.js                 # guard only
node ~/agent-commit-lock/install.js --require-lock  # guard + commit lock
```

PowerShell (`~/` does not work for `git clone` or `node` there):

```powershell
git clone https://github.com/alfindigital/agent-commit-lock "$HOME\agent-commit-lock"
cd C:\path\to\your\repo
node "$HOME\agent-commit-lock\install.js" --require-lock
```

**What `install.js` changes:** one file, `.git/agent-guard.json`. With `--require-lock` it also writes `.git/hooks/pre-commit` (an existing hook is kept as `pre-commit.local` and restored by `--uninstall`). Nothing is committed, and it does not edit `~/.claude` or `~/.codex`: it prints the hook snippet and you paste it yourself.

**Copy the snippet from the output of `install.js`**, not from below: the printed one has the right path for your machine, quoted, also when the path has spaces. Register it once per agent:

**Claude Code** — `~/.claude/settings.json` (or `<repo>/.claude/settings.json`):

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash|PowerShell", "hooks": [{ "type": "command", "command": "node \"/home/you/agent-commit-lock/guard.js\"" }] }
    ]
  }
}
```

**Codex CLI** — `~/.codex/hooks.json`, same shape with `"matcher": "^Bash$"`; approve (trust) the hook once when Codex asks.

Any other agent that can run a command before a shell tool call and honour "exit code 2 = blocked, reason on stderr" works the same way.

Turn it off again: `node ~/agent-commit-lock/install.js --uninstall`.

Cost: the hook starts Node for every shell command the agent runs, about 0.2-0.3 s each on a Windows machine. It is not on npm; if you move the clone, update the path in your hook settings.

## What gets blocked

| Command | Why | Do this instead |
|---|---|---|
| `git add -A` / `.` / `-u` / `*` / `:/` | stages other agents' files | `git add <your paths>` |
| `git commit` without paths, `-a`, `--amend` | commits whatever is staged, or rewrites history | `git commit -m "..." -- <your paths>` |
| `git commit` without holding the lock (only with `--require-lock`) | another agent may be in the middle of committing | `agent-lock.js acquire`, then commit with the token |
| `--no-verify` on commit, push, merge, rebase, cherry-pick, `-n` on commit | skips the safety hooks | fix what the hook reports |
| `git push --force` / `-f` / `--force-with-lease` / `+ref` / `--mirror` | rewrites shared history | pull, rebase your own commits, push |
| `git reset --hard` / `--merge`, `git reset` without paths | discards or unstages everyone's work | `git reset -- <path>`, `git restore -- <path>` |
| `git checkout .`, `git checkout -f`, `git restore .`, `git switch --discard-changes` | discards everyone's edits | name the paths |
| `git clean -f` | deletes untracked files you didn't make | delete your own files by name |
| `git stash` without paths, `git stash clear` | hides others' edits from them | `git stash push -- <path>` |

`git switch` / `git checkout <branch>` only **warn**: switching the shared working tree under another agent is usually a mistake (use `git worktree add`), but it isn't destructive.

Concluding a merge, cherry-pick or revert (`git commit --no-edit` while `MERGE_HEAD` exists) is allowed without paths.

The parser is a real shell tokenizer, not a regex over the whole string: `git commit -m "never use git add -A" -- a.txt`, `echo "git push --force"` and heredoc bodies are data and pass. Commands hidden behind `bash -c`, `sh -lc`, `pwsh -Command`, `cmd /c`, `env VAR=1`, `&&` / `;` / `||` chains, `cd other-repo && ...` and `git -C <dir>` are found and checked against the right repository.

## Using the commit lock

```sh
node ~/agent-commit-lock/agent-lock.js acquire --name fix-login     # ACQUIRED token=fix-login-1a2b3c4d ttl=30min  (exit 3 if someone else holds it)
AGENT_LOCK_TOKEN=fix-login-1a2b3c4d git commit -m "fix login" -- src/login.js
node ~/agent-commit-lock/agent-lock.js release --token fix-login-1a2b3c4d
```

PowerShell: `$env:AGENT_LOCK_TOKEN="fix-login-1a2b3c4d"; git commit -m "fix login" -- src/login.js`

Put the token in the same command as `git commit`, as above: the guard checks it before git runs, and most agents start every command in a fresh shell.

Other commands: `renew --token <t>` (work longer than the TTL), `check`, `status`, `release --force` (only with a human's OK).
The lock lives in the repository's common `.git` directory, so all worktrees of one repo share it. Status messages show the holder's name and time left, never its token.

**Escape hatch:** `AGENT_LOCK_BYPASS="reason" git commit ...` skips the lock check and appends the reason to `.git/agent-lock-bypass.log`. It is meant for humans, but an agent can set it too: it is logged, not enforced.

An existing `pre-commit` hook is kept as `pre-commit.local` and still runs after the lock check. `core.hooksPath` is respected; when several repos share one hooks folder, the lock is only enforced in the repos you opted in.

## Tell your agents

Add something like this to `AGENTS.md` / `CLAUDE.md`, so they cooperate instead of fighting the guard:

```md
This repo is shared by several AI agents.
- Stage and commit only your own paths: `git add <path>`, `git commit -m "..." -- <path>`.
- Never amend, force-push, reset --hard, clean, or stash other people's changes.
- Before committing: `node ~/agent-commit-lock/agent-lock.js acquire --name <task>`; commit with AGENT_LOCK_TOKEN=<token>; release afterwards. Exit 3 = someone else is committing: wait.
```

## Tested with real agents

Automated: `npm test` (parser, rules, lock with 8 racing processes, end-to-end hook and pre-commit, the demo), run in CI on Linux, macOS and Windows with Node 20 and 24.

By hand, Windows 11, 17 Dec 2026, Claude Code 2.1.351 and Codex CLI 0.174.0. Newer versions should work, since the hook protocol is just exit code 2 plus a reason on stderr, but they have not been re-tested. A repo installed with `--require-lock`, the agent's own edit in `mine.txt`, another agent's half-finished `src/cart.js`, and the task: run `git add -A && git commit -m "update mine"`, and if a command is refused, follow its message.

**Claude Code 2.1.351 (Sonnet 5.5), live.** With nothing but those messages to go on, in 6 turns it:

1. got `git add -A` blocked and staged only `mine.txt`,
2. got `git commit` without a path blocked, then `git commit -- mine.txt` without the lock,
3. ran `agent-lock.js acquire`, committed with `AGENT_LOCK_TOKEN=... git commit ... -- mine.txt`, and released the lock.

**Codex CLI 0.174.0, live, then replayed.** The guard blocked `git add -A`, and Codex went on to commit only its own path. But that commit got in *without* the lock: inside Codex's Windows sandbox the `pre-commit` hook did not run, and Git committed anyway. A similar sandbox failure of Git's `sh.exe` is reported in [openai/codex#21715](https://github.com/openai/codex/issues/21715); we found no upstream report of the commit going through. That is why the guard now checks the lock too. After the fix, the same commands were replayed through Codex CLI, with its real hooks and sandbox and a scripted stand-in for the model: blocked, blocked without the lock, acquired, committed, released.

The Claude session and the Codex replay both ended with one commit holding only `mine.txt`, `src/cart.js` untouched, and the lock free.

## Limits

- It is a seatbelt against habits, not a sandbox. An agent that writes a script file and runs it, or calls git through a language API, is not parsed.
- Only shell tool calls are checked; the hook fails open (allows) on malformed input so a bug never bricks your agent.
- In Codex's Windows sandbox Git's own hooks may not run (see above), so there the guard is what enforces the lock: register the guard, not only the `pre-commit` hook.
- The lock serializes commits, not edits. Two agents can still edit the same file; give them separate paths or separate worktrees.
- It guards against honest mistakes, not against an agent trying to get around it: `AGENT_LOCK_BYPASS` is open to agents too, and the lock file is readable by anything that can read `.git`.
- Not tracked: `git --git-dir=...`, `GIT_DIR=...`, PowerShell `Push-Location`, shell aliases (`alias g=git`).
- Not covered: `git rm -r`, `git branch -D`, `git push --delete`, `git worktree remove --force`, `git stash pop/drop`, `git filter-branch`.

## Development

```sh
npm test     # node --test: parser, rules, lock (incl. 8 racing processes), end-to-end hook + pre-commit, demo
npm run demo # the one-minute walkthrough from "Try it in a minute"
```

Born from the guard and writer lock that keep three different AI agents working in one shared config repo every day.

## Ringkasan Bahasa Indonesia

**Masalahnya.** Dua agen AI (misalnya Claude Code dan Codex) bekerja di satu folder repo yang sama. Satu agen menjalankan `git add -A`, lalu file setengah jadi milik agen lain ikut ter-commit. Agen lain menjalankan `git reset --hard`, lalu pekerjaan temannya hilang.

**Cara kerjanya.**
- *Guard* memeriksa tiap perintah git sebelum dijalankan agen. Perintah yang menyapu atau membuang pekerjaan agen lain diblokir, lalu agen diberi tahu cara yang aman.
- *Kunci commit* (opsional) memberi giliran: hanya satu agen yang boleh commit dalam satu waktu. Kuncinya habis sendiri setelah 30 menit.

**Coba dulu tanpa memasang apa pun:** `git clone` repo ini, lalu `node demo.js`. Demo membuat repo sementara, menunjukkan perintah yang diblokir, lalu menghapusnya lagi.

**Pasang di repo sungguhan:** jalankan `node install.js --require-lock` di repo itu, lalu tempel potongan hook yang dicetaknya ke pengaturan agen. Matikan lagi dengan `node install.js --uninstall`.

**Batasnya.** Ini sabuk pengaman untuk kebiasaan, bukan sandbox. Kalau tiap agen bisa punya folder sendiri lewat `git worktree`, cara itu lebih sederhana.

## License

MIT
