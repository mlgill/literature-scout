#!/usr/bin/env node
// Private, immutable observations. Explicit storage backend; no browser/provider control.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readDiscoverySettings } from "./discovery-window.mjs";
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const digest = (data) => createHash("sha256").update(data).digest("hex");
// Keep legacy unqualified observations readable without guessing browser mode.
const methods = ["direct", "playwright-headless", "playwright-visible", "playwright", "desktop"];
// Exact immutable bytes, retained separately from the public event object. Never
// reconstruct a correction target digest from parsed/reordered JSON.
const contents = new WeakMap();
const eventId = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value);
const isoTime = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value.replace(/Z$/, value.includes(".") ? "Z" : ".000Z");
export function canonicalNewOrigin(origin) {
  if (typeof origin !== "string") return false;
  const match = /^https:\/\/(\[[a-f0-9:]+\]|[a-z0-9_.-]+)(?::([0-9]+))?$/.exec(origin);
  if (!match) return false;
  const host = match[1],
    port = match[2];
  if (port !== undefined && (String(Number(port)) !== port || Number(port) > 65535 || Number(port) === 443))
    return false;
  if (host[0] === "[") {
    const text = host.slice(1, -1),
      parts = text.split("::");
    if (parts.length > 2) return false;
    const left = parts[0] ? parts[0].split(":") : [],
      right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
    if (![...left, ...right].every((p) => /^[a-f0-9]{1,4}$/.test(p))) return false;
    if (parts.length === 1 && left.length !== 8) return false;
    if (parts.length === 2 && left.length + right.length >= 8) return false;
    const words =
      parts.length === 1
        ? left.map((p) => parseInt(p, 16))
        : [
            ...left.map((p) => parseInt(p, 16)),
            ...Array(8 - left.length - right.length).fill(0),
            ...right.map((p) => parseInt(p, 16)),
          ];
    let bestStart = -1,
      bestLength = 1;
    for (let i = 0; i < 8; i++)
      if (words[i] === 0) {
        let end = i;
        while (end < 8 && words[end] === 0) end++;
        if (end - i > bestLength) {
          bestStart = i;
          bestLength = end - i;
        }
        i = end - 1;
      }
    const pieces = words.map((p) => p.toString(16));
    const canonical =
      bestStart < 0
        ? pieces.join(":")
        : pieces.slice(0, bestStart).join(":") + "::" + pieces.slice(bestStart + bestLength).join(":");
    return host === "[" + canonical + "]";
  }
  const labels = host.replace(/\.$/, "").split(".");
  if (labels.some((label) => !label || label.startsWith("xn--"))) return false;
  // Internationalized hosts are not added through this narrow ASCII writer;
  // legacy observations/corrections retain their original supported origin.
  const last = labels[labels.length - 1];
  if (/^(?:[0-9]+|0x[a-f0-9]*)$/.test(last)) {
    return (
      host === labels.join(".") &&
      labels.length === 4 &&
      labels.every((p) => /^(?:0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255)
    );
  }
  return true;
}
export function validate(e) {
  check(e && [1, 2].includes(e.schema_version) && eventId(e.event_id), "invalid_event");
  const fields = [
    "schema_version",
    "event_id",
    "origin",
    "role",
    "method",
    "outcome",
    "reason",
    "evidence_path",
    "evidence_sha256",
  ];
  if (e.schema_version === 1) {
    // Historical v1 timestamps remain readable; new writes require explicit UTC.
    check(typeof e.observed_at === "string" && Number.isFinite(Date.parse(e.observed_at)), "invalid_time");
    fields.push("observed_at");
  } else {
    check(e.event_kind === "observation_correction", "invalid_correction_kind");
    check(
      eventId(e.target_event_id) && e.target_event_id !== e.event_id && /^[a-f0-9]{64}$/.test(e.target_event_sha256),
      "invalid_correction_target",
    );
    check(isoTime(e.recorded_at), "invalid_correction_recorded_time");
    check(e.corrected_observed_at === null || isoTime(e.corrected_observed_at), "invalid_corrected_time");
    check(
      e.corrected_observed_at === null || Date.parse(e.corrected_observed_at) <= Date.parse(e.recorded_at),
      "corrected_time_after_recorded_time",
    );
    fields.push("event_kind", "target_event_id", "target_event_sha256", "corrected_observed_at", "recorded_at");
  }
  const u = new URL(e.origin);
  check(u.protocol === "https:" && u.origin === e.origin && !u.username && !u.password, "exact_https_origin_required");
  check(["primary", "supplement"].includes(e.role) && methods.includes(e.method), "invalid_scope");
  check(["verified", "failed", "blocked"].includes(e.outcome), "invalid_outcome");
  check(
    ["verified_file", "http_denied", "challenge", "invalid_file", "network_error", "manual_required", "other"].includes(
      e.reason,
    ),
    "invalid_reason",
  );
  check(path.isAbsolute(e.evidence_path) && /^[a-f0-9]{64}$/.test(e.evidence_sha256), "evidence_required");
  check(
    Object.keys(e).every((k) => fields.includes(k)),
    "unexpected_field",
  );
  return e;
}
export function parseEvent(content) {
  check(typeof content === "string", "exact_download_content_required");
  const event = validate(JSON.parse(content));
  contents.set(event, content);
  return event;
}
export function validateNewEvent(event, now) {
  validate(event);
  check(isoTime(now), "explicit_current_time_required");
  if (event.schema_version === 1) check(canonicalNewOrigin(event.origin), "canonical_ascii_download_origin_required");
  const time = event.schema_version === 1 ? event.observed_at : event.recorded_at;
  check(isoTime(time), "explicit_utc_time_required");
  check(Date.parse(time) <= Date.parse(now), "future_download_time");
  return event;
}
export function validateHistory(events) {
  const byId = new Map(),
    corrected = new Set();
  for (const event of events) {
    validate(event);
    check(!byId.has(event.event_id), "duplicate_download_event");
    byId.set(event.event_id, event);
  }
  for (const event of events.filter((e) => e.schema_version === 2)) {
    const target = byId.get(event.target_event_id);
    check(target && target.schema_version === 1, "correction_target_must_be_observation");
    check(
      contents.has(target) &&
        digest(contents.get(target)) === event.target_event_sha256 &&
        JSON.stringify(target) === JSON.stringify(JSON.parse(contents.get(target))),
      "correction_target_hash_mismatch",
    );
    check(
      ["origin", "role", "method", "outcome", "reason"].every((k) => event[k] === target[k]),
      "correction_scope_mismatch",
    );
    check(!corrected.has(target.event_id), "conflicting_download_corrections");
    corrected.add(target.event_id);
  }
  return events;
}
export function readHistory(directory) {
  return validateHistory(
    fs
      .readdirSync(directory)
      .filter((n) => n.endsWith(".json"))
      .map((n) => {
        const e = parseEvent(fs.readFileSync(path.join(directory, n), "utf8"));
        check(digest(fs.readFileSync(e.evidence_path)) === e.evidence_sha256, "changed_evidence");
        return e;
      }),
  );
}
export function record(directory, input) {
  check(path.isAbsolute(input.evidence_path), "absolute_evidence_required");
  const e = validateNewEvent(
    { ...input, evidence_sha256: digest(fs.readFileSync(input.evidence_path)) },
    new Date().toISOString(),
  );
  // Fail closed on a concurrent writer. No retries or stale-lock auto-removal.
  const lock = path.join(directory, ".download-history-write.lock");
  fs.mkdirSync(lock, { mode: 0o700 });
  try {
    validateHistory([...readHistory(directory), e]);
    fs.writeFileSync(path.join(directory, e.event_id + ".json"), JSON.stringify(e, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    return e;
  } finally {
    fs.rmdirSync(lock);
  }
}
export function recommend(events, origin, role, allowed, asOf) {
  check(allowed.length > 0 && allowed.every((m) => methods.includes(m)), "explicit_allowed_methods_required");
  check(Number.isFinite(Date.parse(asOf)), "explicit_as_of_required");
  validateHistory(events);
  const corrections = new Map(
    events
      .filter((e) => e.schema_version === 2 && Date.parse(e.recorded_at) <= Date.parse(asOf))
      .map((e) => [e.target_event_id, e]),
  );
  const excluded = [],
    matching = [];
  for (const event of events.filter((e) => e.schema_version === 1 && e.origin === origin && e.role === role)) {
    const correction = corrections.get(event.event_id);
    if (correction && correction.corrected_observed_at === null) {
      const item = {
        event_id: event.event_id,
        correction_event_id: correction.event_id,
        correction_recorded_at: correction.recorded_at,
        method: event.method,
        reason: "unknown_observation_time",
      };
      excluded.push(item);
      continue;
    }
    const effective = correction
      ? { ...event, observed_at: correction.corrected_observed_at, correction_event_id: correction.event_id }
      : event;
    if (Date.parse(effective.observed_at) <= Date.parse(asOf)) matching.push(effective);
  }
  // The original occurred before its correction was recorded. Only a trusted
  // observation strictly after that boundary can establish subsequent ordering.
  const uncertain = excluded.filter(
    (item) =>
      !matching.some(
        (event) =>
          event.method === item.method && Date.parse(event.observed_at) > Date.parse(item.correction_recorded_at),
      ),
  );
  const observations = allowed.map((method) => {
    const rows = matching
      .filter((e) => e.method === method)
      .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at) || a.event_id.localeCompare(b.event_id));
    const latest = rows.length ? rows[0] : null;
    const unknown = uncertain.filter((e) => e.method === method);
    return {
      method,
      latest,
      verified_count: rows.filter((e) => e.outcome === "verified").length,
      chronology_uncertain: unknown.length > 0,
      uncertain_events: unknown,
    };
  });
  // A newer failure disqualifies an old success. Untried methods remain explicit.
  const successful = observations
    .filter((o) => !o.chronology_uncertain && o.latest?.outcome === "verified" && o.method !== "desktop")
    .sort(
      (a, b) =>
        Date.parse(b.latest.observed_at) - Date.parse(a.latest.observed_at) ||
        allowed.indexOf(a.method) - allowed.indexOf(b.method),
    );
  return {
    preferred: successful.length ? successful[0].method : null,
    fallback_order: allowed,
    observations,
    excluded,
    uncertain,
    untried: observations.filter((o) => o.latest === null && !o.chronology_uncertain).map((o) => o.method),
    boundary:
      "Past observations guide a fresh attempt; unknown-time corrections block preference for that method. They do not establish current access, grant permission, or bypass challenges.",
  };
}
export async function readStoredHistory(directory, settings, store) {
  const { validateStorage, snapshotBinding } = await import("./pocketbase-store.mjs");
  if (validateStorage(settings).backend === "files")
    return { events: readHistory(directory), storage_binding: { backend: "files" } };
  const snapshot = await store.snapshot();
  return {
    events: validateHistory(snapshot.download_events.map((r) => parseEvent(r.content))),
    storage_binding: snapshotBinding(snapshot),
  };
}
export async function recordStored(directory, input, settings, store) {
  const { validateStorage, evidenceRow, eventRow, snapshotBinding } = await import("./pocketbase-store.mjs");
  const { storage_binding, ...event } = input;
  if (validateStorage(settings).backend === "files")
    return { event: record(directory, event), storage_binding: { backend: "files" } };
  check(storage_binding?.backend === "pocketbase", "checkpoint_storage_binding_required");
  const evidence = evidenceRow(event.evidence_path);
  const bound = validateNewEvent({ ...event, evidence_sha256: evidence.sha256 }, new Date().toISOString());
  const snapshot = await store.append({
    schema_version: 1,
    expected_history_version: storage_binding.expected_history_version,
    expected_profile_version: storage_binding.expected_profile_version,
    evidence: [evidence],
    intake_events: [],
    download_events: [eventRow(bound, directory, "download")],
  });
  return { event: bound, storage_binding: snapshotBinding(snapshot) };
}
async function main() {
  try {
    const [command, directory, ...args] = process.argv.slice(2);
    check(directory && path.isAbsolute(directory), "absolute_history_directory_required");
    const settings = readDiscoverySettings();
    const { validateStorage, liveStore } = await import("./pocketbase-store.mjs");
    const config = validateStorage(settings),
      store = config.backend === "pocketbase" ? await liveStore(settings) : null;
    if (command === "record") {
      check(args.length === 1, "record HISTORY REQUEST_JSON");
      console.log(
        JSON.stringify(await recordStored(directory, JSON.parse(fs.readFileSync(args[0], "utf8")), settings, store)),
      );
    } else if (command === "choose") {
      check(args.length === 4, "choose HISTORY ORIGIN ROLE METHODS_CSV AS_OF");
      const state = await readStoredHistory(directory, settings, store);
      console.log(
        JSON.stringify(
          {
            ...recommend(state.events, args[0], args[1], args[2].split(","), args[3]),
            storage_binding: state.storage_binding,
          },
          null,
          2,
        ),
      );
    } else throw new Error("command_required");
  } catch {
    console.error("download_history_failed; inspect request and private evidence locally");
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
