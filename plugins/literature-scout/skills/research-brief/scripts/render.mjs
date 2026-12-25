import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile, unlink, rmdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { canonicalJson } from "./contract.mjs";
import { validateEvidence, briefStatus, OPERATIONS } from "./evidence.mjs";

const css = readFileSync(new URL("../assets/brief.css", import.meta.url), "utf8");
const printScript = "document.getElementById('print-brief').addEventListener('click',()=>window.print());";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const escape = (value) =>
  String(value).replace(
    /[&<>"']/gu,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character],
  );
const known = (value) => (value === null ? "Not recorded" : value);
const label = (value) => value.replaceAll("-", " ");
const operationLabels = {
  import: "Import",
  pdfAttachment: "PDF attachment",
  tags: "Tags",
  destinationList: "Destination list",
  readingList: "Reading list",
  purchase: "Purchase",
};
const paperAnchor = (paper) => `paper-${paper.id}`;
// Length prefixes avoid collisions when IDs contain hyphens.
const observationAnchor = (paper, observation) => `obs-${paper.id.length}-${paper.id}-${observation.id}`;
const locationAnchor = (paper, location) => `loc-${paper.id.length}-${paper.id}-${location.id}`;
const paragraph = (heading, content) => `<p><strong>${heading}.</strong> ${escape(content)}</p>`;
const list = (items) => `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
const link = (url, title) =>
  url === null ? escape(title) : `<a href="${escape(url)}" rel="noreferrer">${escape(title)}</a>`;

function citationsHtml(citations, papers) {
  return citations
    .flatMap((citation) => {
      const paper = papers.find((item) => item.id === citation.paperId);
      const number = papers.indexOf(paper) + 1;
      return citation.observationIds.map(
        (ref) =>
          `<a href="#${observationAnchor(paper, { id: ref })}">${escape(paper.title)} [${number}, ${escape(ref)}]</a>`,
      );
    })
    .join(" · ");
}

function claimsHtml(title, claims, papers, prefix) {
  if (!claims.length) return "";
  return `<section><h2>${title}</h2><div class="themes">${claims.map((claim) => `<article id="${prefix}-${claim.id}"><p>${escape(claim.text)}</p><p class="source">${citationsHtml(claim.citations, papers)}</p>${paragraph("Boundary", claim.boundary)}</article>`).join("")}</div></section>`;
}

function paperHtml(paper, index) {
  const provenance = `Publication: ${known(paper.publicationDate)} · Status: ${known(paper.publicationStatus)} · Inspected version: ${known(paper.version)} · Version date: ${known(paper.versionDate)}`;
  const observations = paper.observations
    .map(
      (observation) =>
        `<li id="${observationAnchor(paper, observation)}"><p>${escape(observation.text)}</p><p class="source">Evidence: ${observation.locationIds
          .map((ref) => {
            const location = paper.locations.find((item) => item.id === ref);
            return `<a href="#${locationAnchor(paper, location)}">${escape(location.label)}</a>`;
          })
          .join(" · ")}</p></li>`,
    )
    .join("");
  const locations = paper.locations
    .map(
      (location) =>
        `<li id="${locationAnchor(paper, location)}">${link(location.url, location.label)}${location.physicalPage === null ? "" : ` · physical page ${location.physicalPage}`}</li>`,
    )
    .join("");
  const outcomes = OPERATIONS.map((operation) => {
    const outcome = paper.outcomes[operation];
    const verification =
      outcome.verification === null
        ? ""
        : `; supplied verification: ${outcome.verification.method}, ${outcome.verification.checkedAt}`;
    const cost = outcome.cost === null ? "" : `; recorded cost: ${outcome.cost.amount} ${outcome.cost.currency}`;
    return `<li><strong>${operationLabels[operation]}:</strong> ${escape(label(outcome.status))}${outcome.detail === null ? "" : ` — ${escape(outcome.detail)}`}${escape(verification + cost)}</li>`;
  }).join("");
  return `<article class="paper" id="${paperAnchor(paper)}"><a class="top" href="#top">Back to top</a><h3>${index + 1}. ${escape(paper.title)}</h3><p class="meta">${link(paper.sourceUrl, "Primary source")} · ${link(paper.pdfUrl, paper.pdfUrl === null ? "PDF link not recorded" : "PDF")} · <a href="#ref-${paper.id}">Reference [${index + 1}]</a><br>${escape(provenance)}</p><p class="source">${escape(label(paper.sourceCoverage.level))} <span class="pill">${escape(label(paper.libraryStatus))}</span></p>${paragraph("Source coverage", paper.sourceCoverage.detail)}<p class="meta">Inspected: ${escape(known(paper.sourceCoverage.inspectedAt))} · Source fingerprint: ${escape(paper.sourceCoverage.sourceFingerprint === null ? "Not recorded" : paper.sourceCoverage.sourceFingerprint.kind + " supplied in JSON")}</p><h4>Observations</h4>${observations ? `<ol>${observations}</ol>` : "<p>No research observations are supported by the available source.</p>"}${paper.interpretation === null ? "" : paragraph("Interpretation", paper.interpretation)}<h4>Limitations</h4>${paper.limitations.length ? list(paper.limitations) : "<p>No additional limitations recorded; this does not establish absence of limitations.</p>"}<h4>Evidence locations</h4>${locations ? `<ul class="source">${locations}</ul>` : "<p>No inspected evidence location recorded.</p>"}<h4>Library and acquisition outcomes</h4><ul class="source">${outcomes}</ul></article>`;
}

function pageCoverage(manifest) {
  return manifest.entries.map((row) =>
    row.status === "unavailable"
      ? row.id + " — " + row.rights
      : row.id +
        " — inspected " +
        row.inspectedPages.length +
        " of " +
        row.pageCount +
        " physical pages" +
        (manifest.provider === "readcube" ? " (historical export, capture time unknown)" : "") +
        (row.packetStatus === "partial" ? " (partial packet)" : ""),
  );
}

function coverageHtml(coverage, manifest) {
  return `<section class="coverage"><h2>Source coverage and verification</h2>${["library", "discovery"]
    .map((kind) => {
      const source = coverage[kind];
      return paragraph(
        kind === "library" ? "Selected library sources" : "Discovery sources",
        `${label(source.status)}; matched: ${known(source.matchedCount)}; screened: ${source.screenedCount}.${source.detail === null ? "" : ` ${source.detail}`}`,
      );
    })
    .join(
      "",
    )}${manifest ? list(pageCoverage(manifest)) : ""}${coverage.discovery.queries.length ? `<h3>Discovery queries</h3>${list(coverage.discovery.queries)}` : ""}${coverage.limitations.length ? `<h3>Coverage limitations</h3>${list(coverage.limitations)}` : ""}<p class="source">Status reflects supplied evidence and verification records for this bounded request. The renderer does not run searches, inspect source documents, verify live services, or execute library writes or purchases. Unknown provenance remains unknown.</p></section>`;
}

function renderHtml(request, evidence, status) {
  const policy = `default-src 'none'; style-src 'sha256-${createHash("sha256").update(css).digest("base64")}'; script-src 'sha256-${createHash("sha256").update(printScript).digest("base64")}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${escape(policy)}"><title>${escape(evidence.title)}</title><style>${css}</style></head><body><main id="top"><button id="print-brief" type="button">Print / Save PDF</button><h1>${escape(evidence.title)}</h1><p class="meta">Prepared: ${escape(known(evidence.preparedAt))} · Source mode: ${escape(request.sourceMode)}</p><div class="status"><strong>Brief status: ${status}.</strong> ${evidence.papers.length} included papers. ${status === "complete" ? "Complete within the recorded request and supplied evidence." : status === "empty" ? "No included evidence; no research conclusions are established." : "Coverage, source access or requested operations remain incomplete; see limitations and outcomes."}</div><p class="intro">${escape(request.question)}</p>${evidence.summary === null ? "" : `<p>${escape(evidence.summary)}</p>`}<section><h2>Scope</h2>${paragraph("Included", request.scope.include.length ? request.scope.include.join("; ") : "No additional inclusion constraints recorded")}${paragraph("Excluded", request.scope.exclude.length ? request.scope.exclude.join("; ") : "No exclusions recorded")}${paragraph("Date range", `${known(request.scope.dateFrom)} to ${known(request.scope.dateTo)}`)}</section>${claimsHtml("Broader claims and boundaries", evidence.claims, evidence.papers, "claim")}${claimsHtml("Concrete examples", evidence.examples, evidence.papers, "example")}<section><h2>Evidence by paper</h2><nav aria-label="Paper index"><ol>${evidence.papers.map((paper) => `<li><a href="#${paperAnchor(paper)}">${escape(paper.title)}</a></li>`).join("")}</ol></nav>${evidence.papers.map(paperHtml).join("")}</section>${claimsHtml("Synthesis", evidence.synthesis, evidence.papers, "synthesis")}<section><h2>References</h2><ol class="refs">${evidence.papers.map((paper) => `<li id="ref-${paper.id}">${escape(paper.authors.length ? paper.authors.join("; ") : "Authors not recorded")}. ${link(paper.sourceUrl, paper.title)}. Publication: ${escape(known(paper.publicationDate))}. ${escape(known(paper.publicationStatus))}. Inspected version: ${escape(known(paper.version))}; version date: ${escape(known(paper.versionDate))}.</li>`).join("")}</ol></section>${coverageHtml(evidence.coverage, evidence.pdfManifest)}</main><script>${printScript}</script></body></html>\n`;
}

