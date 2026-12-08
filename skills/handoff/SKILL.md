---
name: handoff
description: Write a structured handoff of the current work to .claude/handoff/HANDOFF.md so a fresh session can continue it after /clear.
disable-model-invocation: true
---

Write a handoff of the current work so a fresh session can pick it up with no other context.

Write it to `.claude/handoff/HANDOFF.md` in the project root. Overwrite the file if it exists. Create the folder if needed.

Use exactly these sections:

```markdown
# Handoff: <one-line task name> (<date>)

## Goal
What "done" looks like, in one or two sentences.

## Current state
What works right now, what is broken right now, and where the work stopped.

## Decisions made (and why)
- Decision. Reason. Alternatives rejected.

## Verified facts
- Things confirmed by reading code or running commands. Include file paths, commands, exact error strings.

## Assumptions (not verified)
- Things believed but not checked. The next session must verify these before relying on them.

## Done
- [x] ...

## Next steps
1. Concrete, ordered, small enough to start immediately.

## Open questions / blockers
- ...

## Key files
- path/to/file: why it matters

## Gotchas
- Things that wasted time or behave unexpectedly.
```

Rules:
- Write it for a reader with zero context: the next session sees only this file.
- Keep "Verified facts" and "Assumptions" strictly separate. Never promote a guess to a fact.
- Be specific: paths, commands, function names, exact errors. No narration of the conversation.
- Keep it under about 150 lines.

If the user passed extra instructions with the command, apply them: $ARGUMENTS

Then tell the user in at most three short lines that the handoff is saved, and that to continue in a fresh session they run /clear and then /pickup.
