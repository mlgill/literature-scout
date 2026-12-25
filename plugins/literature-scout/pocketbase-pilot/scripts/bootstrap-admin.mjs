// Fresh stopped copies only. Creates the first administrator.
// Passwords remain in process memory and migration stdin, never argv or files.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateConfig, verifyBinary, assertStopped, writeNew } from "./deployment.mjs";
import { validateProvisionConfig } from "./provision-workflow-account.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
function vaultPassword(p, run) {
  const env = {};
  for (const name of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "TERM", "TMPDIR"])
    if (Object.hasOwn(process.env, name)) env[name] = process.env[name];
  const itemResult = run(p.op_binary, ["item", "get", p.admin_item_id, "--vault", p.vault_id, "--format=json"], {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  check(!itemResult.error && itemResult.status === 0, "admin_vault_read_failed");
  const item = JSON.parse(itemResult.stdout);
  check(
    item.id === p.admin_item_id &&
      item.vault?.id === p.vault_id &&
      item.category === "LOGIN" &&
      item.state !== "ARCHIVED" &&
      item.archived !== true &&
      Array.isArray(item.fields),
    "admin_vault_identity_mismatch",
  );
  const usernames = item.fields.filter((f) => f.purpose === "USERNAME"),
    passwords = item.fields.filter((f) => f.purpose === "PASSWORD");
  check(
    usernames.length === 1 &&
      usernames[0].value === p.email &&
      passwords.length === 1 &&
      typeof passwords[0].value === "string",
    "admin_vault_fields_invalid",
  );
  return passwords[0].value;
}
export function bootstrapAdmin(deployment, provision, run) {
  const c = validateConfig(deployment),
    p = validateProvisionConfig(provision);
  check(p.base_url === `http://127.0.0.1:${c.port}`, "provision_target_mismatch");
  verifyBinary(c.binary);
  assertStopped(c);
  const password =
    p.credentials === "environment" ? process.env.SCOUT_POCKETBASE_ADMIN_PASSWORD : vaultPassword(p, run);
  check(
    password && password.length >= 32 && Buffer.byteLength(password) <= 72,
    p.credentials === "environment" ? "admin_password_invalid" : "admin_vault_fields_invalid",
  );
  const name = "1700000004_create_local_superuser.js",
    target = path.join(c.migrations, name);
  check(!fs.existsSync(target), "bootstrap_migration_already_present_reconcile_first");
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "pb_migrations", name);
  writeNew(target, fs.readFileSync(source), 0o600);
  const result = run(
    c.binary,
    ["migrate", "up", `--dir=${c.data}`, `--migrationsDir=${c.migrations}`, `--hooksDir=${c.hooks}`, "--automigrate=0"],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH },
      stdio: ["pipe", "pipe", "pipe"],
      input: JSON.stringify({ email: p.email, password }),
    },
  );
  check(!result.error && result.status === 0, "admin_bootstrap_failed_or_unknown_no_automatic_retry");
  return {
    status: "bootstrap_migration_completed",
    verification: "Verify native admin login after explicitly starting the service. No existing password was reset.",
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(
      process.argv.length === 4 && process.argv.slice(2).every((p) => path.isAbsolute(p)),
      "explicit_deployment_and_provision_paths_required",
    );
    console.log(
      JSON.stringify(
        bootstrapAdmin(...process.argv.slice(2).map((p) => JSON.parse(fs.readFileSync(p, "utf8"))), spawnSync),
      ),
    );
  } catch (error) {
    // The password check runs before the migration file is written, so that failure changed nothing.
    console.error(
      error instanceof Error && error.message === "admin_password_invalid"
        ? "admin_password_invalid; nothing was changed; no credentials printed"
        : "admin_bootstrap_failed; reconcile private copy before retrying; no credentials printed",
    );
    process.exitCode = 1;
  }
}
