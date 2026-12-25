// Canonical explicit workflow policy contract. Pure validation; no settings IO.
import path from "node:path";
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const positive = (x) => Number.isSafeInteger(x) && x > 0;
const text = (x) => typeof x === "string" && x.trim().length > 0;
const exact = (x, keys) => check(object(x) && Object.keys(x).every((k) => keys.includes(k)), "unknown_request_field");

// Each topic names its recommendation seed explicitly: `list` is an ordinary list the user keeps, `seed_tag` a tag whose
// papers the skill copies into a tool-managed list before collection (scripts/seed-lists.mjs). Both keys are required;
// null means no seed of that kind. In a request (and in the collector's resolved run topics) `list` is the list used for
// this run, which for a seed-tag topic is the synced managed list, so both may be set there.
export function validateWorkflowTopics(x) {
  check(
    Array.isArray(x) && x.length > 0 && x.every((t) => object(t) && Object.hasOwn(t, "seed_tag")),
    Array.isArray(x) && x.length > 0 && x.every(object) ? "topic_seed_tag_missing" : "explicit_topics_required",
  );
  check(
    x.every(
      (t) =>
        text(t.topic) &&
        text(t.query) &&
        (t.list === null || text(t.list)) &&
        (t.seed_tag === null || text(t.seed_tag)),
    ),
    "explicit_topics_required",
  );
  for (const t of x) exact(t, ["topic", "query", "list", "seed_tag"]);
  check(new Set(x.map((t) => t.topic)).size === x.length, "duplicate_topic");
  return x;
}
// Settings paths of configured topics that lack the seed_tag key (a file written for 0.1.1), and of topics that set
// both list and seed_tag.
export function topicSeedProblems(composition) {
  const topics = object(composition) && object(composition.collector) ? composition.collector.topics : null;
  const at = (i) => `composition.collector.topics.${i}.seed_tag`;
  if (!Array.isArray(topics)) return { missing: [], both: [] };
  return {
    missing: topics.flatMap((t, i) => (object(t) && !Object.hasOwn(t, "seed_tag") ? [at(i)] : [])),
    both: topics.flatMap((t, i) => (object(t) && text(t.list) && text(t.seed_tag) ? [at(i)] : [])),
  };
}
export function validateWorkflowProcessing(x) {
  exact(x, ["metadata", "main_pdf", "ocr", "topic_tags", "supplements"]);
  check(
    ["metadata", "main_pdf", "topic_tags", "supplements"].every((k) => typeof x[k] === "boolean") &&
      ["if_needed", "skip"].includes(x.ocr),
    "explicit_processing_required",
  );
  return x;
}
export function validateWorkflowDestination(x) {
  exact(x, ["intake_tag", "list_id"]);
  check(
    (x.intake_tag === null || text(x.intake_tag)) && (x.list_id === null || text(x.list_id)),
    "explicit_destination_required",
  );
  return x;
}
export function validateMetadataPolicy(x) {
  exact(x, ["fields", "source_order"]);
  const fields = ["authors", "title", "journal", "year", "abstract", "doi", "url"];
  check(
    Array.isArray(x.fields) &&
      x.fields.length > 0 &&
      x.fields.every((f) => fields.includes(f)) &&
      new Set(x.fields).size === x.fields.length,
    "explicit_supported_metadata_fields_required",
  );
  check(
    Array.isArray(x.source_order) &&
      x.source_order.length > 0 &&
      x.source_order.every((s) => ["openalex", "scite", "main_pdf"].includes(s)) &&
      new Set(x.source_order).size === x.source_order.length,
    "explicit_supported_metadata_sources_required",
  );
  return structuredClone(x);
}
export function validateComposition(settings) {
  const c = settings?.composition;
  check(
    object(c) &&
      object(c.collector) &&
      positive(c.collector.page_size) &&
      c.collector.page_size <= 100 &&
      positive(c.collector.max_pages) &&
      object(c.maintenance) &&
      positive(c.maintenance.batch_size) &&
      positive(c.maintenance.snapshot_max_age_ms) &&
      typeof c.reuse_preferences === "boolean" &&
      (c.desired_count === null || positive(c.desired_count)),
    "explicit_composition_policy_required",
  );
  exact(c, ["collector", "processing", "metadata", "maintenance", "destination", "reuse_preferences", "desired_count"]);
  exact(c.collector, ["topics", "page_size", "max_pages"]);
  exact(c.maintenance, ["batch_size", "snapshot_max_age_ms"]);
  validateWorkflowTopics(c.collector.topics);
  // In settings a topic has one seed source: the user's list or a seed tag, never both.
  check(
    c.collector.topics.every((t) => t.list === null || t.seed_tag === null),
    "topic_list_and_seed_tag_both_set",
  );
  validateWorkflowProcessing(c.processing);
  validateWorkflowDestination(c.destination);
  validateMetadataPolicy(c.metadata);
  return structuredClone(c);
}

