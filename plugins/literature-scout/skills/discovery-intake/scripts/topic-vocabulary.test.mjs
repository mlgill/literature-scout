import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadTopicVocabulary, reviewTopicVocabulary } from "./topic-vocabulary.mjs";

// A user-supplied vocabulary, not the bundled example, so replacing the example cannot break these tests.
const fixture = {
  schema_version: 1,
  revision: "fixture-1",
  topics: [
    { name: "topic-a", kind: "topic", include: "Fixture topic A.", exclude: "Incidental mentions." },
    { name: "topic-b", kind: "topic", include: "Fixture topic B.", exclude: "Incidental mentions." },
    {
      name: "reading-list",
      kind: "workflow-marker",
      include: "Intake marker.",
      exclude: "Never removed by enrichment.",
    },
  ],
  retired: [{ name: "topic-old", reason: "Fixture mistake for topic-b.", replacement: "topic-b" }],
};

function load(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "topic-vocabulary-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(path.join(dir, "vocabulary.json"), JSON.stringify(fixture));
  return loadTopicVocabulary("vocabulary.json", dir); // relative paths resolve against the supplied skill root
}

test("live revalidation excludes absent, unknown, retired tags and workflow markers from topics", (t) => {
  const vocabulary = load(t);
  const result = reviewTopicVocabulary(vocabulary, {
    complete: true,
    tags: ["topic-a", "topic-old", "brand-new", "reading-list"],
  });
  assert.deepEqual(
    result.eligibleTopics.map((t) => t.name),
    ["topic-a"],
  );
  assert.deepEqual(result.unknownLiveTags, ["brand-new"]);
  assert.deepEqual(
    result.retiredLiveTags.map((t) => t.name),
    ["topic-old"],
  );
  assert(result.absentDefinedTags.includes("topic-b"));
  assert.deepEqual(
    result.workflowMarkers.map((t) => t.name),
    ["reading-list"],
  );
  assert.throws(() => reviewTopicVocabulary(vocabulary, { tags: ["topic-a"] }), /explicit_live/);
});

test("actual MCP partial inventory preserves positive evidence without asserting global absence", (t) => {
  const vocabulary = load(t);
  const result = reviewTopicVocabulary(vocabulary, {
    scanComplete: true,
    complete: false,
    unknownTagRecordIds: ["legacy-paper"],
    tags: [
      { name: "topic-a", count: 2, paperIds: ["a", "b"] },
      { name: "new-unknown", count: 1, paperIds: ["c"] },
    ],
  });
  assert.deepEqual(
    result.eligibleTopics.map((t) => t.name),
    ["topic-a"],
  );
  assert.deepEqual(result.absentDefinedTags, []);
  assert(result.unobservedDefinedTags.includes("topic-b"));
  assert.deepEqual(result.unknownTagRecordIds, ["legacy-paper"]);
  assert.deepEqual(result.unknownLiveTags, ["new-unknown"]);
  assert.equal(result.inventoryComplete, false);
});
