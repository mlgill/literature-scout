# Source-aware downloads

Acquisition is a local pipeline stage, not a library operation. Do not create a ReadCube record or invent an ID just to download a paper. Import/attach only after the existing identity, date, duplicate and authorization checks.

Routine discovery/intake uses `primary` only and skips every supplement, whether or not the main PDF is available. Main-PDF failure for any reason leaves a bibliographic entry with that PDF pending, not a supplement-download fallback. The supplement routing, format validation and history support below are retained for optional, explicitly requested supplement work; they are not intake requirements.

Read the explicit `downloads` settings. Before retrieval, run `scripts/download-history.mjs choose HISTORY ORIGIN ROLE METHODS_CSV AS_OF` with the exact source origin, `primary` or `supplement`, configured allowed methods and current ISO time. Use the most recent result for each method to choose a route for that origin and file role. A successful paper download says nothing about supplements or other publishers.

Try an available non-desktop method first. If a publisher requires a signed-in session, use the authorized account and pause for any user-only approval. Use desktop control only as a last resort for the requested download, when `downloads.allowed_methods` includes `desktop`. Follow `downloads.desktop_policy` and ask before switching only if `downloads.desktop_requires_explicit_request` is true. A visible browser (`playwright-visible`) counts as browser automation. Download permission does not authorize purchases or library changes.

A website navigation or HTTP 200 alone is not a download success. Record success only after local file parsing, paper identity/version inspection and integrity checks. Record real failures too, without converting an HTTP denial into a claim of paywall or no supplements. Avoid automatic retry loops and timeouts.

## Standalone direct downloader

The downloader is part of the `readcube` plugin from the `readcube-mcp` repository, not this repository. The installed `readcube` plugin's directory is two levels above the directory that holds the installed `readcube-research-workflows` skill's `SKILL.md` (`PLUGIN_ROOT/skills/readcube-research-workflows/SKILL.md`). From that directory run:

`node dist/acquire-document.js REQUEST_JSON EXISTING_PRIVATE_OUTPUT_DIRECTORY`

From a `readcube-mcp` checkout's `plugins/readcube` directory with locked dependencies installed, the source equivalent is `node --import tsx scripts/acquire-document.ts REQUEST_JSON EXISTING_PRIVATE_OUTPUT_DIRECTORY`.

The request has `paper_title` (verified title) and `acquisition` (the explicit `acquisitionInputSchema` in `plugins/readcube/src/acquisition.ts` in the `readcube-mcp` repository, except `document.path` is allocated by the runner and can be omitted). No `libraryId`, `paperId` or `primaryPolicy` is needed. Include inspected identity, source URL, original filename, role/version, media type, byte/redirect limits, allowed origins, exact source size/hash or null, and checked-source coverage. Never put signed URLs or credentials in a request file: use a canonical public URL or an approved browser download instead.

Each attempt creates a private `paper-IDENTITYHASH-RANDOM` directory under the supplied existing root. It preserves the original filename inside that directory and writes `acquisition.jsonl` alongside it, binding verified title, DOI/title identity, role, version, source and the resulting bytes/hash. The distinct directory protects different papers with the same filename, repeated downloads, and even equal-title DOI-less papers. The final file is published without overwriting. Preserve the directory/receipt and inspect the finished receipt; a started-only receipt is unresolved, not success. Do not repeat blindly after interruption.

This CLI uses the existing DNS/redirect restrictions and parser and makes no library calls. An older installed MCP may expose a schema that requires library and paper IDs; do not use fake IDs to satisfy it.

### Interrupted-attempt recovery

ReadCube 0.9.2 introduced schema-2 journals with a durable validated checkpoint before publishing the file, then a finished receipt. For an interrupted attempt, resolve the active installed `readcube` plugin directory as described above and use `node ABS_INSTALLED_PLUGIN_ROOT/dist/reconcile-acquisition.js ABSOLUTE_ATTEMPT_DIRECTORY NEW_ABSOLUTE_REPORT_JSON`, or run `node --import tsx scripts/reconcile-acquisition.ts ABSOLUTE_ATTEMPT_DIRECTORY NEW_ABSOLUTE_REPORT_JSON` from an explicitly selected `readcube-mcp` checkout's `plugins/readcube` directory. Check the installed version and helper path before use. The new private report must be outside the attempt directory. The helper is offline: it never downloads, retries, attaches, or changes the original file/journal.

Recovery binds exact local bytes/hash, canonical paths, file/directory/journal identity and checkpoint provenance. Preserve the original directory; copying it invalidates identity-based recovery. Missing, truncated, conflicting or legacy schema-1 evidence remains uncertain under this contract. An uncertain recovery report does not invalidate a separately verified historical receipt, nor authorize retry.

