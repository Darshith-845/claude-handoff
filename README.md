# claude-handoff

Replaces Claude Code's lossy auto-compaction with a structured handoff, for the long single-job sessions where you need one. Short chats are unaffected: nothing fires until the context passes the threshold.

## How it works

1. **Stop hook.** After each Claude reply, it reads the session's token count from the transcript. Once it passes the threshold (default 250K, below the ~367K where auto-compact fires on 1M-context models), Claude is made to write `.claude/handoff/HANDOFF.md` with fixed sections (Goal, Current state, Decisions, Verified facts, Assumptions, Done, Next steps, Open questions, Key files, Gotchas). It tells you to run `/clear` and then `/pickup`. If you keep going instead, it reminds you again every 60K tokens.
2. **`/pickup`.** In the fresh session, this loads the handoff, archives it, and confirms the goal and next step before working.
3. **SessionStart hook.** A new chat never loads the handoff automatically, so unrelated fresh chats stay clean. If an unfinished handoff exists, Claude only gets a one-line note that it's there.
4. **Safety net.** If auto-compaction fires anyway, the PreCompact hook makes its summary use the same structure, and the PostCompact hook saves a copy to `.claude/handoff/archive/`.
5. **`/handoff`.** Writes a handoff by hand, at any point you choose.

Hooks cannot run `/clear` themselves, so typing `/clear` is the one manual step.

## Install

Needs Node on your PATH (Caveman and Ponytail already require it).

```bash
node install.js              # default threshold 250K tokens
node install.js --at=150000  # hand off earlier
```

This copies the script to `~/.claude/hooks/handoff/` and the skills to `~/.claude/skills/`, and adds four hook entries to `~/.claude/settings.json`. Your existing settings are backed up first and your other hooks are kept. Restart Claude Code, then run `/hooks` to confirm the entries are there.

Uninstall: `node install.js --uninstall`

## Choosing the threshold

- **1M-context models (current default):** auto-compact fires near 367K. 250K hands off well before that, while the context is still clean. Lower values (150K to 200K) give better-quality handoffs and cheaper turns.
- **200K window** (older models, or `CLAUDE_CODE_DISABLE_1M_CONTEXT=1`): use `--at=140000`.
- Check your auto-compact point with `/autocompact`.

## Verify it on your machine

After a long-ish session, compare the hook's count with `/context`:

```bash
node ~/.claude/hooks/handoff/handoff.js --tokens ~/.claude/projects/<project>/<session-id>.jsonl
```

The two should roughly match. If the hook prints 0, the transcript format differs from what the script expects; check `.claude/handoff/.state/error.log` in the project.

## Files it creates in each project

`.claude/handoff/` holds `HANDOFF.md`, `archive/`, and `.state/`, and has its own `.gitignore` so none of it gets committed.
