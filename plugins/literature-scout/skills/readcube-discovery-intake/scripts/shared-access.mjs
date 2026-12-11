// Verify the bundled browser-only access policy against the hashes in source.json.
// The four files are maintained in this repository; there is no upstream refresh.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const browserFiles = [
  "SKILL.md",
  "references/browser-access.md",
  "references/browser-access-tricks.md",
  "references/browser-access-cases.md",
];
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
const digest = (value) => createHash("sha256").update(value).digest("hex");
const directory = (skill) => path.join(skill, "references/agent-access");
function filesAt(root) {
  const files = [];
  function visit(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      check(!item.isSymbolicLink(), "shared_access_symlink_refused");
      const file = path.join(dir, item.name);
      if (item.isDirectory()) visit(file);
      else {
        check(item.isFile(), "shared_access_file_required");
        files.push(path.relative(root, file));
      }
    }
  }
  visit(root);
  return files.sort();
}
export function verifySharedAccess(skill) {
  check(path.isAbsolute(skill), "absolute_skill_directory_required");
  const root = directory(skill),
    lock = JSON.parse(fs.readFileSync(path.join(root, "source.json"), "utf8"));
  check(
    lock.schema === 2 &&
      Object.keys(lock).sort().join() === "files,schema" &&
      lock.files &&
      Object.keys(lock.files).sort().join("\n") === [...browserFiles].sort().join("\n"),
    "invalid_shared_access_lock",
  );
  check(
    filesAt(root).join("\n") === [...browserFiles, "source.json"].sort().join("\n"),
    "unexpected_shared_access_file",
  );
  for (const file of browserFiles)
    check(digest(fs.readFileSync(path.join(root, file))) === lock.files[file], "shared_access_hash_mismatch");
  return { status: "verified", files: browserFiles.length };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [command, ...args] = process.argv.slice(2);
    check(command === "verify" && args.length === 1, "use_verify_skill_directory");
    console.log(JSON.stringify(verifySharedAccess(args[0])));
  } catch (error) {
    console.error(
      error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "shared_access_verification_failed",
    );
    process.exitCode = 1;
  }
}
