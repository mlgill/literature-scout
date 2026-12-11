#!/usr/bin/env node
// One explicit setting governs collection, preparation and final first-publication screening.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
// An explicit environment path selects private configuration when running from
// a checkout. Installed skills use their adjacent, explicitly installed file.
// Never substitute the example settings when configuration is absent.
export function readDiscoverySettings() {
  if (Object.hasOwn(process.env, "READCUBE_WORKFLOW_SETTINGS")) {
    const file = process.env.READCUBE_WORKFLOW_SETTINGS;
    if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("absolute_settings_path_required");
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  return JSON.parse(fs.readFileSync(new URL("../workflow-settings.json", import.meta.url), "utf8"));
}
export function validateDiscovery(settings) {
  const d = settings?.discovery;
  if (
    !d ||
    !Number.isInteger(d.lookback_months) ||
    d.lookback_months < 1 ||
    "lookback_years" in d ||
    "recommendation_time_range" in d
  )
    throw new Error("explicit_discovery_policy_required");
  return { lookback_months: d.lookback_months };
}
export function validDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function subtractCalendarMonths(end, months) {
  if (!validDate(end)) throw new Error("explicit_valid_run_end_required");
  if (!Number.isInteger(months) || months < 1) throw new Error("positive_calendar_months_required");
  const date = new Date(end + "T00:00:00.000Z"),
    day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}
export function discoveryWindow(settings, end) {
  const policy = validateDiscovery(settings);
  return { start: subtractCalendarMonths(end, policy.lookback_months), end };
}
export function recommendationRange(settings, end) {
  const policy = validateDiscovery(settings);
  discoveryWindow(settings, end);
  return policy.lookback_months <= 12
    ? { option: "last_year", from: subtractCalendarMonths(end, 12) }
    : { option: "all_years", from: null };
}
export function assertDiscoveryWindow(settings, start, end) {
  const expected = discoveryWindow(settings, end);
  if (start !== expected.start) throw new Error("discovery_window_conflicts_with_settings");
  return expected;
}
export function windowStatus(date, window) {
  if (!validDate(date)) return "unknown";
  return date >= window.start && date <= window.end ? "within" : "outside";
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3) throw new Error("explicit_run_end_required");
    console.log(JSON.stringify(discoveryWindow(readDiscoverySettings(), process.argv[2])));
  } catch {
    console.error("discovery_window_failed; explicit valid settings and run end required");
    process.exitCode = 1;
  }
}