function renderText(request, evidence, status) {
  const lines = [
    evidence.title,
    `Brief status: ${status}`,
    `Prepared: ${known(evidence.preparedAt)}`,
    `Source mode: ${request.sourceMode}`,
    "",
    request.question,
    "",
    "Scope",
    `Included: ${request.scope.include.join("; ") || "No additional constraints recorded"}`,
    `Excluded: ${request.scope.exclude.join("; ") || "No exclusions recorded"}`,
    `Date range: ${known(request.scope.dateFrom)} to ${known(request.scope.dateTo)}`,
  ];
  if (evidence.summary !== null) lines.push("", evidence.summary);
  function claims(title, values) {
    if (!values.length) return;
    lines.push("", title);
    for (const claim of values)
      lines.push(
        claim.text,
        `Support: ${claim.citations.map((c) => `${c.paperId} (${c.observationIds.join(", ")})`).join("; ")}`,
        `Boundary: ${claim.boundary}`,
        "",
      );
  }
  claims("Broader claims and boundaries", evidence.claims);
  claims("Concrete examples", evidence.examples);
  lines.push("", "Evidence by paper");
  evidence.papers.forEach((paper, index) => {
    lines.push(
      "",
      `[${index + 1}] ${paper.title} (${paper.id})`,
      `Authors: ${paper.authors.join("; ") || "Not recorded"}`,
      `Publication: ${known(paper.publicationDate)}; status: ${known(paper.publicationStatus)}`,
      `Version: ${known(paper.version)}; version date: ${known(paper.versionDate)}`,
      `Primary source: ${known(paper.sourceUrl)}`,
      `PDF: ${known(paper.pdfUrl)}`,
      `Coverage: ${paper.sourceCoverage.level} — ${paper.sourceCoverage.detail}`,
      `Inspected: ${known(paper.sourceCoverage.inspectedAt)}; source fingerprint: ${paper.sourceCoverage.sourceFingerprint === null ? "Not recorded" : paper.sourceCoverage.sourceFingerprint.kind + " supplied in JSON"}`,
      `Library status: ${paper.libraryStatus}`,
      "Observations:",
    );
    paper.observations.forEach((o) => lines.push(`- ${o.id}: ${o.text}`, `  Locations: ${o.locationIds.join(", ")}`));
    if (!paper.observations.length) lines.push("No supported research observations.");
    if (paper.interpretation !== null) lines.push(`Interpretation: ${paper.interpretation}`);
    lines.push("Limitations:", ...paper.limitations.map((value) => `- ${value}`), "Evidence locations:");
    paper.locations.forEach((location) =>
      lines.push(
        `- ${location.id}: ${location.label}; physical page: ${known(location.physicalPage)}; URL: ${known(location.url)}`,
      ),
    );
    lines.push("Library and acquisition outcomes:");
    OPERATIONS.forEach((operation) => {
      const outcome = paper.outcomes[operation];
      lines.push(
        `- ${operationLabels[operation]}: ${outcome.status}${outcome.detail === null ? "" : ` — ${outcome.detail}`}${outcome.verification === null ? "" : `; supplied verification: ${outcome.verification.method}, ${outcome.verification.checkedAt}`}${outcome.cost === null ? "" : `; recorded cost: ${outcome.cost.amount} ${outcome.cost.currency}`}`,
      );
    });
  });
  claims("Synthesis", evidence.synthesis);
  lines.push("", "References");
  evidence.papers.forEach((paper, index) =>
    lines.push(
      `[${index + 1}] ${paper.authors.join("; ") || "Authors not recorded"}. ${paper.title}. ${known(paper.publicationDate)}. ${known(paper.sourceUrl)}`,
    ),
  );
  lines.push("", "Source coverage and verification");
  if (evidence.pdfManifest) lines.push(...pageCoverage(evidence.pdfManifest));
  for (const kind of ["library", "discovery"]) {
    const source = evidence.coverage[kind];
    lines.push(
      `${kind}: ${source.status}; matched: ${known(source.matchedCount)}; screened: ${source.screenedCount}; ${known(source.detail)}`,
    );
  }
  lines.push(
    ...evidence.coverage.discovery.queries.map((value) => `Query: ${value}`),
    ...evidence.coverage.limitations.map((value) => `Limitation: ${value}`),
    "Status reflects supplied evidence for the bounded request. The renderer does not verify live services or execute searches, library writes or purchases.",
  );
  return `${lines.join("\n")}\n`;
}

