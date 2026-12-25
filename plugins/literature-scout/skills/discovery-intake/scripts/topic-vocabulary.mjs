import fs from "node:fs";
import path from "node:path";

const text = (value) => typeof value === "string" && value.trim().length > 0;
const check = (condition, message) => {
  if (!condition) throw new Error(message);
};

export function validateTopicVocabulary(value) {
  check(value?.schema_version === 1 && text(value.revision), "invalid_topic_vocabulary");
  check(Array.isArray(value.topics) && Array.isArray(value.retired), "invalid_topic_vocabulary");
  const names = new Set();
  for (const topic of value.topics) {
    check(text(topic.name) && topic.name === topic.name.trim() && !names.has(topic.name), "duplicate_or_invalid_topic");
    check(
      ["topic", "workflow-marker"].includes(topic.kind) && text(topic.include) && text(topic.exclude),
      "invalid_topic_definition",
    );
    names.add(topic.name);
  }
  for (const topic of value.retired) {
    check(text(topic.name) && !names.has(topic.name) && text(topic.reason), "duplicate_or_invalid_retired_topic");
    check(
      topic.replacement === null || value.topics.some((item) => item.name === topic.replacement),
      "invalid_topic_replacement",
    );
    names.add(topic.name);
  }
  return value;
}

// Relative settings paths are rooted at the selected skill, never cwd or a cache version.
export function loadTopicVocabulary(configuredPath, skillRoot) {
  check(
    text(configuredPath) && text(skillRoot) && path.isAbsolute(skillRoot),
    "explicit_topic_vocabulary_path_and_skill_root_required",
  );
  return validateTopicVocabulary(JSON.parse(fs.readFileSync(path.resolve(skillRoot, configuredPath), "utf8")));
}

// This is eligibility, not a classifier or permission to write. The caller must supply
// a fresh live inventory and evidence-backed decisions for individual papers.
export function reviewTopicVocabulary(vocabulary, liveInventory) {
  validateTopicVocabulary(vocabulary);
  check(
    typeof liveInventory?.complete === "boolean" && Array.isArray(liveInventory.tags),
    "explicit_live_tag_inventory_required",
  );
  check(!(liveInventory.complete && liveInventory.scanComplete === false), "contradictory_live_tag_inventory");
  const names = liveInventory.tags.map((item) => (typeof item === "string" ? item : item?.name));
  check(names.every(text), "invalid_live_tag_names");
  const live = new Set(names);
  const known = new Set([...vocabulary.topics, ...vocabulary.retired].map((item) => item.name));
  return {
    revision: vocabulary.revision,
    inventoryComplete: liveInventory.complete,
    // Omitted tag metadata is not an empty tag array. Positive names remain useful;
    // negative vocabulary conclusions require complete scan and tag coverage.
    unknownTagRecordIds: Array.isArray(liveInventory.unknownTagRecordIds)
      ? [...liveInventory.unknownTagRecordIds]
      : null,
    eligibleTopics: vocabulary.topics.filter((item) => item.kind === "topic" && live.has(item.name)),
    workflowMarkers: vocabulary.topics.filter((item) => item.kind === "workflow-marker" && live.has(item.name)),
    absentDefinedTags: liveInventory.complete
      ? vocabulary.topics.filter((item) => !live.has(item.name)).map((item) => item.name)
      : [],
    unobservedDefinedTags: liveInventory.complete
      ? []
      : vocabulary.topics.filter((item) => !live.has(item.name)).map((item) => item.name),
    unknownLiveTags: [...live].filter((name) => !known.has(name)),
    retiredLiveTags: vocabulary.retired.filter((item) => live.has(item.name)),
  };
}
