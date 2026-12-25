// Explicit local installation. Preserve the previous skill in a new backup;
// never overwrite private settings or an unrelated installed resource.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  inventory,
  copyTree,
  digest,
  writeNew,
  absolute,
  privateDirectory,
} from "../pocketbase-pilot/scripts/deployment.mjs";
import { checkWorkflowSettings, safeMessage } from "../skills/discovery-intake/scripts/check-settings.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
export function installSkill(source, destination, settingsPath, backup) {
  [source, destination, settingsPath, backup].forEach(absolute);
  check(
    source !== destination &&
      !destination.startsWith(source + path.sep) &&
      !backup.startsWith(destination + path.sep) &&
      backup !== destination,
    "independent_install_paths_required",
  );
  check(!fs.existsSync(backup), "backup_must_be_new");
  // The backup's parent must already exist, owned by this user with no group or other access.
  // The installer does not create it: like the other scripts here, it never creates a parent directory.
  check(fs.existsSync(path.dirname(backup)), "backup_parent_directory_missing");
  try {
    privateDirectory(path.dirname(backup));
  } catch {
    throw new Error("backup_parent_directory_not_private");
  }
  check(fs.existsSync(path.dirname(destination)), "install_parent_directory_missing");
  const parent = fs.lstatSync(path.dirname(destination));
  check(
    parent.isDirectory() && !parent.isSymbolicLink() && parent.uid === process.getuid() && (parent.mode & 0o022) === 0,
    "owned_install_parent_required",
  );
  const settingsBytes = fs.readFileSync(settingsPath),
    settings = JSON.parse(settingsBytes);
  checkWorkflowSettings(settings, source); // The same check as scripts/check-settings.mjs and the remote-client check.
  const sources = inventory(source);
  check(
    sources.some((f) => f.path === "SKILL.md") && !sources.some((f) => f.path === "workflow-settings.json"),
    "source_skill_with_no_private_settings_required",
  );
  const existed = fs.existsSync(destination);
  if (existed) {
    const existing = inventory(destination);
    const allowed = new Set([...sources.map((f) => f.path), "workflow-settings.json", "installation-manifest.json"]);
    const previous = new Map();
    if (existing.some((f) => f.path === "installation-manifest.json")) {
      try {
        const prior = JSON.parse(fs.readFileSync(path.join(destination, "installation-manifest.json"), "utf8"));
        if (prior?.schema_version === 1 && Array.isArray(prior.source_files)) {
          for (const f of prior.source_files) {
            if (typeof f?.path === "string" && Number.isSafeInteger(f.bytes) && /^[a-f0-9]{64}$/.test(f.sha256)) {
              previous.set(f.path, f);
            }
          }
        }
      } catch {
        // An unreadable manifest cannot establish file ownership.
      }
    }
    check(
      existing.every((f) => {
        if (allowed.has(f.path)) return true;
        const prior = previous.get(f.path);
        return Boolean(prior && prior.bytes === f.bytes && prior.sha256 === f.sha256);
      }),
      "unexpected_installed_files_preserve_and_review",
    );
  }
  const staging = fs.mkdtempSync(path.join(path.dirname(destination), ".discovery-install-"));
  fs.chmodSync(staging, 0o700);
  const stagedSkill = path.join(staging, "skill");
  copyTree(source, stagedSkill);
  writeNew(path.join(stagedSkill, "workflow-settings.json"), settingsBytes, 0o600);
  const manifest = {
    schema_version: 1,
    installed_at: new Date().toISOString(),
    source,
    source_files: sources,
    settings_sha256: digest(settingsBytes),
    previous_installation: existed ? backup : null,
  };
  writeNew(path.join(stagedSkill, "installation-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", 0o600);
  if (existed) {
    fs.renameSync(destination, backup);
    fs.chmodSync(backup, 0o700);
  }
  try {
    fs.renameSync(stagedSkill, destination);
  } catch (error) {
    if (existed) fs.renameSync(backup, destination);
    throw error;
  }
  fs.rmdirSync(staging); // Known empty staging directory only.
  const installed = inventory(destination).filter(
    (f) => !["workflow-settings.json", "installation-manifest.json"].includes(f.path),
  );
  check(JSON.stringify(installed) === JSON.stringify(sources), "installed_source_mismatch");
  check(
    digest(fs.readFileSync(path.join(destination, "workflow-settings.json"))) === digest(settingsBytes),
    "installed_settings_mismatch",
  );
  return {
    status: "verified",
    source_files: sources.length,
    previous_installation: manifest.previous_installation,
    destination,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(process.argv.length === 6, "four_absolute_paths_required");
    console.log(JSON.stringify(installSkill(...process.argv.slice(2))));
  } catch (error) {
    console.error(safeMessage(error, "skill_install_failed; inspect preserved directories"));
    process.exitCode = 1;
  }
}