export function buildBrief(request, evidence, handoff, pdfHandoff) {
  validateEvidence(request, evidence, handoff, pdfHandoff);
  const status = briefStatus(evidence);
  const files = {
    "brief.html": renderHtml(request, evidence, status),
    "brief.txt": renderText(request, evidence, status),
    "brief.json": canonicalJson({ schemaVersion: 1, status, request, evidence }),
  };
  files["manifest.json"] = canonicalJson({
    schemaVersion: 1,
    rendererVersion: "1",
    status,
    inputSha256: { request: hash(canonicalJson(request)), evidence: hash(canonicalJson(evidence)) },
    files: Object.fromEntries(
      Object.entries(files).map(([name, content]) => [
        name,
        { sha256: hash(content), bytes: Buffer.byteLength(content) },
      ]),
    ),
  });
  return files;
}

export async function writeBrief(request, evidence, outDirectory, handoff, pdfHandoff) {
  const files = buildBrief(request, evidence, handoff, pdfHandoff);
  const destination = resolve(outDirectory);
  // mkdir is exclusive; even an empty pre-existing destination is refused.
  await mkdir(destination, { recursive: false, mode: 0o700 });
  const created = [];
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(destination, name);
      await writeFile(path, content, { flag: "wx", mode: 0o600 });
      created.push(path);
    }
  } catch (error) {
    for (const path of created) await unlink(path).catch(() => {});
    await rmdir(destination).catch(() => {});
    throw error;
  }
  return { directory: destination, files: Object.keys(files), status: briefStatus(evidence) };
}
