#!/usr/bin/env node
// Pure request resolution. Only the explicit CLI output is written; never settings or preferences.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { discoveryWindow, validDate, readDiscoverySettings } from "./discovery-window.mjs";
import {
  validateComposition,
  validateMetadataPolicy,
  validateWorkflowTopics as topics,
  validateWorkflowProcessing as processing,
  validateWorkflowDestination as destination,
} from "./workflow-settings-schema.mjs";
export { validateComposition, validateMetadataPolicy } from "./workflow-settings-schema.mjs";
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const positive = (x) => Number.isSafeInteger(x) && x > 0;
const exact = (x, keys) => check(object(x) && Object.keys(x).every((k) => keys.includes(k)), "unknown_request_field");

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length === 3 && process.argv[2] === "after-screening") {
      // Name the settings file as the cause. The generic message below points at paths this command does not take.
      let settings;
      try {
        settings = readDiscoverySettings({ optional: true });
      } catch (error) {
        const known = error?.message === "absolute_settings_path_required";
        throw new Error(known ? error.message : "settings_file_unreadable");
      }
      check(object(settings), "settings_file_unreadable");
      const provider = settings.after_screening;
      if (provider === undefined || provider === "screen") console.log(JSON.stringify({ action: "screen" }));
      else {
        check(["zotero", "readcube"].includes(provider), "invalid_after_screening");
        const tag = settings.composition?.destination?.intake_tag;
        check(typeof tag === "string" && tag.trim() && tag === tag.trim(), "intake_tag_required");
        if (provider === "readcube") check(tag === "reading-list", "intake_receipt_requires_reading_list");
        console.log(JSON.stringify({ action: "file", provider, tag }));
      }
      process.exitCode = 0;
    } else {
      check(process.argv.length === 5, "usage_workflow_request_input_run_end_new_output");
      const result = resolveWorkflowRequest(
        readDiscoverySettings(),
        JSON.parse(fs.readFileSync(process.argv[2], "utf8")),
        process.argv[3],
      );
      const fd = fs.openSync(process.argv[4], "wx", 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(result, null, 2) + "\n");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      console.log("workflow_request_verified_no_provider_writes");
    }
  } catch (error) {
    console.error(
      error instanceof Error && /^[a-z_]+$/.test(error.message)
        ? error.message
        : "workflow_request_failed; inspect explicit input and output paths",
    );
    process.exitCode = 1;
  }
}
export function resolveWorkflowRequest(settings, request, end) {
  const c = validateComposition(settings);
  exact(request, [
    "kind",
    "topics",
    "desired_count",
    "window",
    "destination",
    "processing",
    "metadata_fields",
    "scope",
    "reuse_preferences",
    "batch_size",
  ]);
  check(["discovery", "addition", "maintenance"].includes(request.kind), "explicit_request_kind_required");
  const value = (key, configured) => (Object.hasOwn(request, key) ? request[key] : configured);
  check(validDate(end), "explicit_valid_run_end_required");
  if (request.kind !== "discovery") check(!Object.hasOwn(request, "topics"), "topics_only_for_discovery");
  const selectedTopics = request.kind === "discovery" ? topics(value("topics", c.collector.topics)) : [];
  const desired = value("desired_count", c.desired_count);
  check(desired === null || positive(desired), "invalid_desired_count");
  const reuse = value("reuse_preferences", c.reuse_preferences);
  check(typeof reuse === "boolean", "invalid_preference_policy");
  const batchSize = value("batch_size", c.maintenance.batch_size);
  check(positive(batchSize), "invalid_batch_size");
  let window = null;
  if (request.kind === "discovery")
    window = Object.hasOwn(request, "window") ? request.window : discoveryWindow(settings, end);
  else check(!Object.hasOwn(request, "window"), "recency_not_applicable");
  if (request.kind === "discovery")
    check(
      object(window) &&
        validDate(window.start) &&
        validDate(window.end) &&
        window.start <= window.end &&
        window.end <= end,
      "invalid_request_window",
    );
  if (window !== null) exact(window, ["start", "end"]);
  const effective = {
    kind: request.kind,
    topics: selectedTopics,
    desired_count: desired,
    window,
    destination: destination(value("destination", c.destination)),
    processing: processing(value("processing", c.processing)),
    reuse_preferences: reuse,
    batch_size: batchSize,
    collector: { page_size: c.collector.page_size, max_pages: c.collector.max_pages },
  };
  effective.metadata = validateMetadataPolicy({ ...c.metadata, fields: value("metadata_fields", c.metadata.fields) });
  if (Object.hasOwn(request, "scope")) effective.scope = structuredClone(request.scope);
  if (request.kind !== "maintenance")
    check(effective.destination.intake_tag === "reading-list", "intake_receipt_requires_reading_list");
  return {
    schema_version: 1,
    run_end: end,
    request: structuredClone(request),
    effective: structuredClone(effective),
    provenance: Object.fromEntries(
      Object.keys(effective).map((k) => [
        k,
        (k === "window" && window === null) || (k === "topics" && request.kind !== "discovery")
          ? "not_applicable"
          : k === "metadata" && Object.hasOwn(request, "metadata_fields")
            ? "request_fields_and_central_source_order"
            : Object.hasOwn(request, k)
              ? "request"
              : "central_settings",
      ]),
    ),
    persistent_interest_update: false,
    scheduling_change: false,
  };
}
