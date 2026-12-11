// Runs every *.test.mjs and *.test.ts file in the repository with `node --test`.
// Coordinator-parity tests compare against this checkout's own coordinator scripts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [];
(function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(file);
    else if (/\.test\.(?:mjs|ts)$/.test(entry.name)) files.push(path.relative(root, file));
  }
})(root);
const env = {
  ...process.env,
  READCUBE_TEST_COORDINATOR_DIRECTORY: path.join(
    root,
    "plugins/literature-scout/skills/readcube-discovery-intake/scripts",
  ),
};
const result = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files.sort()], {
  cwd: root,
  env,
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