const literal = (value) => (input) => input === value;
const oneOf = (values) => (input) => values.includes(input);
const reference = (input) => typeof input === "string" && /^[a-z0-9]{26}$/.test(input);
const absolute = (input) => typeof input === "string" && path.isAbsolute(input) && path.normalize(input) === input;
const origin = (input) => {
  try {
    const u = new URL(input);
    return (
      !u.username &&
      !u.password &&
      u.origin === input &&
      (u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))
    );
  } catch {
    return false;
  }
};
const join = (at, key) => (at ? `${at}.${key}` : key);
// A predicate returns a boolean; fields() returns the paths of the settings that fail, so a check can name each one.
const problems = (valid, input, at) => {
  const result = valid(input, at);
  return Array.isArray(result) ? result : result ? [] : [at];
};
const fields =
  (validators, optional = []) =>
  (input, at = "") =>
    !object(input)
      ? [at]
      : [
          ...Object.keys(input)
            .filter((key) => !Object.hasOwn(validators, key))
            .map((key) => join(at, key)),
          ...Object.entries(validators).flatMap(([key, valid]) =>
            Object.hasOwn(input, key)
              ? problems(valid, input[key], join(at, key))
              : optional.includes(key)
                ? []
                : [join(at, key)],
          ),
        ];
const array = (valid) => (input) => Array.isArray(input) && input.length > 0 && input.every(valid);
const bool = (input) => typeof input === "boolean";
// The seed_tag problems are reported under their own codes by settingsProblems; the rest of the composition is still
// checked, with those topics' seed_tag read as null.
const composition = (input) => {
  const seeds = topicSeedProblems(input),
    flagged = new Set([...seeds.missing, ...seeds.both]);
  const copy = structuredClone(input);
  if (flagged.size)
    copy.collector.topics.forEach((t, i) => {
      if (flagged.has(`composition.collector.topics.${i}.seed_tag`)) t.seed_tag = null;
    });
  try {
    validateComposition({ composition: copy });
    return true;
  } catch {
    return false;
  }
};
// files keeps history in local JSON and has no service fields; pocketbase names the service and its account.
const filesStorage = fields({ backend: literal("files") });
const connection = {
  backend: literal("pocketbase"),
  base_url: origin,
  auth_collection: literal("discovery_workflows"),
};
const environmentStorage = fields({ ...connection, credentials: literal("environment") });
const pocketbaseStorage = fields({
  ...connection,
  onepassword_vault_id: reference,
  onepassword_item_id: reference,
  identity_field: literal("username"),
  password_field: literal("password"),
});
const workflowSchema = fields(
  {
    after_screening: oneOf(["screen", "zotero", "readcube"]),
    schema_version: literal(1),
    topic_vocabulary_path: text,
    composition,
    discovery: fields({ lookback_months: positive }),
    downloads: fields({
      history: absolute,
      allowed_methods: array(oneOf(["direct", "playwright-headless", "playwright-visible", "desktop"])),
      desktop_requires_explicit_request: bool,
      desktop_policy: literal("last_resort_for_authorized_paper_downloads"),
    }),
    workflow_state: fields({
      storage: (input, at) =>
        object(input) && input.backend === "files"
          ? filesStorage(input, at)
          : input?.credentials === "environment"
            ? environmentStorage(input, at)
            : pocketbaseStorage(input, at),
      profile: absolute,
      history: absolute,
      runs: absolute,
      accepted_baseline: absolute,
    }),
    intake: fields({
      import_relevant_open_access_on_requested_run: bool,
      attach_available_open_access_documents: bool,
      non_open_access_mode: literal("bibliographic_only_no_purchase"),
    }),
    scite_recommendations: fields({
      onepassword_vault_id: reference,
      onepassword_item_id: reference,
      credential_field: literal("credential"),
      required_title_capability: literal("Recommend"),
    }),
    acquisition: fields({
      provider: literal("article-galaxy"),
      allow_paid_acquisition: bool,
      require_purchase_confirmation: bool,
    }),
    credential_reader: fields({ op_binary: absolute, security_binary: absolute, keychain_service: text }),
  },
  ["scite_recommendations", "credential_reader"],
);
// Template values from workflow-settings.example.json that a user must replace. Report every one by setting path.
const placeholder = /REPLACE_WITH|ABSOLUTE_PRIVATE_STATE/;
export function unreplacedPlaceholders(value, prefix = "") {
  if (typeof value === "string") return placeholder.test(value) ? [prefix] : [];
  if (value !== null && typeof value === "object")
    return Object.entries(value).flatMap(([key, child]) =>
      unreplacedPlaceholders(child, prefix ? `${prefix}.${key}` : key),
    );
  return [];
}
// Every problem found, as [code, setting paths] pairs; a setting still holding a placeholder is reported only as that.
export function settingsProblems(settings) {
  if (!object(settings)) return [["settings_object_required", []]];
  const left = unreplacedPlaceholders(settings),
    invalid = workflowSchema({ after_screening: "screen", ...settings }).filter((setting) => !left.includes(setting)),
    seeds = topicSeedProblems(settings.composition);
  const storage = settings.workflow_state?.storage;
  if (
    !Object.hasOwn(settings, "credential_reader") &&
    (settings.scite_recommendations || (storage?.backend === "pocketbase" && storage.credentials !== "environment"))
  )
    invalid.push("credential_reader");
  return [
    ["placeholder_not_replaced", left],
    ["topic_seed_tag_missing", seeds.missing],
    ["topic_list_and_seed_tag_both_set", seeds.both],
    ["invalid_setting", invalid],
  ].filter(([, names]) => names.length > 0);
}
export const describeProblems = (list) =>
  list.map(([code, names]) => (names.length ? `${code}: ${names.join(", ")}` : code)).join("; ");
export function validateWorkflowSettings(settings) {
  const list = settingsProblems(settings);
  check(list.length === 0, describeProblems(list));
  return settings;
}
