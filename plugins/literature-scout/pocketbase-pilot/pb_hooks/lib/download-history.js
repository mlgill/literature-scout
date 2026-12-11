// Pure schema/relationship validation shared by manifest import and live append.
// Original rows are never rewritten. Digests always bind exact row.content bytes.
const need = (ok, code) => {
  if (!ok) throw new Error(code);
};
const id = (value) => typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value);
const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const iso = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value.replace(/Z$/, value.includes(".") ? "Z" : ".000Z");
const methods = ["direct", "playwright-headless", "playwright-visible", "playwright", "desktop"];
function canonicalNewOrigin(origin) {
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

function validate(value) {
  need(value && [1, 2].includes(value.schema_version) && id(value.event_id), "invalid_event");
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
  if (value.schema_version === 1) {
    need(typeof value.observed_at === "string" && Number.isFinite(Date.parse(value.observed_at)), "invalid_time");
    fields.push("observed_at");
  } else {
    need(value.event_kind === "observation_correction", "invalid_correction_kind");
    need(
      id(value.target_event_id) && value.target_event_id !== value.event_id && sha(value.target_event_sha256),
      "invalid_correction_target"
    );
    need(iso(value.recorded_at), "invalid_correction_recorded_time");
    need(value.corrected_observed_at === null || iso(value.corrected_observed_at), "invalid_corrected_time");
    need(
      value.corrected_observed_at === null || Date.parse(value.corrected_observed_at) <= Date.parse(value.recorded_at),
      "corrected_time_after_recorded_time"
    );
    fields.push("event_kind", "target_event_id", "target_event_sha256", "corrected_observed_at", "recorded_at");
  }
  // Goja has no WHATWG URL. Accept only an HTTPS origin, never credentials,
  // paths, queries or fragments. Client additionally canonicalizes with URL.
  need(
    typeof value.origin === "string" && /^https:\/\/(?:[a-z0-9_.-]+|\[[a-f0-9:]+\])(?::[0-9]+)?$/.test(value.origin),
    "exact_https_origin_required"
  );
  const port = value.origin.match(/:([0-9]+)$/);
  need(!port || (Number(port[1]) <= 65535 && Number(port[1]) !== 443), "exact_https_origin_required");
  need(["primary", "supplement"].includes(value.role) && methods.includes(value.method), "invalid_scope");
  need(["verified", "failed", "blocked"].includes(value.outcome), "invalid_outcome");
  need(
    ["verified_file", "http_denied", "challenge", "invalid_file", "network_error", "manual_required", "other"].includes(
      value.reason
    ),
    "invalid_reason"
  );
  need(
    typeof value.evidence_path === "string" && value.evidence_path[0] === "/" && sha(value.evidence_sha256),
    "evidence_required"
  );
  need(
    Object.keys(value).every((key) => fields.includes(key)),
    "unexpected_field"
  );
  return value;
}

function validateRows(rows, digest, newIds, now) {
  need(
    Array.isArray(rows) && typeof digest === "function" && Array.isArray(newIds),
    "explicit_download_validation_context_required"
  );
  if (newIds.length) need(iso(now), "explicit_current_time_required");
  const byId = new Map(),
    corrected = new Set();
  for (const row of rows) {
    need(typeof row.content === "string" && digest(row.content) === row.sha256, "download_payload_digest_mismatch");
    const value = validate(JSON.parse(row.content));
    need(
      row.event_id === value.event_id &&
        row.outcome === value.outcome &&
        row.role === value.role &&
        row.method === value.method,
      "download_extracted_fields_mismatch"
    );
    need(!byId.has(value.event_id), "duplicate_download_event");
    byId.set(value.event_id, { row, value });
    if (newIds.includes(value.event_id)) {
      if (value.schema_version === 1)
        need(canonicalNewOrigin(value.origin), "canonical_ascii_download_origin_required");
      const time = value.schema_version === 1 ? value.observed_at : value.recorded_at;
      need(iso(time), "explicit_utc_time_required");
      need(Date.parse(time) <= Date.parse(now), "future_download_time");
    }
  }
  for (const { value } of byId.values())
    if (value.schema_version === 2) {
      const target = byId.get(value.target_event_id);
      need(target && target.value.schema_version === 1, "correction_target_must_be_observation");
      need(target.row.sha256 === value.target_event_sha256, "correction_target_hash_mismatch");
      need(
        ["origin", "role", "method", "outcome", "reason"].every((key) => value[key] === target.value[key]),
        "correction_scope_mismatch"
      );
      need(!corrected.has(value.target_event_id), "conflicting_download_corrections");
      corrected.add(value.target_event_id);
    }
  return rows;
}
module.exports = { validate, validateRows, canonicalNewOrigin };
