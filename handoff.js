#!/usr/bin/env node
// Claude Code handoff hooks: replace lossy auto-compaction with a structured
// handoff file that Claude writes before the context gets too full.
//
// One script handles four hook events (it reads hook_event_name from stdin):
//   Stop         -> when context passes the threshold, make Claude write HANDOFF.md
//   SessionStart -> on startup or /clear, mention a pending HANDOFF.md (one line; /pickup loads it)
//   PreCompact   -> safety net: if auto-compact still fires, make its summary structured
//   PostCompact  -> back up the compaction summary to the archive
//
// It never blocks or breaks a session: any error exits 0 and is logged.

const fs = require("fs");
const path = require("path");

const AT_TOKENS = num(process.env.HANDOFF_AT_TOKENS, 250000);
const REMIND_EVERY = num(process.env.HANDOFF_REMIND_EVERY, 60000);
const MAX_AGE_HOURS = num(process.env.HANDOFF_MAX_AGE_HOURS, 72);
const CONTEXT_CAP = 9500; // hook context strings are capped at 10,000 chars

const SECTIONS = `# Handoff: <one-line task name> (<date>)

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
- Things that wasted time or behave unexpectedly.`;

const RULES = `Rules for the handoff:
- Write it for a reader with zero context: the next session sees only this file.
- Keep "Verified facts" and "Assumptions" strictly separate. Never promote a guess to a fact.
- Be specific: paths, commands, function names, exact errors. No narration of the conversation.
- Keep it under about 150 lines. Prune anything finished and irrelevant.
- Overwrite any existing handoff file; do not append.`;

// Manual check: node handoff.js --tokens <transcript.jsonl>
if (process.argv[2] === "--tokens") {
  console.log(`${contextTokens(process.argv[3])} tokens (handoff threshold ${AT_TOKENS})`);
  process.exit(0);
}

main().catch((e) => logError(e)).finally(() => process.exit(0));

async function main() {
  const input = JSON.parse((await readStdin()) || "{}");
  const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const dir = path.join(projectDir, ".claude", "handoff");
  global.__handoffDir = dir;

  switch (input.hook_event_name) {
    case "Stop":
      return onStop(input, dir);
    case "SessionStart":
      return onSessionStart(input, dir);
    case "PreCompact":
      return onPreCompact();
    case "PostCompact":
      return onPostCompact(input, dir);
  }
}

// ---------- Stop: check context size, trigger the handoff ----------
function onStop(input, dir) {
  if (input.stop_hook_active) return; // we already made Claude continue once
  if (!input.transcript_path || !input.session_id) return;

  const tokens = contextTokens(input.transcript_path);
  const stateFile = path.join(dir, ".state", `${safe(input.session_id)}.json`);
  const state = readJson(stateFile) || {};

  if (tokens < AT_TOKENS) {
    // Context dropped (e.g. after a compaction): reset reminders.
    if (state.lastRemindedAt) rm(stateFile);
    return;
  }
  if (state.lastRemindedAt && tokens < state.lastRemindedAt + REMIND_EVERY) return;

  ensureDir(dir);
  writeJson(stateFile, { lastRemindedAt: tokens, at: new Date().toISOString() });

  const handoffPath = path.join(dir, "HANDOFF.md");
  const reason = [
    `Context is at about ${fmt(tokens)} tokens (handoff threshold ${fmt(AT_TOKENS)}).`,
    `Before the conversation degrades or auto-compacts, write a handoff file now.`,
    ``,
    `1. Write it to: ${handoffPath}`,
    `   Use exactly these sections:`,
    ``,
    SECTIONS,
    ``,
    RULES,
    ``,
    `2. Then reply to the user in at most three short lines: the handoff is saved; to continue in a fresh session, run /clear and then /pickup. If your previous message asked the user a question, repeat that question.`,
    `Do not start any new work in this session.`,
  ].join("\n");

  out({ decision: "block", reason });
}

// ---------- SessionStart: load the handoff into a fresh session ----------
function onSessionStart(input, dir) {
  const source = input.source || "startup";
  if (source !== "startup" && source !== "clear") return;

  const handoffPath = path.join(dir, "HANDOFF.md");
  if (!fs.existsSync(handoffPath)) return;

  const ageHours = (Date.now() - fs.statSync(handoffPath).mtimeMs) / 36e5;
  if (ageHours > MAX_AGE_HOURS) {
    out(context(
      "SessionStart",
      `A handoff file from ${Math.round(ageHours)} hours ago exists at ${handoffPath}. ` +
        `It may be stale. Do not read or act on it unless the user wants to continue that task (they can run /pickup).`
    ));
    return;
  }

  // Don't load it: a fresh chat may be for unrelated work. Only leave a pointer.
  // The user continues the old task explicitly with /pickup.
  const title = (fs.readFileSync(handoffPath, "utf8").split("\n").find((l) => l.startsWith("# ")) || "").slice(2).trim();
  const mins = Math.round(ageHours * 60);
  out(context(
    "SessionStart",
    `Note: an unfinished handoff from ${mins < 120 ? mins + " minutes" : Math.round(ageHours) + " hours"} ago exists at ${handoffPath}` +
      (title ? ` ("${title}")` : "") +
      `. Do not read or act on it unless the user wants to continue that task; they will usually run /pickup for that.`
  ));
}

// ---------- PreCompact: safety net if auto-compaction still fires ----------
function onPreCompact() {
  // Stdout becomes instructions for the compaction summary.
  process.stdout.write(
    [
      `Write the summary as a structured handoff with these sections:`,
      SECTIONS,
      RULES.replace(/- Overwrite.*$/m, "").trim(),
    ].join("\n\n")
  );
}

// ---------- PostCompact: keep a copy of the summary ----------
function onPostCompact(input, dir) {
  if (!input.compact_summary) return;
  ensureDir(dir);
  const file = path.join(dir, "archive", `compact-${stamp()}.md`);
  fs.writeFileSync(file, input.compact_summary);
}

// ---------- helpers ----------

// Tokens the next request re-sends: input + cache read + cache creation + output
// of the last main-conversation response (same definition Claude Code uses).
function contextTokens(transcriptPath) {
  const text = readTail(transcriptPath, 4 * 1024 * 1024);
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // partial first line
    if (entry.isSidechain) continue; // subagent traffic
    const u = entry.message && entry.message.usage;
    if (!u) continue;
    return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) +
      (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
  }
  return 0;
}

function readTail(file, bytes) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function ensureDir(dir) {
  fs.mkdirSync(path.join(dir, ".state"), { recursive: true });
  const gi = path.join(dir, ".gitignore");
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, "*\n"); // keep handoffs out of git
  fs.mkdirSync(path.join(dir, "archive"), { recursive: true });
}

function context(event, text) {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text.slice(0, CONTEXT_CAP) } };
}

function out(obj) { process.stdout.write(JSON.stringify(obj)); }
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } }
function writeJson(f, o) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); }
function rm(f) { try { fs.unlinkSync(f); } catch {} }
function num(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; }
function fmt(n) { return Math.round(n / 1000) + "K"; }
function safe(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, "_"); }
function stamp() { return new Date().toISOString().replace(/[:.]/g, "-"); }

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    if (process.stdin.isTTY) return resolve("");
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
  });
}

function logError(e) {
  try {
    const dir = global.__handoffDir;
    if (!dir) return;
    fs.mkdirSync(path.join(dir, ".state"), { recursive: true });
    fs.appendFileSync(path.join(dir, ".state", "error.log"), `${new Date().toISOString()} ${e && e.stack || e}\n`);
  } catch {}
}
