import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { verifySharedAccess } from "../skills/readcube-discovery-intake/scripts/shared-access.mjs";

test("bundled access policy matches its recorded hashes, and an edited copy is refused", (t) => {
  const skill = fileURLToPath(new URL("../skills/readcube-discovery-intake/", import.meta.url));
  assert.equal(verifySharedAccess(skill).files, 4);
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "readcube-shared-access-"));
  t.after(() => fs.rmSync(copy, { recursive: true }));
  fs.cpSync(path.join(skill, "references/agent-access"), path.join(copy, "references/agent-access"), {
    recursive: true,
  });
  fs.appendFileSync(path.join(copy, "references/agent-access/references/browser-access.md"), "modified");
  assert.throws(() => verifySharedAccess(copy), /shared_access_hash_mismatch/);
});
