// Experimental read-only collector. Observed public client contracts:
// https://app.readcube.com/chunk-2M5BD7G4.js (transport)
// https://app.readcube.com/chunk-J2MQ462C.js (recommendation from_date and query syntax)
// Chunk names change with each web app release. The client's recommendation requests are
// sync.readcube.com/collections/LIBRARY/lists/LIST/recommendations and, without a list, /items/recommendations;
// it has no tag or smart-list form, so a seed tag reaches this collector as a managed list (scripts/seed-lists.mjs).
// Credentials and cookies stay in memory; output is a narrow bibliographic projection.
import { spawnSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readOnePasswordCredential } from "./onepassword-reader.mjs";
import {
  readDiscoverySettings,
  assertDiscoveryWindow,
  validateDiscovery,
  recommendationRange,
} from "./discovery-window.mjs";
import { resolveWorkflowRequest, validateComposition } from "./workflow-request.mjs";
// Copied npm release; provenance and the one changed line are in vendor/source.json.
import { CookieJar } from "./vendor/tough-cookie/index.mjs";
const [item, vault, library, ...rest] = process.argv.slice(2);
const requestMode = rest[0] === "--request";
// Discovery mode: one TOPIC=LIST_ID or TOPIC=none argument per configured collector topic, then from, through, output.
// Request mode: --request REQUEST_JSON RUN_END OUTPUT_DIRECTORY, read below as from=RUN_END and through=OUTPUT_DIRECTORY.
const [topicListArgs, [from, through, output]] = requestMode
  ? [[], rest.slice(2)]
  : [rest.slice(0, -3), rest.slice(-3)];
