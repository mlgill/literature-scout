import test from "node:test";
import assert from "node:assert/strict";
import { fetchSemantic } from "./semantic-recommend.mjs";

test("only reviewed seed identifiers leave Scout, and throttling never looks like zero recommendations", async (t) => {
  const positive = ["ArXiv:2401.12345"];
  const config = { positive, negative: [], limit: 3 };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    if (options.method === "POST") return new Response(null, { status: 429 });
    return Response.json({
      recommendedPapers: [
        { paperId: "a".repeat(40), title: "Example", publicationDate: null, year: 2025 },
        { paperId: "b".repeat(40), title: "Missing date evidence", publicationDate: "2025-02-29" },
        { paperId: "c".repeat(40), title: "Also relevant", publicationDate: "2025-03-01" },
      ],
    });
  });
  await assert.rejects(fetchSemantic({ ...config, title: "Private work" }));
  await assert.rejects(fetchSemantic({ ...config, negative: ["DOI:10.48550/arXiv.2401.12345v2"] }));
  await assert.rejects(fetchSemantic({ ...config, positive: ["https://example.invalid/private"] }));
  assert.equal(calls.length, 0);
  const result = await fetchSemantic(config);
  assert.equal(result.status, "partial");
  assert.equal(result.rejected[0].position, 2);
  assert.deepEqual(
    result.rows.map((row) => [row.rank, row.published]),
    [
      [1, undefined],
      [3, "2025-03-01"],
    ],
  );
  const { url, options } = calls[0];
  assert.equal(
    decodeURIComponent(url.split("?")[0]),
    "https://api.semanticscholar.org/recommendations/v1/papers/forpaper/ArXiv:2401.12345",
  );
  assert.equal(options.method, "GET");
  assert.equal(options.redirect, "error");
  assert.equal(options.credentials, "omit");
  const negative = ["DOI:10.1234/fixture"];
  const limited = await fetchSemantic({ ...config, negative });
  assert.equal(limited.status, "rate_limited");
  assert.equal(calls.length, 2, "rate limit must not trigger a second transmission");
  assert.equal(calls[1].url.split("?")[0], "https://api.semanticscholar.org/recommendations/v1/papers/");
  assert.deepEqual(JSON.parse(calls[1].options.body), { positivePaperIds: positive, negativePaperIds: negative });
});
