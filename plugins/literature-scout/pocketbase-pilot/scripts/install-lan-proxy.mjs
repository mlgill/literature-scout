// Install/redeploy only the LAN proxy. PocketBase itself is never restarted.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createLanProxy } from "./lan-proxy.mjs";

const check = (condition, code) => {
  if (!condition) throw new Error(code);
};
const escape = (value) =>
  String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function privateDirectory(directory) {
  const stat = fs.lstatSync(directory);
  check(
    stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid() && !(stat.mode & 0o077),
    "private_owned_proxy_directory_required",
  );
}
function validate(config, legacy) {
  createLanProxy(config.listen_url, config.upstream_url).server.close();
  check(
    config.uid === process.getuid() &&
      typeof config.label === "string" &&
      /^[a-zA-Z][a-zA-Z0-9.-]+$/.test(config.label),
    "explicit_local_proxy_identity_required",
  );
  for (const key of ["directory", "plist"])
    check(typeof config[key] === "string" && path.isAbsolute(config[key]), "absolute_paths_required");
  if (legacy && Object.hasOwn(config, "node_binary")) {
    check(typeof config.node_binary === "string" && path.isAbsolute(config.node_binary), "absolute_paths_required");
  } else {
    check(
      !Object.hasOwn(config, "node_binary") &&
        typeof config.launch_path === "string" &&
        config.launch_path.split(":").every((part) => part && path.isAbsolute(part) && !/[\r\n]/.test(part)),
      "explicit_launch_path_required",
    );
  }
}
function serviceArgs(config) {
  const script = path.join(config.directory, "lan-proxy.mjs");
  return Object.hasOwn(config, "node_binary")
    ? [config.node_binary, script, config.listen_url, config.upstream_url]
    : ["/usr/bin/env", "node", script, config.listen_url, config.upstream_url];
}
function assertIdentity(description, config) {
  check(typeof description === "string", "loaded_proxy_identity_mismatch");
  const activePath = description.match(/^\s*path = (.+)$/m)?.[1];
  const block = description.match(/\n\s*arguments = \{([\s\S]*?)\n\s*\}/);
  const args = block?.[1]
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  check(
    activePath === config.plist && JSON.stringify(args) === JSON.stringify(serviceArgs(config)),
    "loaded_proxy_identity_mismatch",
  );
}
function assertEnvironment(description, config) {
  if (!Object.hasOwn(config, "node_binary")) {
    const environment = description.match(/\n\s*environment = \{([\s\S]*?)\n\s*\}/)?.[1];
    check(environment?.match(/^\s*PATH => (.+)$/m)?.[1] === config.launch_path, "loaded_proxy_path_mismatch");
  }
}
function renderPlist(config) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${escape(config.label)}</string>
<key>ProgramArguments</key><array>${serviceArgs(config)
    .map((arg) => `<string>${escape(arg)}</string>`)
    .join("")}</array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${escape(config.launch_path)}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>WorkingDirectory</key><string>${escape(config.directory)}</string>
