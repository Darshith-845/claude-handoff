---
name: pickup
description: Continue earlier work from the handoff file in .claude/handoff/HANDOFF.md.
disable-model-invocation: true
---

Continue the task described in the handoff file `.claude/handoff/HANDOFF.md` in the project root.

1. Read the file. If it doesn't exist, look for the newest `HANDOFF-*.md` in `.claude/handoff/archive/` and say which one you're using. If neither exists, say so and stop.
2. Move the file into `.claude/handoff/archive/` with a timestamped name such as `HANDOFF-2026-12-09T01-55.md`, so it isn't picked up twice.
3. Treat "Verified facts" as reliable, but re-check anything you are about to change. Verify every item under "Assumptions" before relying on it.
4. Reply in a few lines: the goal, where the work stopped, and the first next step you will take. Then wait for the user to confirm, unless they gave direction with the command: $ARGUMENTS
