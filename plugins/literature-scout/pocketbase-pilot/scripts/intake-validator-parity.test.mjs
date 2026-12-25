import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("PocketBase and installed coordinator use byte-identical continuation validators", () => {
  const source = process.env.READCUBE_TEST_COORDINATOR_DIRECTORY;
  assert.ok(typeof source === "string" && path.isAbsolute(source), "Explicit coordinator directory required");
  assert.equal(
    fs.readFileSync(path.join(source, "intake-continuation.cjs"), "utf8"),
    fs.readFileSync(new URL("../pb_hooks/lib/intake-continuation.js", import.meta.url), "utf8"),
  );
});
