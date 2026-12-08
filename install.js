#!/usr/bin/env node
// Installs the handoff hooks for every project on this machine.
//   node install.js               install (or update)
//   node install.js --at=200000   install and set the handoff threshold in tokens
//   node install.js --uninstall   remove the hooks and the /handoff and /pickup skills
//
// Copies handoff.js to ~/.claude/hooks/handoff/, the skills to ~/.claude/skills/{handoff,pickup}/,
// and merges four hook entries into ~/.claude/settings.json (backed up first).

const fs = require("fs");
const os = require("os");
const path = require("path");

const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const hookDir = path.join(claudeDir, "hooks", "handoff");
const SKILLS = ["handoff", "pickup"];
const skillsRoot = path.join(claudeDir, "skills");
const settingsPath = path.join(claudeDir, "settings.json");
const scriptPath = path.join(hookDir, "handoff.js");
const command = `node "${scriptPath}"`;
const EVENTS = ["Stop", "SessionStart", "PreCompact", "PostCompact"];

const args = process.argv.slice(2);
const uninstall = args.includes("--uninstall");
const atArg = args.find((a) => a.startsWith("--at="));

const settings = readSettings();
backup();

if (uninstall) {
  removeOurHooks(settings);
  if (settings.env) delete settings.env.HANDOFF_AT_TOKENS;
  writeSettings(settings);
  fs.rmSync(hookDir, { recursive: true, force: true });
  for (const name of SKILLS) fs.rmSync(path.join(skillsRoot, name), { recursive: true, force: true });
  console.log("Removed the handoff hooks and the /handoff and /pickup skills. Restart Claude Code.");
  process.exit(0);
}

fs.mkdirSync(hookDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, "handoff.js"), scriptPath);
for (const name of SKILLS) {
  fs.mkdirSync(path.join(skillsRoot, name), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "skills", name, "SKILL.md"), path.join(skillsRoot, name, "SKILL.md"));
}

removeOurHooks(settings); // makes re-running the installer idempotent
settings.hooks = settings.hooks || {};
for (const event of EVENTS) {
  settings.hooks[event] = settings.hooks[event] || [];
  settings.hooks[event].push({ hooks: [{ type: "command", command }] });
}

if (atArg) {
  const n = parseInt(atArg.split("=")[1], 10);
  if (!(n >= 50000)) fail(`--at must be a token count of at least 50000, got "${atArg}"`);
  settings.env = settings.env || {};
  settings.env.HANDOFF_AT_TOKENS = String(n);
}

writeSettings(settings);
console.log(`Installed.
  Script:   ${scriptPath}
  Skills:   /handoff and /pickup in ${skillsRoot}
  Settings: ${settingsPath}
  Handoff threshold: ${(settings.env && settings.env.HANDOFF_AT_TOKENS) || "250000 (default)"} tokens
Restart Claude Code, then run /hooks to confirm the four entries are there.`);

function removeOurHooks(s) {
  if (!s.hooks) return;
  for (const event of Object.keys(s.hooks)) {
    s.hooks[event] = (s.hooks[event] || [])
      .map((group) => ({
        ...group,
        hooks: (group.hooks || []).filter((h) => !(h.command || "").includes(path.join("hooks", "handoff", "handoff.js"))),
      }))
      .filter((group) => group.hooks.length > 0);
    if (s.hooks[event].length === 0) delete s.hooks[event];
  }
  if (Object.keys(s.hooks).length === 0) delete s.hooks;
}

function readSettings() {
  if (!fs.existsSync(settingsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch (e) {
    fail(`Could not parse ${settingsPath} (${e.message}). Fix or move it, then re-run.`);
  }
}

function backup() {
  if (!fs.existsSync(settingsPath)) return;
  const dest = `${settingsPath}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.copyFileSync(settingsPath, dest);
  console.log(`Backed up settings to ${dest}`);
}

function writeSettings(s) {
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(s, null, 2) + "\n");
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
