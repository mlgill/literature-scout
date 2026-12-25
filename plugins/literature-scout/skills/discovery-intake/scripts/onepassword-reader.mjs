// Keychain-backed, vault-scoped reads. No fallback account, prompts, or secret output.
import path from "node:path";

const forwarded = [
  "HOME",
  "LOGNAME",
  "PATH",
  "SHELL",
  "USER",
  "LANG",
  "LC_ALL",
  "TERM",
  "TMPDIR",
  "TZ",
  "__CF_USER_TEXT_ENCODING",
];
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
function childEnvironment(environment) {
  return Object.fromEntries(
    forwarded.filter((name) => Object.hasOwn(environment, name)).map((name) => [name, environment[name]]),
  );
}
function output(result, message) {
  check(result && !result.error && result.status === 0, message);
  const value = Buffer.isBuffer(result.stdout) ? result.stdout.toString("utf8") : result.stdout;
  check(typeof value === "string" && value.trim(), message);
  return value.trim();
}
export function readOnePasswordCredential(reference, run, environment, config) {
  check(
    typeof reference === "string" && /^op:\/\/[a-z0-9]{26}\/[a-z0-9]{26}\/[a-zA-Z0-9_-]+$/.test(reference),
    "explicit_credential_reference_required",
  );
  check(
    typeof run === "function" && typeof environment?.USER === "string" && environment.USER,
    "explicit_credential_runner_required",
  );
  // The Keychain entry name is the user's choice; there is no built-in name to fall back to.
  const missing = ["op_binary", "security_binary"]
    .filter((key) => !(typeof config?.[key] === "string" && path.isAbsolute(config[key])))
    .concat(typeof config?.keychain_service === "string" && config.keychain_service.trim() ? [] : ["keychain_service"]);
  check(
    missing.length === 0,
    `credential_setting_missing: ${missing.map((key) => `credential_reader.${key}`).join(", ")}`,
  );
  const raw = output(
    run(
      config.security_binary,
      ["find-generic-password", "-a", environment.USER, "-s", config.keychain_service, "-w"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        env: childEnvironment(environment),
      },
    ),
    "credential_read_unavailable: credential_reader.keychain_service",
  );
  const token = raw.startsWith("ops_")
    ? raw
    : raw.length % 2 === 0 && /^[a-f0-9]+$/i.test(raw)
      ? Buffer.from(raw, "hex").toString("utf8").trim()
      : null;
  check(typeof token === "string" && token.startsWith("ops_"), "service_account_token_unavailable");
  return output(
    run(config.op_binary, ["read", reference], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...childEnvironment(environment), OP_SERVICE_ACCOUNT_TOKEN: token },
    }),
    "credential_read_unavailable",
  );
}