<key>StandardOutPath</key><string>${escape(path.join(config.directory, "stdout.log"))}</string>
<key>StandardErrorPath</key><string>${escape(path.join(config.directory, "stderr.log"))}</string>
<key>Umask</key><integer>63</integer>
</dict></plist>
`;
}
function replaceFile(file, bytes, mode) {
  const staging = `${file}.new`;
  fs.writeFileSync(staging, bytes, { mode, flag: "wx" });
  try {
    fs.renameSync(staging, file);
  } catch (error) {
    fs.unlinkSync(staging);
    throw error;
  }
}

// The runner is explicit so tests cannot accidentally operate launchd.
export function installLanProxy(configPath, backupPath, runner) {
  check(path.isAbsolute(configPath) && path.isAbsolute(backupPath), "absolute_paths_required");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  validate(config, false);
  check(
    backupPath !== config.directory && !backupPath.startsWith(config.directory + path.sep),
    "independent_backup_directory_required",
  );
  privateDirectory(path.dirname(backupPath));
  if (fs.existsSync(config.directory)) privateDirectory(config.directory);
  const node = runner("/usr/bin/env", ["node", "--version"], {
    encoding: "utf8",
    env: { ...process.env, PATH: config.launch_path },
  });
  check(!node.error && node.status === 0 && /^v\d+\.\d+\.\d+\s*$/.test(node.stdout), "node_unavailable_on_launch_path");
  const target = `gui/${config.uid}/${config.label}`;
  const domain = `gui/${config.uid}`;
  const deployed = path.join(config.directory, "lan-proxy.mjs");
  const settings = path.join(config.directory, "config.json");
  const files = [config.plist, deployed, settings];
  const previous = new Map();
  for (const file of files) {
    if (!fs.existsSync(file)) {
      previous.set(file, null);
      continue;
    }
    const stat = fs.lstatSync(file);
    check(
      stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid(),
      "regular_owned_deployment_files_required",
    );
    previous.set(file, { bytes: fs.readFileSync(file), mode: stat.mode & 0o777 });
  }
  function inspect() {
    const result = runner("/bin/launchctl", ["print", target], { encoding: "utf8" });
    check(
      !result.error && (result.status === 0 || result.stderr.includes("Could not find service")),
      "proxy_service_inspection_failed",
    );
    return result.status === 0 ? result.stdout : null;
  }
  function launch(args) {
    const result = runner("/bin/launchctl", args, { encoding: "utf8" });
    check(!result.error && result.status === 0, "launchctl_operation_failed");
  }
  const loaded = inspect();
  let oldConfig;
  if (loaded !== null) {
    check(
      files.every((file) => previous.get(file) !== null),
      "loaded_proxy_recovery_files_required",
    );
    oldConfig = JSON.parse(previous.get(settings).bytes);
    validate(oldConfig, true);
    check(
      ["uid", "label", "directory", "plist"].every((key) => oldConfig[key] === config[key]),
      "loaded_proxy_identity_mismatch",
    );
    assertIdentity(loaded, oldConfig);
    assertEnvironment(loaded, oldConfig);
    const parsed = runner("/usr/bin/plutil", ["-convert", "json", "-o", "-", config.plist], { encoding: "utf8" });
    check(!parsed.error && parsed.status === 0, "saved_proxy_plist_invalid");
    const savedSpec = JSON.parse(parsed.stdout);
    check(
      savedSpec.Label === oldConfig.label &&
        savedSpec.WorkingDirectory === oldConfig.directory &&
        JSON.stringify(savedSpec.ProgramArguments) === JSON.stringify(serviceArgs(oldConfig)) &&
        (Object.hasOwn(oldConfig, "node_binary") || savedSpec.EnvironmentVariables?.PATH === oldConfig.launch_path),
      "saved_proxy_plist_identity_mismatch",
    );
  }
  fs.mkdirSync(backupPath, { mode: 0o700 });
  for (const [file, saved] of previous)
    if (saved) fs.writeFileSync(path.join(backupPath, path.basename(file)), saved.bytes, { mode: 0o600, flag: "wx" });
  if (!fs.existsSync(config.directory)) fs.mkdirSync(config.directory, { mode: 0o700 });
  let registeredConfig = loaded !== null ? oldConfig : config;
  let bootoutPending = false;
  function stopRegistration(description) {
    assertIdentity(description, registeredConfig);
    if (!bootoutPending) {
      launch(["bootout", target]);
      bootoutPending = true;
    }
    // bootout can return while launchd is still terminating the old job.
    // Wait without a deadline; never replace files or bootstrap over that job.
    for (let remaining = inspect(); remaining !== null; remaining = inspect()) {
      assertIdentity(remaining, registeredConfig);
      const pause = runner("/bin/sleep", ["0.1"], { encoding: "utf8" });
      check(!pause.error && pause.status === 0, "proxy_bootout_wait_failed");
    }
    bootoutPending = false;
  }
  try {
    if (loaded !== null) stopRegistration(loaded);
    check(inspect() === null, "proxy_service_still_loaded");
    const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "lan-proxy.mjs");
    replaceFile(deployed, fs.readFileSync(source), 0o600);
    replaceFile(settings, JSON.stringify(config, null, 2) + "\n", 0o600);
    replaceFile(config.plist, renderPlist(config), 0o600);
    registeredConfig = config;
    launch(["bootstrap", domain, config.plist]);
    const registered = inspect();
    assertIdentity(registered, config);
    assertEnvironment(registered, config);
  } catch (error) {
    try {
      const current = inspect();
      if (current !== null) stopRegistration(current);
      for (const [file, saved] of previous) {
        if (saved) replaceFile(file, saved.bytes, saved.mode);
        else if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      if (loaded !== null) {
        launch(["bootstrap", domain, config.plist]);
        const restored = inspect();
        assertIdentity(restored, oldConfig);
        assertEnvironment(restored, oldConfig);
      }
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "proxy_deployment_failed_recovery_required");
    }
    throw new Error("proxy_deployment_failed_previous_restored", { cause: error });
  }
  return { status: "proxy_deployed_health_unverified", listen_url: config.listen_url, backup: backupPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [configPath, backupPath] = process.argv.slice(2);
  check(process.argv.length === 4, "usage_install-lan-proxy_ABSOLUTE_CONFIG_NEW_BACKUP_DIRECTORY");
  console.log(JSON.stringify(installLanProxy(configPath, backupPath, spawnSync)));
}