`verified-recovered-local` establishes checkpoint-matching local bytes, not independent publisher integrity. `sourceIntegrityVerified` requires a supplied matching source SHA-256; source-size agreement is reported separately. When no finished receipt exists, `download_observed_at` remains null: validation and inspection timestamps must not be substituted for the unknown completion time. Inspect the report before any separately authorized attachment or history operation; do not automatically create a download-history success from recovery alone.

## Record source experience

Use `scripts/download-history.mjs record HISTORY REQUEST_JSON` after a verified success or observed failure. Request fields: `schema_version: 1`, unique `event_id`, ISO `observed_at`, exact HTTPS `origin`, `role`, `method` (`direct`, `playwright-headless`, `playwright-visible`, `desktop`), `outcome` (`verified`, `failed`, `blocked`), `reason` (`verified_file`, `http_denied`, `challenge`, `invalid_file`, `network_error`, `manual_required`, `other`), and absolute `evidence_path`. The helper binds the evidence checksum and writes a new 0600 event; it never overwrites. Legacy `playwright` events remain readable but are not assigned a mode without evidence. Append mode-specific observations from their original evidence rather than rewriting history. Keep sanitized evidence in the private run directory. History stores no cookies, query strings, signed links, raw error text or authentication state. A missing history directory is a setup error, not silent empty history.

The explicit `workflow_state.storage.backend` also controls download observations. In `files` mode the helper writes the new private event described above. In `pocketbase` mode, `choose` reads the authenticated snapshot and returns a `storage_binding`; include that binding alongside the event fields in the subsequent `record` request. `record` verifies the stored event and returns a new binding without writing the old history directory. If there is no prior choice result, obtain a binding with `scripts/workflow-state.mjs snapshot NEW_PRIVATE_JSON` before recording. A stale binding requires reviewing the current snapshot, never silently forcing the write or falling back to files. The directory argument is source provenance in PocketBase mode. See [coordinated-intake.md](coordinated-intake.md).

Record actual methods, not proposed ones. Do not seed ChemRxiv success from a page visit or label a native Save dialog as Playwright. Success on downloaded bytes does not mean ReadCube attachment succeeded. Read history before future downloads and append observations afterward; this is agent-coordinated routing, not an unattended browser service.

## Correct an inaccurate observation without rewriting history

Only append a correction when the user has authorized correcting the history and evidence establishes the error. Keep the original event, evidence and receipts immutable. Obtain a fresh verified snapshot and retain its exact storage binding; never replace a stale binding merely to force a write through. Use the same `record HISTORY REQUEST_JSON` route, with a new unique event ID and this correction contract:

- `schema_version: 2`, `event_kind: "observation_correction"`, `event_id`.
- `target_event_id` identifies one schema-1 observation. `target_event_sha256` is the hash of that exact stored row's `content` bytes, not a reserialization of its parsed JSON. For file storage, hash the unchanged event file's exact bytes.
- Copy `origin`, `role`, `method`, `outcome` and `reason` exactly from that target. This correction only fixes time; it cannot change what happened or the source scope.
- `corrected_observed_at` is the exact evidenced UTC timestamp, or explicit `null` when timing cannot be established. Do not infer a timestamp from a nearby screenshot, file name or another attempt. `recorded_at` is the actual current UTC time when the correction is prepared, never an estimated observation time.
- `evidence_path` points to new private evidence documenting the error and the known timing limits. The helper binds `evidence_sha256`. Include the current `storage_binding` in PocketBase mode.

One correction per original observation is supported. Missing targets, wrong target hashes, corrections targeting corrections, conflicting second corrections and changed source/role/method/outcome/reason are rejected. If a correction itself needs correcting, stop and request a separately reviewed extension; do not make a correction chain or edit canonical rows. Preserve a lost-response receipt and reconcile the exact saved correction before taking any further action; no blind replay.

Routing applies corrections as of `recorded_at`, without counting a correction as another download. A null-time observation remains in `excluded` output and makes that method's chronology uncertain: an older success cannot become preferred. A trusted observation strictly later than the correction's `recorded_at` can establish newer ordering; a later failure still disqualifies the method. Other source/role/method scopes are unaffected. Read back the correction, unchanged original row hash, and routing result after append.

New observation writes require real UTC times and reject future timestamps. Historical v1 timestamps remain readable, including previously stored bad times awaiting correction. New observations accept canonical ASCII source hostnames and canonical IPv4/IPv6 origins; numeric aliases, noncanonical IP forms and new internationalized/punycode hostnames fail closed. Existing internationalized observations remain readable and can receive same-origin corrections. File storage uses an exclusive writer lock with no automatic retries or stale-lock removal; inspect a retained lock before any manual recovery.

Validate changes with `node --test scripts/download-history.test.mjs` from this skill and the acquisition tests from the implementation package.
