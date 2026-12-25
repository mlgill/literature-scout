import test from "node:test";
import assert from "node:assert/strict";
import { discoveryWindow, windowStatus } from "./discovery-window.mjs";
const settings = (months) => ({ discovery: { lookback_months: months } });
test("exact calendar-month subtraction clamps month ends and leap days", () => {
  for (const [m, end, start] of [
    [24, "2026-10-04", "2024-10-04"],
    [1, "2026-03-31", "2026-02-28"],
    [1, "2024-03-31", "2024-02-29"],
    [12, "2024-02-29", "2023-02-28"],
    [13, "2026-01-31", "2024-12-31"],
    [6, "2026-10-04", "2026-04-04"],
  ])
    assert.deepEqual(discoveryWindow(settings(m), end), { start, end });
});
test("post-screening retains unknown rather than guessing and includes exact boundaries", () => {
  const w = discoveryWindow(settings(24), "2026-10-04");
  for (const [d, s] of [
    [null, "unknown"],
    ["2025", "unknown"],
    ["2024-10-03", "outside"],
    ["2024-10-04", "within"],
    ["2026-10-04", "within"],
    ["2026-10-05", "outside"],
  ])
    assert.equal(windowStatus(d, w), s);
});
