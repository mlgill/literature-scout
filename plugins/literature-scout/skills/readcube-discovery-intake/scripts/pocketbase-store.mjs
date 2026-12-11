// Restricted workflow storage. No provider calls, automatic write retries, or file fallback.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { validateEvent, keys } from "./intake-workflow.mjs";
import {
  parseEvent as parseDownload,
  validateHistory as validateDownloadHistory,
  validateNewEvent as validateNewDownload,
} from "./download-history.mjs";
import continuation from "./intake-continuation.cjs";

const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
export const digest = (value) => createHash("sha256").update(value).digest("hex");
const identityKeys = (e) => [
  ...new Set(
    e.keys.flatMap((k) =>
      k.startsWith("doi:") ? keys({ doi: k.slice(4) }) : k.startsWith("arxiv:") ? keys({ arxiv_id: k.slice(6) }) : [],
    ),
  ),
];
const overlaps = (a, b) => identityKeys(a).some((k) => identityKeys(b).includes(k));
export function validateStorage(settings) {
  const config = settings?.workflow_state?.storage;
  check(config && ["files", "pocketbase"].includes(config.backend), "explicit_storage_backend_required");
  if (config.backend === "pocketbase") {
    const url = new URL(config.base_url);
    check(
      !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === "/" &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))),
      "private_storage_url_required",
    );
    check(config.auth_collection === "discovery_workflows", "restricted_workflow_collection_required");
    for (const field of ["onepassword_vault_id", "onepassword_item_id", "identity_field", "password_field"])
      check(
        typeof config[field] === "string" && /^[a-zA-Z0-9_-]+$/.test(config[field]),
        "explicit_credential_reference_required",
      );
  }
  return config;
}
function contentRow(row) {
  check(
    row &&
      typeof row.path === "string" &&
      path.isAbsolute(row.path) &&
      typeof row.content === "string" &&
      /^[a-f0-9]{64}$/.test(row.sha256),
    "invalid_storage_row",
  );
  check(digest(row.content) === row.sha256, "storage_content_hash_mismatch");
  return row;
}
function profileRow(row) {
  contentRow(row);
  const profile = JSON.parse(row.content);
  check(
    profile.schema_version === 1 && Array.isArray(profile.feedback) && Array.isArray(profile.themes),
    "invalid_profile",
  );
  return profile;
}
function validateRows(snapshot) {
  check(
    snapshot.schema_version === 1 &&
      Array.isArray(snapshot.evidence) &&
      Array.isArray(snapshot.intake_events) &&
      Array.isArray(snapshot.download_events),
    "invalid_storage_snapshot",
  );
  const evidence = new Map();
  for (const row of snapshot.evidence) {
    contentRow(row);
    check(Buffer.byteLength(row.content) === row.byte_length, "evidence_byte_length_mismatch");
    check(!evidence.has(row.sha256) || evidence.get(row.sha256) === row.content, "evidence_hash_collision");
    evidence.set(row.sha256, row.content);
  }
  const intake = new Map(),
    downloads = new Set(),
    downloadValues = [];
  for (const row of snapshot.intake_events) {
    contentRow(row);
    const e = JSON.parse(row.content);
    check(
      e.event_id === row.event_id && e.run_id === row.run_id && e.status === row.status && !intake.has(e.event_id),
      "invalid_intake_row",
    );
    check(
      typeof e.evidence_path === "string" && path.isAbsolute(e.evidence_path) && evidence.has(e.evidence_sha256),
      "missing_checkpoint_evidence",
    );
    validateEvent(e, JSON.parse(evidence.get(e.evidence_sha256)));
    intake.set(e.event_id, e);
  }
  for (const event of intake.values())
    for (const id of event.resolves) {
      const prior = intake.get(id);
      check(prior && prior.event_id !== event.event_id && overlaps(prior, event), "invalid_resolution_target");
    }
  continuation.validateRows(snapshot.intake_events, snapshot.evidence, digest);
  for (const row of snapshot.download_events) {
    contentRow(row);
    const e = parseDownload(row.content);
    check(
      e.event_id === row.event_id &&
        e.outcome === row.outcome &&
        e.role === row.role &&
        e.method === row.method &&
        !downloads.has(e.event_id),
      "invalid_download_row",
    );
    check(evidence.has(e.evidence_sha256), "missing_download_evidence");
    downloads.add(e.event_id);
    downloadValues.push(e);
  }
  validateDownloadHistory(downloadValues);
}
export function validateSnapshot(snapshot) {
  check(
    snapshot &&
      snapshot.head &&
      Number.isSafeInteger(snapshot.head.version) &&
      snapshot.head.version >= 1 &&
      Number.isSafeInteger(snapshot.head.history_version) &&
      snapshot.head.history_version >= 0,
    "invalid_storage_head",
  );
  profileRow(snapshot.profile);
  check(snapshot.head.profile_sha256 === snapshot.profile.sha256, "profile_head_mismatch");
  validateRows(snapshot);
  return snapshot;
}
export function snapshotBinding(snapshot) {
  validateSnapshot(snapshot);
  const head = {
    version: snapshot.head.version,
    history_version: snapshot.head.history_version,
    profile_sha256: snapshot.head.profile_sha256,
  };
  return {
    backend: "pocketbase",
    expected_history_version: head.history_version,
    expected_profile_version: head.version,
    sha256: digest(
      JSON.stringify({
        head,
        intake: snapshot.intake_events.map((r) => [r.event_id, r.sha256]).sort((a, b) => a[0].localeCompare(b[0])),
        downloads: snapshot.download_events.map((r) => [r.event_id, r.sha256]).sort((a, b) => a[0].localeCompare(b[0])),
      }),
    ),
  };
}
export function evidenceRow(file) {
  check(path.isAbsolute(file), "absolute_evidence_required");
  const bytes = fs.readFileSync(file),
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  check(Buffer.from(content).equals(bytes), "evidence_not_roundtripping_utf8");
  return { path: file, sha256: digest(bytes), byte_length: bytes.length, content };
}
export function eventRow(event, directory, kind) {
  check(path.isAbsolute(directory) && /^[a-zA-Z0-9_-]+$/.test(event.event_id), "invalid_event_path");
  const content = JSON.stringify(event, null, 2) + "\n";
  const common = {
    event_id: event.event_id,
    path: path.join(directory, event.event_id + ".json"),
    sha256: digest(content),
    content,
  };
  check(["intake", "download"].includes(kind), "invalid_event_kind");
  return kind === "intake"
    ? { ...common, status: event.status, run_id: event.run_id }
    : { ...common, outcome: event.outcome, role: event.role, method: event.method };
}
function mergeRows(existing, incoming, key) {
  const rows = new Map(existing.map((r) => [r[key], r]));
  for (const row of incoming) {
    const prior = rows.get(row[key]);
    check(!prior || prior.sha256 === row.sha256, "immutable_event_conflict");
    rows.set(row[key], row);
  }
  return [...rows.values()];
}
function containsBundle(snapshot, bundle) {
  return (
    ["intake_events", "download_events"].every((kind) =>
      bundle[kind].every((row) =>
        snapshot[kind].some((saved) => saved.event_id === row.event_id && saved.sha256 === row.sha256),
      ),
    ) && bundle.evidence.every((row) => snapshot.evidence.some((saved) => saved.sha256 === row.sha256))
  );
}
export class PocketBaseStore {
  #config;
  #fetch;
  #credentials;
  #token;
  constructor({ config, fetch, credentials }) {
    validateStorage({ workflow_state: { storage: config } });
    check(
      config.backend === "pocketbase" && typeof fetch === "function" && typeof credentials === "function",
      "explicit_pocketbase_dependencies_required",
    );
    this.#config = config;
    this.#fetch = fetch;
    this.#credentials = credentials;
    this.#token = null;
  }
  async #request(route, method, body, authenticated) {
    let response;
    try {
      const headers = { "Content-Type": "application/json" };
      if (authenticated) headers.Authorization = this.#token;
      const options = { method, headers, redirect: "error" };
      if (body !== undefined) options.body = JSON.stringify(body);
      response = await this.#fetch(new URL(route, this.#config.base_url), options);
    } catch {
      throw new Error("pocketbase_transport_failed");
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) this.#token = null;
      throw new Error(`pocketbase_http_${response.status}`);
    }
    try {
      return await response.json();
    } catch {
      throw new Error("invalid_pocketbase_response");
    }
  }
  async #authenticate() {
    if (this.#token !== null) return;
    let login;
    try {
      login = await this.#credentials();
    } catch {
      throw new Error("pocketbase_credential_unavailable");
    }
    check(
      login &&
        typeof login.identity === "string" &&
        login.identity &&
        typeof login.password === "string" &&
        login.password,
      "pocketbase_credential_unavailable",
    );
    const result = await this.#request(
      "/api/collections/" + this.#config.auth_collection + "/auth-with-password",
      "POST",
      login,
      false,
    );
    check(
      typeof result.token === "string" &&
        result.token &&
        result.record?.collectionName === this.#config.auth_collection &&
        result.record.active === true,
      "restricted_pocketbase_auth_required",
    );
    this.#token = result.token;
  }
  async snapshot() {
    await this.#authenticate();
    return validateSnapshot(await this.#request("/api/readcube/workflow/snapshot", "GET", undefined, true));
  }
  async append(bundle) {
    check(
      bundle?.schema_version === 1 &&
        Array.isArray(bundle.evidence) &&
        Array.isArray(bundle.intake_events) &&
        Array.isArray(bundle.download_events) &&
        bundle.intake_events.length + bundle.download_events.length > 0,
      "invalid_append_bundle",
    );
    check(
      Number.isSafeInteger(bundle.expected_history_version) &&
        bundle.expected_history_version >= 0 &&
        Number.isSafeInteger(bundle.expected_profile_version) &&
        bundle.expected_profile_version >= 1,
      "explicit_append_versions_required",
    );
    const before = await this.snapshot();
    const merged = {
      ...before,
      evidence: mergeRows(before.evidence, bundle.evidence, "sha256"),
      intake_events: mergeRows(before.intake_events, bundle.intake_events, "event_id"),
      download_events: mergeRows(before.download_events, bundle.download_events, "event_id"),
    };
    validateSnapshot(merged);
    if (containsBundle(before, bundle)) return { ...before, append_outcome: "already_present" };
    const now = new Date().toISOString();
    for (const row of bundle.download_events)
      if (!before.download_events.some((old) => old.event_id === row.event_id))
        validateNewDownload(parseDownload(row.content), now);
    check(
      before.head.history_version === bundle.expected_history_version &&
        before.head.version === bundle.expected_profile_version,
      "stale_storage_reprepare",
    );
    continuation.validateAppend(
      merged.intake_events,
      merged.evidence,
      bundle.intake_events
        .filter((row) => !before.intake_events.some((old) => old.event_id === row.event_id))
        .map((row) => row.event_id),
      digest,
    );
    // Even a successful acknowledgement is not enough: exact immutable rows must read back.
    // On a lost response do this same read, never replay the mutation.
    try {
      await this.#request("/api/readcube/workflow/append", "POST", bundle, true);
    } catch (error) {
      if (this.#token === null || /^pocketbase_http_4/.test(error.message)) throw error;
      let recovered;
      try {
        recovered = await this.snapshot();
      } catch {
        throw new Error("pocketbase_append_outcome_unknown");
      }
      check(containsBundle(recovered, bundle), "pocketbase_append_outcome_unknown");
      check(
        recovered.head.version === bundle.expected_profile_version &&
          recovered.head.profile_sha256 === before.head.profile_sha256,
        "pocketbase_checkpoint_durable_profile_changed_reconcile_before_dispatch",
      );
      return { ...recovered, append_outcome: "reconciled_in_this_call" };
    }
    let after;
    try {
      after = await this.snapshot();
    } catch {
      throw new Error("pocketbase_append_outcome_unknown");
    }
    check(containsBundle(after, bundle), "pocketbase_append_readback_mismatch");
    check(
      after.head.version === bundle.expected_profile_version &&
        after.head.profile_sha256 === before.head.profile_sha256,
      "pocketbase_checkpoint_durable_profile_changed_reconcile_before_dispatch",
    );
    return { ...after, append_outcome: "confirmed_in_this_call" };
  }
  async updateProfile(profile, head) {
    profileRow(profile);
    check(
      head && Number.isSafeInteger(head.version) && head.version >= 1 && /^[a-f0-9]{64}$/.test(head.profile_sha256),
      "explicit_profile_head_required",
    );
    await this.#authenticate();
    try {
      await this.#request(
        "/api/readcube/workflow/profile",
        "PUT",
        { expected_version: head.version, expected_profile_sha256: head.profile_sha256, profile },
        true,
      );
    } catch (error) {
      if (this.#token === null || /^pocketbase_http_4/.test(error.message)) throw error;
      let recovered;
      try {
        recovered = await this.snapshot();
      } catch {
        throw new Error("pocketbase_profile_outcome_unknown");
      }
      check(recovered.profile.sha256 === profile.sha256, "pocketbase_profile_conflict_or_unknown");
      return recovered;
    }
    const after = await this.snapshot();
    check(after.profile.sha256 === profile.sha256, "pocketbase_profile_readback_mismatch");
    return after;
  }
}
export async function liveStore(settings) {
  const config = validateStorage(settings);
  check(config.backend === "pocketbase", "pocketbase_backend_required");
  const { readOnePasswordCredential } = await import("./onepassword-reader.mjs");
  return new PocketBaseStore({
    config,
    fetch: globalThis.fetch,
    credentials: async () => {
      const reference = (field) => `op://${config.onepassword_vault_id}/${config.onepassword_item_id}/${field}`;
      return {
        identity: readOnePasswordCredential(
          reference(config.identity_field),
          spawnSync,
          process.env,
          settings.credential_reader,
        ),
        password: readOnePasswordCredential(
          reference(config.password_field),
          spawnSync,
          process.env,
          settings.credential_reader,
        ),
      };
    },
  });
}