const requestPath = requestMode ? rest[1] : undefined;
const topicListArg = /^(.+)=(none|[a-f0-9-]{36})$/;
const isCli = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (
  isCli &&
  (![item, vault].every((v) => typeof v === "string" && /^[a-z0-9]{26}$/.test(v)) ||
    !(typeof library === "string" && /^[a-f0-9-]{36}$/.test(library)) ||
    (!requestMode &&
      (topicListArgs.length === 0 ||
        !topicListArgs.every((v) => topicListArg.test(v)) ||
        ![from, through].every((v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ||
        !output)) ||
    (requestMode && (rest.length !== 4 || !requestPath || !from || !through || output !== undefined)))
) {
  throw new Error(
    "Explicit item vault library TOPIC=LIST_ID_or_none (one per configured collector topic) from through output arguments required",
  );
}
// Pairs each configured collector topic with its list argument. Every configured topic needs exactly one argument, and
// an argument naming a topic that is not configured is refused, so a misspelled or forgotten topic stops the run.
function topicsWithLists(configured: any[], args: string[]) {
  const lists = new Map<string, string | null>();
  for (const arg of args) {
    const [, topic, list] = arg.match(topicListArg) ?? [];
    if (topic === undefined) throw new Error("invalid_topic_list_argument");
    if (lists.has(topic)) throw new Error("duplicate_topic_list_argument");
    lists.set(topic, list === "none" ? null : list);
  }
  for (const topic of lists.keys())
    if (!configured.some((t) => t.topic === topic)) throw new Error("topic_list_argument_names_unconfigured_topic");
  return configured.map((t) => {
    if (!lists.has(t.topic)) throw new Error("topic_list_argument_missing_for_configured_topic");
    return { ...t, list: lists.get(t.topic) };
  });
}
let jar: any;
const login = "https://services.readcube.com/authentication/login";
async function request(url: string, options: RequestInit) {
  let response: Response;
  try {
    response = await fetch(url, { ...options, redirect: "manual" });
  } catch {
    throw new Error("network_error");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`http_${response.status}`);
  }
  for (const cookie of response.headers.getSetCookie()) await jar.setCookie(cookie, url);
  try {
    return await response.json();
  } catch {
    throw new Error("invalid_json");
  }
}
async function get(url: URL) {
  if (!["https://sync.readcube.com", "https://services.readcube.com"].includes(url.origin))
    throw new Error("origin_not_allowed");
  const cookie = await jar.getCookieString(url.href);
  if (!cookie) throw new Error("authentication_required");
  return request(url.href, { headers: { Cookie: cookie, Accept: "application/json" } });
}
function text(value: unknown) {
  return typeof value === "string" ? value : null;
}
export function repositoryEvidence(row: any) {
  const journal = text(row.journal),
    doi = text(row.doi)?.toLowerCase();
  const named = journal && /^(arxiv|biorxiv|chemrxiv)$/i.test(journal) ? journal : null;
  if (named) return { repository: named, repository_basis: "journal" };
  if (doi?.startsWith("10.26434/chemrxiv")) return { repository: "ChemRxiv", repository_basis: "doi" };
  if (text(row.arxiv) || doi?.startsWith("10.48550/arxiv."))
    return { repository: "arXiv", repository_basis: "identifier" };
  // bioRxiv DOI prefixes can be shared; do not guess a repository from those alone.
  return { repository: null, repository_basis: null };
}
export function project(row: any, source: string, topic: string, from: string, through: string) {
  const rawDate = text(row.publication_date);
  const date = rawDate && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(rawDate) ? rawDate.slice(0, 10) : null;
  const doi = text(row.doi),
    arxiv = text(row.arxiv);
  return {
    source,
    topic,
    title: text(row.title),
    abstract: text(row.abstract),
    doi,
    arxiv_id: arxiv,
    date,
    date_kind: date ? "published" : "unknown",
    raw_date: rawDate,
    year: row.year ?? null,
    month: row.month ?? null,
    journal: text(row.journal),
    ...repositoryEvidence(row),
    url: doi ? `https://doi.org/${doi}` : arxiv ? `https://arxiv.org/abs/${arxiv}` : null,
    provider_id: text(row.id),
    date_fields_present: Object.keys(row).filter((k) => /date|year|month/i.test(k)),
    window_status: date ? (date >= from && date <= through ? "within" : "outside") : "unknown",
  };
}
export function paginationDistinct(pages: string[][]) {
  return pages.length < 2 ? null : !pages[1].some((x) => pages[0].includes(x));
}
export function datedQuery(query: string, from: string, through: string) {
  return `${query} AND publication_date:[${from} TO ${through}]`;
}
export function validateRecommendationLists(rows: any, library: string, selected: string[]) {
  if (!Array.isArray(rows)) throw new Error("current_list_inventory_required");
  for (const id of selected) {
    if (id === "none") continue;
    const matching = rows.filter((r: any) => r.id === id && r.collection_id === library && r.deleted === false);
    if (matching.length !== 1) throw new Error("current_recommendation_list_required");
  }
}
export function recommendationParams(settings: unknown, library: string, list: string, end: string) {
  const range = recommendationRange(settings, end);
  // Public frontend: "Published anytime" clears from_date via {from_date:null};
  // Angular removes that query parameter, so the recommendation request omits it.
  return {
    collection_id: library,
    list_id: list,
    ...(range.from === null ? {} : { from_date: `${range.from}T00:00:00.000Z` }),
  };
}
export function collectorWorkflow(settings: unknown, request: unknown, end: string) {
  const workflow = resolveWorkflowRequest(settings, request, end);
  if (workflow.effective.kind !== "discovery") throw new Error("discovery_request_required");
  return workflow;
}
export function collectorRequestUrl(settings: unknown, workflow: any, library: string, topic: any, kind: string) {
  if (!["search", "recommended"].includes(kind)) throw new Error("unsupported_route");
  if (kind === "recommended" && topic.list === null) return null;
  const url = new URL(
    kind === "recommended"
      ? `https://sync.readcube.com/collections/${library}/lists/${topic.list}/recommendations`
      : "https://services.readcube.com/articles/search",
  );
  url.searchParams.set("size", String(workflow.effective.collector.page_size));
  url.searchParams.set("sort_by", "relevance");
  url.searchParams.set("order", "desc");
  if (kind === "recommended") {
    const params = Object.hasOwn(workflow.request, "window")
      ? { collection_id: library, list_id: topic.list }
      : recommendationParams(settings, library, topic.list, workflow.effective.window.end);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value as string);
  } else
    url.searchParams.set(
      "query",
      datedQuery(topic.query, workflow.effective.window.start, workflow.effective.window.end),
    );
  return url;
}
export async function collectPages(
  url: URL,
  maxPages: number,
  projectRow: (row: any) => any,
  getPage: (url: URL) => Promise<any>,
  candidates: any[],
  progress: any,
) {
  for (let page = 0; page < maxPages; page++) {
    const data = await getPage(url);
    if (!Array.isArray(data.results) || typeof data.total !== "number") throw new Error("unexpected_result_schema");
    progress.providerTotal = data.total;
    const projected = data.results.map(projectRow);
    candidates.push(...projected);
    progress.count += projected.length;
    progress.pages++;
    progress.pageIdentities.push(projected.map((r: any) => r.doi || r.arxiv_id || r.title));
    if (!data.scroll_id || data.results.length === 0 || progress.count >= data.total) break;
    if (typeof data.scroll_id !== "string") throw new Error("unexpected_cursor_schema");
    url.searchParams.set("scroll_id", data.scroll_id);
  }
}
async function main() {
  const settings = readDiscoverySettings(),
    composition = validateComposition(settings);
  const workflow = collectorWorkflow(
    settings,
    requestMode
      ? JSON.parse(await readFile(resolve(requestPath!), "utf8"))
      : { kind: "discovery", topics: topicsWithLists(composition.collector.topics, topicListArgs) },
    requestMode ? from : through,
  );
  if (!requestMode) assertDiscoveryWindow(settings, from, through);
  const window = workflow.effective.window,
    discovery_policy = validateDiscovery(settings),
    range = recommendationRange(settings, window.end);
  const topics = workflow.effective.topics,
    outputDirectory = requestMode ? through : output;
  // The discovery skill's reader: Keychain service token, then `op read` of the login item's username and password fields.
  const field = (name: string) =>
    readOnePasswordCredential(`op://${vault}/${item}/${name}`, spawnSync, process.env, settings.credential_reader);
  const credentials = { email: field("username"), password: field("password") };
  jar = new CookieJar();
  const auth = await request(login, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client: "webapp", api: "", client_version: "", ...credentials }),
  });
  if (!auth.user?.id) throw new Error("authentication_failed");
  const scope = await get(new URL("https://services.readcube.com/collections"));
  if (!Array.isArray(scope.collections) || !scope.collections.some((c: any) => c.id === library))
    throw new Error("library_scope_unavailable");
  if (topics.some((t: any) => t.list !== null)) {
    const lists = await get(new URL(`https://sync.readcube.com/collections/${library}/lists`));
    validateRecommendationLists(
      lists.lists,
      library,
      topics.filter((t: any) => t.list !== null).map((t: any) => t.list),
    );
  }
  const candidates: any[] = [],
    source_runs: any[] = [];
  for (const t of topics)
    for (const kind of ["recommended", "search"]) {
      const source = `readcube_dimensions_${kind}`;
      if (kind === "recommended" && t.list === null) {
        source_runs.push({
          source,
          topic: t.topic,
          status: "not_requested",
          seed_tag: t.seed_tag,
          coverage_complete: false,
          detail:
            t.seed_tag === null
              ? "Explicit none seed-list argument and no seed tag; no recommendation call made. Topic search remains separately requested."
              : "Seed tag configured but its managed seed list was not supplied; no recommendation call made. Topic search remains separately requested.",
        });
        continue;
      }
      const url = collectorRequestUrl(settings, workflow, library, t, kind)!;
      const progress = { count: 0, pages: 0, providerTotal: null, pageIdentities: [] };
      try {
        await collectPages(
          url,
          workflow.effective.collector.max_pages,
          (r: any) => project(r, source, t.topic, window.start, window.end),
          get,
          candidates,
          progress,
        );
        const { count, pages, providerTotal, pageIdentities } = progress;
        source_runs.push({
          source,
          topic: t.topic,
          status: "ok",
          count,
          pages,
          provider_total: providerTotal,
          coverage_complete: false,
          pagination_distinct: paginationDistinct(pageIdentities),
          requested_from:
            kind === "recommended" ? (Object.hasOwn(workflow.request, "window") ? null : range.from) : window.start,
          requested_through: kind === "search" ? window.end : null,
          recommendation_time_range:
            kind === "recommended" ? (Object.hasOwn(workflow.request, "window") ? "all_years" : range.option) : null,
          screening_window: window,
          scope: kind === "recommended" ? { library, list: t.list, seed_tag: t.seed_tag } : null,
          query: kind === "search" ? url.searchParams.get("query") : null,
          detail:
            "Bounded configured sample, not exhaustive; missing exact dates remain unknown. No saved searches or library mutations.",
        });
      } catch (error) {
        source_runs.push({
          source,
          topic: t.topic,
          status: "error",
          count: progress.count,
          pages: progress.pages,
          provider_total: progress.providerTotal,
          coverage_complete: false,
          detail: error instanceof Error ? error.message : "unknown_error",
        });
      }
    }
  // Topics whose recommendation source made no call, named in the summary so a skipped core source is not mistaken for
  // a source that returned nothing.
  const recommendations_not_requested = source_runs
    .filter((r) => r.source === "readcube_dimensions_recommended" && r.status === "not_requested")
    .map((r) => ({ topic: r.topic, seed_tag: r.seed_tag }));
  await mkdir(resolve(outputDirectory), { recursive: true, mode: 0o700 });
  await writeFile(
    resolve(outputDirectory, "candidates.json"),
    JSON.stringify(
      {
        observed_at: new Date().toISOString(),
        window,
        discovery_policy,
        workflow,
        source_runs,
        recommendations_not_requested,
        candidates,
      },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      source_runs,
      recommendations_not_requested,
      candidate_count: candidates.length,
      output: resolve(outputDirectory, "candidates.json"),
    }),
  );
}
// Error codes name a setting or a step, never a value; anything else is replaced by the generic message.
if (isCli)
  main().catch((error) => {
    console.error(
      error instanceof Error && /^[a-z_0-9]+(?:: [a-z0-9_., ]+)?$/.test(error.message)
        ? error.message
        : "dimensions_pilot_failed; no secret diagnostics emitted",
    );
    process.exitCode = 1;
  });
