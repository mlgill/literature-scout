import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// PocketBase opens the default browser when serve starts without a superuser.
// Check the real stopped fixture database before allowing any server process.
export function spawnFixtureServer(binary, args, options, data) {
  const database = new DatabaseSync(path.join(data, "data.db"), { readOnly: true });
  try {
    assert.ok(
      database.prepare("SELECT COUNT(*) AS count FROM _superusers").get().count > 0,
      "fixture_superuser_required_before_serve",
    );
  } finally {
    database.close();
  }
  const server = spawn(binary, args, options);
  let output = "";
  const capture = (bytes) => {
    output += bytes.toString();
  };
  server.stdout.on("data", capture);
  server.stderr.on("data", capture);
  return {
    server,
    assertNoInstallerOutput: () =>
      assert.ok(
        !/(?:first superuser|installer|_\/#\/pbinst)/i.test(output),
        "Fixture server must never offer or open the browser installer",
      ),
  };
}
