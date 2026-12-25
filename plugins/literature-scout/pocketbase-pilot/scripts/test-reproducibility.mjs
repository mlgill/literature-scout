// One local acceptance entrypoint. No production credentials or library calls.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { absolute, verifyBinary, newDirectory, writeNew, inventory, digest } from "./deployment.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const pkg = path.join(root, "plugins/literature-scout"),
  pilot = path.join(pkg, "pocketbase-pilot"),
  skill = path.join(pkg, "skills/discovery-intake");
const tests = (dir) =>
  fs
    .readdirSync(dir)
    .filter((n) => /\.test\.(?:mjs|ts)$/.test(n))
    .filter((n) => process.env.READCUBE_KOPIA_TEST_BINARY || !n.startsWith("kopia-"))
    .sort()
    .map((n) => path.join(dir, n));
// TAP output lets a skipped test fail the gate: every prerequisite is supplied here.
const nodeTests = (dir) => ["--test", "--test-reporter=tap", ...tests(dir)];
export function verificationChecks(binary) {
  return [
    ["research-brief", process.execPath, nodeTests(path.join(pkg, "skills/research-brief/scripts")), root],
    ["research-brief-browser", process.execPath, nodeTests(path.join(pkg, "test")), root],
    ["coordinator", process.execPath, nodeTests(path.join(skill, "scripts")), root],
    ["project-scripts", process.execPath, nodeTests(path.join(pkg, "scripts")), root],
    ["repository-scripts", process.execPath, nodeTests(path.join(root, "scripts")), root],
    ["pocketbase", process.execPath, nodeTests(path.join(pilot, "scripts")), root],
    [
      "offline-migrations",
      process.execPath,
      [path.join(pilot, "scripts/offline-test.mjs"), "test-offline", binary],
      root,
    ],
    ["ranking", "uv", ["run", "--no-project", "plugins/literature-scout/scripts/test-discovery-rank.py"], root],
    ["legacy-feeds", "uv", ["run", "--no-project", "plugins/literature-scout/scripts/test-discovery-feeds.py"], root],
  ];
}
export function verifyReproducibility(binary, output) {
  absolute(binary);
  absolute(output);
  verifyBinary(binary);
  newDirectory(output);
  const env = {};
  for (const key of [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "TERM",
    "TMPDIR",
    "TZ",
    "PLAYWRIGHT_BROWSERS_PATH",
  ])
    if (Object.hasOwn(process.env, key)) env[key] = process.env[key];
  env.READCUBE_TEST_POCKETBASE_BINARY = binary;
  env.READCUBE_TEST_COORDINATOR_DIRECTORY = path.join(skill, "scripts");
  if (process.env.READCUBE_KOPIA_TEST_BINARY)
    env.READCUBE_KOPIA_TEST_BINARY = absolute(process.env.READCUBE_KOPIA_TEST_BINARY);
  const checks = verificationChecks(binary);
  const results = [];
  for (const [name, command, args, cwd] of checks) {
    const result = spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    const log = String(result.stdout ?? "") + "\n" + String(result.stderr ?? "");
    writeNew(path.join(output, name + ".log"), log, 0o600);
    const row = {
      name,
      status: result.error
        ? "launch-failed"
        : result.status !== 0
          ? "fail"
          : /^# skipped [1-9]/m.test(log)
            ? "skipped"
            : "pass",
      exit_code: result.status,
      log_sha256: digest(log),
    };
    results.push(row);
    console.log(JSON.stringify(row));
    if (row.status !== "pass") break;
  }
  const directories = [
    "scripts",
    "plugins/literature-scout/test",
    "plugins/literature-scout/scripts",
    "plugins/literature-scout/config",
    "plugins/literature-scout/pocketbase-pilot",
    "plugins/literature-scout/skills",
  ];
  const source_files = directories.flatMap((directory) =>
    inventory(path.join(root, directory))
      .filter((row) => !row.path.split(path.sep).includes("__pycache__"))
      .map((row) => ({ ...row, path: directory + "/" + row.path })),
  );
  for (const relative of ["package.json", "package-lock.json"]) {
    const bytes = fs.readFileSync(path.join(root, relative));
    source_files.push({ path: relative, bytes: bytes.length, sha256: digest(bytes) });
  }
  source_files.sort((a, b) => a.path.localeCompare(b.path));
  const pass = results.length === checks.length && results.every((r) => r.status === "pass");
  writeNew(
    path.join(output, "verification.json"),
    JSON.stringify(
      {
        schema_version: 1,
        verified_at: new Date().toISOString(),
        status: pass ? "pass" : "fail",
        node: process.version,
        pocketbase_binary_sha256: digest(fs.readFileSync(binary)),
        results,
        source_files,
      },
      null,
      2,
    ) + "\n",
    0o600,
  );
  return pass;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [binary, output, ...extra] = process.argv.slice(2);
  if (extra.length || !binary || !output) {
    console.error("usage: npm run verify -- ABSOLUTE_POCKETBASE_BINARY NEW_PRIVATE_VERIFICATION_DIRECTORY");
    process.exitCode = 1;
  } else if (!verifyReproducibility(binary, output)) process.exitCode = 1;
}
