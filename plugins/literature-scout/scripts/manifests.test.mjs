// Catches: a plugin that installs under different names or versions on Claude Code,
// Codex and Antigravity, or a skill folder the hosts cannot load. The person installing sees
// the wrong plugin id or a missing skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const plugin = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(plugin, "..", "..");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));

test("the host manifests agree and every skill folder is loadable", () => {
  const claude = json(join(plugin, ".claude-plugin", "plugin.json"));
  const codex = json(join(plugin, ".codex-plugin", "plugin.json"));
  for (const key of ["name", "version", "repository", "license"]) assert.equal(claude[key], codex[key], key);
  const antigravity = json(join(plugin, ".antigravity-plugin", "plugin.json"));
  for (const key of ["name", "version"]) assert.equal(claude[key], antigravity[key], `Antigravity ${key}`);
  assert.equal(claude.name, "literature-scout");

  const claudeMarket = json(join(repo, ".claude-plugin", "marketplace.json"));
  const codexMarket = json(join(repo, ".agents", "plugins", "marketplace.json"));
  assert.deepEqual(
    claudeMarket.plugins.map((p) => [p.name, p.source]),
    [[claude.name, "./plugins/literature-scout"]],
  );
  assert.deepEqual(
    codexMarket.plugins.map((p) => [p.name, p.source.path]),
    [[claude.name, "./plugins/literature-scout"]],
  );

  const skillsRoot = join(plugin, "skills");
  const folders = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  assert.ok(folders.length > 0);
  for (const folder of folders) {
    const file = join(skillsRoot, folder, "SKILL.md");
    assert.ok(existsSync(file), `${folder} has no SKILL.md`);
    const name = /^---\n(?:.*\n)*?name:\s*(\S+)\s*\n(?:.*\n)*?---/.exec(readFileSync(file, "utf8"))?.[1];
    assert.equal(name, folder, `${folder}/SKILL.md name`);
  }
});
