#!/usr/bin/env node
// Read-only check of a complete workflow settings file: schema, placeholders, storage, the topic vocabulary and the
// credential reader's executables. The installer and the remote-client check call the same function. It never runs
// those executables, reads a credential or makes a network request.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { settingsProblems, describeProblems } from "./workflow-settings-schema.mjs";
import { loadTopicVocabulary } from "./topic-vocabulary.mjs";

const check = (ok, code) => {
  if (!ok) throw new Error(code);
};
const executable = (file) => {
  try {
    return fs.statSync(file).isFile() && (fs.accessSync(file, fs.constants.X_OK), true);
  } catch {
    return false;
  }
};
// skillDirectory roots a relative topic_vocabulary_path, as the installed skill does.
export function workflowSettingsProblems(settings, skillDirectory) {
  check(typeof skillDirectory === "string" && path.isAbsolute(skillDirectory), "absolute_skill_directory_required");
  const list = settingsProblems(settings),
    named = new Set(list.flatMap(([, names]) => names));
  if (list.some(([code]) => code === "settings_object_required")) return list;
  if (!named.has("topic_vocabulary_path")) {
    try {
      loadTopicVocabulary(settings.topic_vocabulary_path, skillDirectory);
    } catch {
      list.push(["topic_vocabulary_unreadable", ["topic_vocabulary_path"]]);
    }
  }
  const binaries =
    !settings.credential_reader || named.has("credential_reader")
      ? []
      : ["op_binary", "security_binary"]
          .filter((key) => !named.has(`credential_reader.${key}`) && !executable(settings.credential_reader[key]))
          .map((key) => `credential_reader.${key}`);
  if (binaries.length) list.push(["credential_executable_unavailable", binaries]);
  return list;
}
export function checkWorkflowSettings(settings, skillDirectory) {
  const list = workflowSettingsProblems(settings, skillDirectory);
  check(list.length === 0, describeProblems(list));
  return settings;
}
// Messages hold codes and setting paths only; anything else (an unknown key with unusual characters) is not echoed.
export const safeMessage = (error, fallback) =>
  error instanceof Error &&
  /^[a-z_]+(?:: [A-Za-z0-9_., -]+)?(?:; [a-z_]+(?:: [A-Za-z0-9_., -]+)?)*$/.test(error.message)
    ? error.message
    : fallback;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    check(process.argv.length === 3 && path.isAbsolute(process.argv[2]), "absolute_settings_file_required");
    let settings;
    try {
      settings = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    } catch {
      throw new Error("settings_file_unreadable");
    }
    checkWorkflowSettings(settings, fileURLToPath(new URL("..", import.meta.url)));
    console.log(
      JSON.stringify({
        status: "verified",
        settings: process.argv[2],
        backend: settings.workflow_state.storage.backend,
        credential_values_read: false,
        network_requests: 0,
      }),
    );
  } catch (error) {
    // One line per kind of problem, each naming its settings.
    console.error(
      safeMessage(error, "settings_check_failed: a setting name holds characters this check does not print")
        .split("; ")
        .join("\n"),
    );
    process.exitCode = 1;
  }
}
