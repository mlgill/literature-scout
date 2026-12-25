// Read-only validation of an explicitly named Mac configuration directory. Never reads credentials.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateWorkflowSettings } from "../skills/discovery-intake/scripts/workflow-settings-schema.mjs";
const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
const literal = (value) => (input) => input === value;
const reference = (input) => typeof input === "string" && /^[a-z0-9]{26}$/.test(input);
const absolute = (input) => typeof input === "string" && path.isAbsolute(input) && path.normalize(input) === input;
const text = (input) => typeof input === "string" && input.trim().length > 0;
const origin = (input) => {
  try {
    const u = new URL(input);
    return (
      !u.username &&
      !u.password &&
      u.origin === input &&
      (u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname)))
    );
  } catch {
    return false;
  }
};
function object(fields) {
  return (input) =>
    input !== null &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    Object.keys(input).length === Object.keys(fields).length &&
    Object.entries(fields).every(([key, valid]) => Object.hasOwn(input, key) && valid(input[key]));
}
const array = (valid) => (input) => Array.isArray(input) && input.length > 0 && input.every(valid);
const workflowSchema = (input) => {
  validateWorkflowSettings(input);
  return true;
};
const deploymentSchema = object({
  schema_version: literal(1),
  provision: absolute,
  binary: absolute,
  data: absolute,
  hooks: absolute,
  migrations: absolute,
  public: absolute,
  logs: absolute,
  working_directory: absolute,
  plist: absolute,
  settings: absolute,
  skill_directory: absolute,
  uid: (n) => Number.isSafeInteger(n) && n >= 0,
  port: (n) => Number.isInteger(n) && n >= 1024 && n <= 65535,
  label: (s) => typeof s === "string" && /^[a-zA-Z][a-zA-Z0-9.-]+$/.test(s),
  origins: array(origin),
  additional_state: array(
    object({ name: (s) => typeof s === "string" && /^[a-z][a-z0-9-]+$/.test(s), path: absolute }),
  ),
});
const provisionFields = {
  schema_version: literal(1),
  email: (s) => typeof s === "string" && /^[^\s@]+@[^\s@]+$/.test(s),
  base_url: origin,
  tailnet_url: (url) => url === null || (origin(url) && url.startsWith("https://")),
};
const environmentProvision = object({ ...provisionFields, credentials: literal("environment") });
const provisionSchema = object({
  ...provisionFields,
  tailnet_url: origin,
  vault_id: reference,
  admin_item_id: reference,
  op_binary: absolute,
  workflow_title: text,
});
function noSecretMaterial(value) {
  if (typeof value === "string")
    return !/(?:ops_|Bearer\s|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.)/.test(value);
  if (value && typeof value === "object") return Object.values(value).every(noSecretMaterial);
  return true;
}
export function validateMachineConfig(config) {
  check(
    object({
      workflow: workflowSchema,
      deployment: deploymentSchema,
      provision: (p) => environmentProvision(p) || provisionSchema(p),
    })(config),
    "unexpected_or_invalid_config_field",
  );
  check(noSecretMaterial(config), "secret_material_not_allowed");
  const { workflow: w, deployment: d, provision: p } = config;
  check(
    w.workflow_state.storage.base_url === `http://127.0.0.1:${d.port}` &&
      p.base_url === w.workflow_state.storage.base_url,
    "config_endpoint_drift",
  );
  check(
    d.origins.includes(p.base_url) && (p.tailnet_url === null || d.origins.includes(p.tailnet_url)),
    "config_origin_drift",
  );
  check(
    p.credentials === "environment"
      ? w.workflow_state.storage.credentials === "environment"
      : w.workflow_state.storage.onepassword_vault_id === p.vault_id &&
          (!w.scite_recommendations || w.scite_recommendations.onepassword_vault_id === p.vault_id) &&
          w.credential_reader?.op_binary === p.op_binary,
    "config_credential_reference_drift",
  );
  check(
    d.settings === path.join(d.skill_directory, "workflow-settings.json") &&
      d.provision === path.join(d.working_directory, "provision.local.json"),
    "config_runtime_path_drift",
  );
  check(new Set(d.additional_state.map((s) => s.name)).size === d.additional_state.length, "duplicate_state_directory");
  for (const source of [
    w.workflow_state.runs,
    w.workflow_state.history,
    w.downloads.history,
    w.workflow_state.accepted_baseline,
  ])
    check(
      d.additional_state.filter((s) => source === s.path || source.startsWith(s.path + path.sep)).length === 1,
      "config_state_backup_drift",
    );
  return config;
}
export function readMachineConfig(directory) {
  check(absolute(directory), "absolute_config_directory_required");
  return validateMachineConfig(
    Object.fromEntries(
      ["workflow", "deployment", "provision"].map((name) => [
        name,
        JSON.parse(fs.readFileSync(path.join(directory, name + ".json"), "utf8")),
      ]),
    ),
  );
}
export function assertRuntimeBytes(expected, actual) {
  check(
    ["workflow", "deployment", "provision"].every(
      (name) => Buffer.isBuffer(expected[name]) && Buffer.isBuffer(actual[name]) && expected[name].equals(actual[name]),
    ),
    "runtime_config_drift",
  );
}
export function verifyRuntimeConfig(directory) {
  const config = readMachineConfig(directory),
    d = config.deployment;
  const runtime = {
    workflow: d.settings,
    deployment: path.join(d.working_directory, "deployment.local.json"),
    provision: d.provision,
  };
  assertRuntimeBytes(
    Object.fromEntries(
      Object.keys(runtime).map((name) => [name, fs.readFileSync(path.join(directory, name + ".json"))]),
    ),
    Object.fromEntries(Object.entries(runtime).map(([name, file]) => [name, fs.readFileSync(file)])),
  );
  return {
    status: "verified",
    config_directory: directory,
    config_files: 3,
    comparison: "byte_exact",
    credential_values_read: false,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(
      process.argv.length === 4 && process.argv[2] === "check-runtime",
      "explicit_check_runtime_command_and_config_directory_required",
    );
    console.log(JSON.stringify(verifyRuntimeConfig(process.argv[3])));
  } catch {
    console.error("machine_config_verification_failed; inspect named configuration and runtime copies privately");
    process.exitCode = 1;
  }
}
