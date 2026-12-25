const safeCodes = new Set([
  "rate_limited",
  "authentication_required",
  "authentication_failed",
  "unexpected_redirect",
  "readcube_operation_failed",
  "permission_denied",
  "current_ordinary_list_required",
  "library_scope_unavailable",
  "record_identity_mismatch",
  "incomplete_list_inventory",
  "duplicate_list_id",
  "recommendation_seed_changed",
  "unexpected_response_schema",
  "network_error",
  "service_error",
  "not_found",
  "session_changed",
  "credential_access_failed",
  "credential_setting_missing",
  "recommendation_pagination_inconsistent",
  "recommendation_cursor_missing",
  "recommendation_cursor_repeated",
  "recommendations_changed_during_scan",
  "recommendation_page_exceeds_budget",
]);
const check = (yes, code = "native_mcp_incompatible_receipt") => {
  if (!yes) throw new Error(code);
};
function failure(value) {
  if (value === null) return null;
  check(value && safeCodes.has(value.code));
  const retry = value.retryAfterSeconds;
  check(retry === null || (Number.isSafeInteger(retry) && retry >= 0));
  return { code: value.code, retryAfterSeconds: retry };
}
const nullableText = (v) => v === null || typeof v === "string";
const nonnegative = (v) => Number.isSafeInteger(v) && v >= 0;

const tool = "get_native_list_recommendations";
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  check(!result.isError && result.content.length === 1 && result.content[0].type === "text");
  return JSON.parse(result.content[0].text);
}

// Host-supplied capability only. No startup, credentials, retries or file fallback.
export async function recommendations({ client, request, authorized }) {
  if (authorized !== true || !client) return { status: "unavailable", reason: "authorization_or_client_required" };
  try {
    request = { ...request };
    check(Object.keys(request).sort().join(" ") === "from libraryId listId maxPages maxResults pageSize through");
    check([request.listId, request.libraryId].every((v) => typeof v === "string" && v.trim().length > 0));
    check(
      [request.from, request.through].every(
        (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v).toISOString().slice(0, 10) === v,
      ) && request.from <= request.through,
    );
    check(
      [
        [request.pageSize, 100],
        [request.maxPages, 50],
        [request.maxResults, 5000],
      ].every(([v, m]) => Number.isSafeInteger(v) && v >= 1 && v <= m),
    );

    const names = (await client.listTools()).tools.map((x) => x.name);
    if (!names.includes(tool) || !names.includes("get_status"))
      return { status: "unavailable", reason: "missing_capability" };
    const status = await call(client, "get_status", {});
    if (!Array.isArray(status.implemented) || !status.implemented.includes(tool))
      return { status: "unavailable", reason: "missing_capability" };
    return validate(await call(client, tool, { ...request }), request);
  } catch {
    return { status: "failed", reason: "invalid_request_or_mcp_failure" };
  }
}

function validate(r, request) {
  check(
    r.schemaVersion === 1 &&
      r.source === "readcube_native" &&
      r.scope?.libraryId === request.libraryId &&
      r.scope?.listId === request.listId &&
      r.scope?.kind === "ordinary_list" &&
      typeof r.scope.listName === "string" &&
      r.requestedWindow?.from === request.from &&
      r.requestedWindow?.through === request.through &&
      r.requestedWindow.inclusive === true &&
      r.effectivePreset === "anytime" &&
      Array.isArray(r.candidates) &&
      r.candidates.length <= request.maxResults &&
      ["empty", "no_verified_in_range", "partial", "unavailable"].includes(r.status),
  );
  const c = r.coverage;
  check(
    c &&
      typeof c.complete === "boolean" &&
      nonnegative(c.pages) &&
      c.pages <= request.maxPages &&
      nonnegative(c.returned) &&
      c.returned === r.candidates.length &&
      c.returned <= c.pages * request.pageSize &&
      (c.providerTotal === null || nonnegative(c.providerTotal)) &&
      (c.providerTotal === null || c.returned <= c.providerTotal) &&
      c.maxPages === request.maxPages &&
      c.maxResults === request.maxResults &&
      ["provider_failure", "exhausted", "budget_limited"].includes(c.reason),
  );
  const fail = failure(r.failure);
  check((fail !== null) === (c.reason === "provider_failure"));
  check(c.complete === (c.reason === "exhausted"));
  check(!c.complete || (c.pages > 0 && c.returned === c.providerTotal));
  check(
    c.reason !== "budget_limited" ||
      (c.returned < c.providerTotal && (c.pages === request.maxPages || c.returned === request.maxResults)),
  );
  check(r.status !== "empty" || (c.complete && c.returned === 0 && c.providerTotal === 0));
  check(r.status !== "no_verified_in_range" || (c.complete && c.returned > 0));
  check(r.status !== "unavailable" || (!c.complete && c.returned === 0 && fail !== null));
  check(r.status !== "partial" || (!c.complete && c.returned > 0));
  const candidates = r.candidates.map((row, i) => {
    check(row && typeof row.title === "string" && row.title.trim().length > 0, "native_mcp_invalid_candidate");
    check(
      ["abstract", "doi", "arxivId", "journal", "url", "nativeId"].every((k) => nullableText(row[k])) &&
        row.providerRank === i + 1 &&
        row.windowStatus === "unverified",
      "native_mcp_invalid_candidate",
    );
    check(
      (row.nativeId === null || /^[a-zA-Z0-9_-]{1,128}$/.test(row.nativeId)) &&
        (row.doi === null || /^10\.\d+(?:\.\d+)*\/[^?&#%\s\p{C}]+$/u.test(row.doi)) &&
        (row.arxivId === null || /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i.test(row.arxivId)),
      "native_mcp_invalid_candidate",
    );
    const d = row.dateEvidence;
    check(
      d &&
        ["year", "month"].every((k) => d[k] === null || typeof d[k] === "string" || typeof d[k] === "number") &&
        nullableText(d.providerPublicationDate) &&
        ["day", "month", "year", "unknown"].includes(d.precision) &&
        d.source === "readcube_native" &&
        d.firstPublicationVerified === false,
      "native_mcp_invalid_candidate",
    );
    check(
      row.url === null ||
        (row.doi !== null && row.url === `https://doi.org/${row.doi}` && !/[?&#%\s]/.test(row.doi)) ||
        (row.arxivId !== null && /^[\w./-]+$/.test(row.arxivId) && row.url === `https://arxiv.org/abs/${row.arxivId}`),
      "native_mcp_invalid_candidate",
    );
    return {
      title: row.title,
      abstract: row.abstract,
      doi: row.doi,
      arxivId: row.arxivId,
      journal: row.journal,
      url: row.url,
      nativeId: row.nativeId,
      providerRank: row.providerRank,
      windowStatus: "unverified",
      dateEvidence: {
        year: d.year,
        month: d.month,
        providerPublicationDate: d.providerPublicationDate,
        precision: d.precision,
        source: "readcube_native",
        firstPublicationVerified: false,
      },
    };
  });
  const coverage = {
    complete: c.complete,
    pages: c.pages,
    providerTotal: c.providerTotal,
    returned: c.returned,
    maxPages: c.maxPages,
    maxResults: c.maxResults,
    reason: c.reason,
  };
  const receipt = {
    schemaVersion: 1,
    source: "readcube_native",
    scope: {
      libraryId: r.scope.libraryId,
      listId: r.scope.listId,
      listName: r.scope.listName,
      kind: "ordinary_list",
    },
    requestedWindow: { from: request.from, through: request.through, inclusive: true },
    effectivePreset: "anytime",
    status: r.status,
    coverage,
    failure: fail,
  };

  return { ...receipt, candidates };
}
