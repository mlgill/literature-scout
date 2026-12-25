import assert from "node:assert/strict";
import test from "node:test";
import { recommendations } from "./readcube-recommendations.mjs";

test("missing authorization, unavailable tools and failed reads cannot look like an empty search", async () => {
  const request = {
    libraryId: "library",
    listId: "list",
    from: "2026-01-01",
    through: "2026-03-31",
    pageSize: 10,
    maxPages: 1,
    maxResults: 10,
  };
  const names = ["get_status", "get_native_list_recommendations"];
  let enabled = false,
    sent = false;
  let listed = false,
    receipt,
    forwarded;
  const client = {
    async listTools() {
      return { tools: (listed ? names : []).map((name) => ({ name })) };
    },
    async callTool({ name, arguments: args }) {
      if (name === "get_status")
        return { content: [{ type: "text", text: JSON.stringify({ implemented: enabled ? names : [] }) }] };
      sent = true;
      forwarded = args;
      if (receipt) return { content: [{ type: "text", text: JSON.stringify(receipt) }] };
      return { isError: true, content: [{ type: "text", text: "unavailable" }] };
    },
  };
  const run = (authorized) => recommendations({ authorized, client, request });
  assert.equal((await run(true)).status, "unavailable");
  listed = true;
  assert.equal((await run(true)).status, "unavailable");
  enabled = true;
  request.from = "+010000-01";
  assert.equal((await run(true)).status, "failed");
  request.from = "2026-01-01";
  assert.equal((await run(false)).status, "unavailable");
  assert.equal(sent, false);
  assert.equal((await run(true)).status, "failed");
  assert.deepEqual(forwarded, request);
  const scope = { libraryId: "library", listId: "list", kind: "ordinary_list", listName: "Fixture" };
  const coverage = {
    pages: 1,
    returned: 0,
    maxPages: 1,
    maxResults: 10,
    providerTotal: 0,
    complete: true,
    reason: "exhausted",
  };
  receipt = {
    schemaVersion: 1,
    source: "readcube_native",
    scope,
    requestedWindow: { from: request.from, through: request.through, inclusive: true },
    effectivePreset: "anytime",
    candidates: [],
    status: "empty",
    coverage,
    failure: null,
  };
  const read = async () => (await run(true)).status;
  assert.equal(await read(), "empty");
  scope.listId = "other";
  assert.equal(await read(), "failed");
  scope.listId = "list";
  coverage.providerTotal = 1;
  assert.equal(await read(), "failed");
  coverage.complete = false;
  coverage.reason = "provider_failure";
  receipt.status = "unavailable";
  assert.equal(await read(), "failed");
  receipt.failure = { code: "rate_limited", retryAfterSeconds: 10 };
  assert.equal(await read(), "unavailable");
  const dateEvidence = {
    year: 2026,
    month: null,
    providerPublicationDate: null,
    precision: "year",
    source: "readcube_native",
    firstPublicationVerified: false,
  };
  const row = {
    title: "Unverified observation",
    providerRank: 1,
    abstract: null,
    doi: null,
    arxivId: null,
    journal: null,
    nativeId: null,
    url: null,
    windowStatus: "unverified",
    dateEvidence,
  };
  receipt.candidates = [row];
  coverage.returned = 1;
  coverage.providerTotal = 2;
  receipt.status = "partial";
  assert.equal(await read(), "partial");
  coverage.providerTotal = 1;
  coverage.complete = true;
  coverage.reason = "exhausted";
  receipt.failure = null;
  receipt.status = "no_verified_in_range";
  assert.equal(await read(), "no_verified_in_range");
  dateEvidence.firstPublicationVerified = true;
  assert.equal(await read(), "failed");
  dateEvidence.firstPublicationVerified = false;
  row.url = "https://example.invalid";
  assert.equal(await read(), "failed");
});
