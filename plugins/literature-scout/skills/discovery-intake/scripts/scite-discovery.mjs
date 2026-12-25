#!/usr/bin/env node
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readOnePasswordCredential } from "./onepassword-reader.mjs";
import { discoveryWindow, validateDiscovery, readDiscoverySettings } from "./discovery-window.mjs";

export function normalizeDoi(value) {
  return typeof value === "string"
    ? value
        .trim()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
        .toLowerCase()
    : null;
}
export function projectPaper(row, seed, source, relationship) {
  const doi = normalizeDoi(row.doi);
  if (!doi || doi === normalizeDoi(seed.doi)) return null;
  return {
    doi,
    title: typeof row.title === "string" ? row.title : null,
    abstract: typeof row.abstract === "string" ? row.abstract : null,
    year: row.year ?? null,
    date: null,
    date_kind: "unknown",
    raw_date: row.date ?? null,
    journal: typeof row.journal === "string" ? row.journal : null,
    is_oa: typeof row.isOa === "boolean" ? row.isOa : null,
    oa_status: row.oaStatus ?? null,
    source,
    topic: seed.topic,
    trigger_doi: seed.doi,
    trigger_title: seed.title,
    relationship,
    url: `https://doi.org/${doi}`,
  };
}
export function parseMcp(body) {
  let envelope;
  try {
    envelope = JSON.parse(body);
  } catch {
    const lines = body
      .split("\n")
      .filter((x) => x.startsWith("data:"))
      .map((x) => x.slice(5).trim());
    envelope = lines.map((x) => JSON.parse(x)).find((x) => x.result || x.error);
  }
  if (!envelope || envelope.error || envelope.result?.isError) {
    const detail = JSON.stringify(envelope?.error ?? envelope?.result ?? null);
    if (/\b429\b|rate[ _-]?limit|too many requests|quota exceeded/i.test(detail)) throw new Error("http_429");
    if (/\b403\b|forbidden|access denied|permission denied/i.test(detail)) throw new Error("http_403");
    if (
      /\b401\b|unauthori[sz]ed|unauthenticated|authentication|invalid[ _-]?(token|api[ _-]?key)|expired token|token (?:has |is )?expired|invalid_token|invalid token/i.test(
        detail,
      )
    )
      throw new Error("http_401");
    throw new Error("mcp_error");
  }
  const result = envelope.result;
  if (result.structuredContent) return result.structuredContent;
  const blocks = result.content.filter((x) => x.type === "text");
  if (blocks.length !== 1) throw new Error("unexpected_mcp_content");
  return JSON.parse(blocks[0].text);
}
export function collectionPlan(mode, apiFallbackReason) {
  if (mode === "mcp-only" && apiFallbackReason === undefined)
    return [{ source: "scite_incoming_citations", transport: "mcp" }];
  if (mode === "api-recommendations" && typeof apiFallbackReason === "string" && apiFallbackReason.trim())
    return [{ source: "scite_recommendations", transport: "api", api_fallback_reason: apiFallbackReason.trim() }];
  throw new Error("explicit_collection_mode_and_api_reason_required");
}
async function main() {
  const [seedFile, output, edgeBudgetText, runEnd, mode, apiFallbackReason, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("unexpected_arguments");
  const plan = collectionPlan(mode, apiFallbackReason);
  const edgeBudget = Number(edgeBudgetText);
  if (!seedFile || !output || !Number.isInteger(edgeBudget) || edgeBudget < 1 || edgeBudget > 2000)
    throw new Error("explicit_arguments_required");
  if (fs.existsSync(output)) throw new Error("output_exists");
  const seeds = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  if (!Array.isArray(seeds) || seeds.length === 0 || seeds.some((s) => !s.doi || !s.title || !s.topic))
    throw new Error("invalid_seeds");
  const settings = readDiscoverySettings();
  const window = discoveryWindow(settings, runEnd),
    discovery_policy = validateDiscovery(settings);
  const refs = settings.scite_recommendations;
  if (
    !refs ||
    !["onepassword_vault_id", "onepassword_item_id"].every((k) => /^[a-z0-9]{26}$/.test(refs[k])) ||
    refs.credential_field !== "credential"
  )
    throw new Error("invalid_credential_reference");
  const key = readOnePasswordCredential(
    `op://${refs.onepassword_vault_id}/${refs.onepassword_item_id}/${refs.credential_field}`,
    spawnSync,
    process.env,
    settings.credential_reader,
  );
  const candidates = [],
    source_runs = [];
  async function request(url, options) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        redirect: "manual",
        headers: { ...options.headers, Authorization: `Bearer ${key}` },
      });
    } catch {
      throw new Error("network_error");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`http_${response.status}`);
    }
    return response.text();
  }
  for (const seed of seeds) {
    for (const route of plan) {
      const { source } = route;
      try {
        let rows, coverage;
        if (source === "scite_recommendations") {
          rows = JSON.parse(
            await request(`https://api.scite.ai/api_partner/recommend-papers/${encodeURIComponent(seed.doi)}`, {
              headers: { Accept: "application/json" },
            }),
          );
          if (!Array.isArray(rows)) throw new Error("unexpected_recommendation_schema");
          coverage = { coverage_complete: false, detail: "Provider-ranked recommendation sample, not exhaustive." };
        } else {
          const graph = parseMcp(
            await request("https://api.scite.ai/mcp", {
              method: "POST",
              headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                  name: "citation_graph",
                  arguments: {
                    seeds: [seed.doi],
                    direction: "in",
                    depth: 1,
                    max_edges: edgeBudget,
                    include_intent: false,
                    include_snippets: false,
                  },
                },
              }),
            }),
          );
          if (!Array.isArray(graph.edges) || !graph.papers) throw new Error("unexpected_graph_schema");
          const expanded = new Set(graph.seeds.map(normalizeDoi));
          rows = [...new Set(graph.edges.map((e) => e.s))]
            .filter((d) => !expanded.has(normalizeDoi(d)))
            .map((doi) => ({ doi, ...graph.papers[doi] }));
          coverage = {
            coverage_complete: false,
            truncated: graph.truncated ?? null,
            seed_coverage: graph.seed_coverage ?? null,
            low_coverage_seeds: graph.low_coverage_seeds ?? null,
            expanded_seeds: graph.seeds,
            detail: "Only DOI-resolved citations; thin coverage does not establish absence.",
          };
        }
        const projected = rows
          .map((r) =>
            projectPaper(r, seed, source, source === "scite_recommendations" ? "recommended_from_seed" : "cites_seed"),
          )
          .filter(Boolean);
        candidates.push(...projected);
        source_runs.push({
          ...route,
          seed_doi: seed.doi,
          status: "ok",
          provider_count: rows.length,
          count: projected.length,
          screening_window: window,
          ...coverage,
        });
      } catch (error) {
        const reason = /^(http_\d+|network_error|mcp_error|unexpected_[a-z_]+)$/.test(error.message)
          ? error.message
          : "invalid_response";
        source_runs.push({ ...route, seed_doi: seed.doi, status: "error", coverage_complete: false, reason });
        if (["http_401", "http_403", "http_429"].includes(reason)) {
          fs.writeFileSync(
            output,
            JSON.stringify(
              {
                observed_at: new Date().toISOString(),
                window,
                discovery_policy,
                source_runs,
                candidates,
                stopped: true,
              },
              null,
              2,
            ),
            { flag: "wx", mode: 0o600 },
          );
          throw new Error("access_or_rate_limit_stop");
        }
      }
    }
  }
  fs.writeFileSync(
    output,
    JSON.stringify(
      { observed_at: new Date().toISOString(), window, discovery_policy, source_runs, candidates, stopped: false },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
  console.log(JSON.stringify({ source_runs, candidate_count: candidates.length }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(() => {
    console.error("scite_collection_stopped; inspect private receipt if present; no secret diagnostics emitted");
    process.exitCode = 1;
  });
