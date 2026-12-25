import { checkPdfEvidence } from "./pdf-manifest.mjs";
import { checkCoverage } from "./provider.mjs";
import {
  object,
  text,
  strings,
  nullable,
  choice,
  array,
  integer,
  positiveInteger,
  id,
  date,
  timestamp,
  safeUrl,
  uniqueIds,
  fail,
} from "./contract.mjs";
import { validateRequest } from "./request.mjs";

export const OPERATIONS = ["import", "pdfAttachment", "tags", "destinationList", "readingList", "purchase"];

export function validateEvidence(request, evidence, handoff, pdfHandoff) {
  validateRequest(request);
  const path = "evidence";
  object(
    evidence,
    [
      "schemaVersion",
      ...(request.pdfReview ? ["pdfManifest"] : []),
      "requestId",
      "title",
      "preparedAt",
      "summary",
      "papers",
      "claims",
      "examples",
      "synthesis",
      "coverage",
    ],
    path,
  );
  choice(evidence.schemaVersion, [1], `${path}.schemaVersion`);
  choice(evidence.requestId, [request.id], `${path}.requestId`);
  text(evidence.title, `${path}.title`);
  nullable(evidence.preparedAt, timestamp, `${path}.preparedAt`);
  nullable(evidence.summary, text, `${path}.summary`);
  array(evidence.papers, (paper, p) => validatePaper(paper, request, p), `${path}.papers`);
  uniqueIds(evidence.papers, `${path}.papers`);
  const recordIds = evidence.papers.map((p) => p.recordId).filter((v) => v !== null);
  if (new Set(recordIds).size !== recordIds.length) fail(`${path}.papers`, "duplicate library record IDs");
  if (request.maxPapers !== null && evidence.papers.length > request.maxPapers)
    fail(`${path}.papers`, "exceeds maxPapers");
  for (const key of ["claims", "examples", "synthesis"]) {
    array(evidence[key], (claim, p) => validateClaim(claim, evidence.papers, p), `${path}.${key}`);
    uniqueIds(evidence[key], `${path}.${key}`);
  }
  validateCoverage(evidence.coverage, request, evidence.papers);
  validatePurchaseTotals(request, evidence.papers);
  if (request.providerScope) checkCoverage(request, handoff, evidence.coverage.library, evidence.papers);
  else if (handoff !== undefined) fail("handoff", "explicit providerScope required");
  if (request.pdfReview) checkPdfEvidence(request, evidence, handoff, pdfHandoff);
  else if (pdfHandoff !== undefined) fail("pdfReview", "required");
  return evidence;
}

function validatePaper(paper, request, path) {
  object(
    paper,
    [
      "id",
      "recordId",
      "origin",
      "libraryStatus",
      "title",
      "authors",
      "publicationDate",
      "publicationStatus",
      "version",
      "versionDate",
      "sourceUrl",
      "pdfUrl",
      "sourceCoverage",
      "locations",
      "observations",
      "interpretation",
      "limitations",
      "outcomes",
    ],
    path,
  );
  id(paper.id, `${path}.id`);
  nullable(paper.recordId, text, `${path}.recordId`);
  if (paper.recordId !== null && request.libraryId === null)
    fail(`${path}.recordId`, "record IDs require an explicit request libraryId");
  choice(paper.origin, ["existing", "new"], `${path}.origin`);
  choice(paper.libraryStatus, ["existing", "newly-imported", "not-saved", "uncertain"], `${path}.libraryStatus`);
  if (["existing", "newly-imported"].includes(paper.libraryStatus) && paper.recordId === null)
    fail(`${path}.recordId`, "saved records require a record ID");
  if (paper.libraryStatus === "not-saved" && paper.recordId !== null)
    fail(`${path}.recordId`, "not-saved papers require recordId:null");
  if (paper.origin === "existing" && paper.libraryStatus !== "existing")
    fail(`${path}.libraryStatus`, "selected existing records must remain existing");
  if (request.sourceMode !== "both" && request.sourceMode !== paper.origin)
    fail(`${path}.origin`, "outside requested source mode");
  if (paper.origin === "existing" && paper.recordId === null)
    fail(`${path}.recordId`, "existing papers require a library record ID");
  if (
    paper.origin === "existing" &&
    request.selection.type === "records" &&
    !request.selection.recordIds.includes(paper.recordId)
  )
    fail(`${path}.recordId`, "outside selected record IDs");
  for (const key of ["title"]) text(paper[key], `${path}.${key}`);
  array(paper.authors, text, `${path}.authors`);
  for (const key of ["publicationDate", "versionDate"]) nullable(paper[key], date, `${path}.${key}`);
  for (const key of ["publicationStatus", "version", "interpretation"]) nullable(paper[key], text, `${path}.${key}`);
  for (const key of ["sourceUrl", "pdfUrl"]) nullable(paper[key], safeUrl, `${path}.${key}`);
  strings(paper.limitations, `${path}.limitations`);
  object(paper.sourceCoverage, ["level", "detail", "sourceFingerprint", "inspectedAt"], `${path}.sourceCoverage`);
  choice(
    paper.sourceCoverage.level,
    ["full-text", "abstract-only", "metadata-only", "unavailable"],
    `${path}.sourceCoverage.level`,
  );
  text(paper.sourceCoverage.detail, `${path}.sourceCoverage.detail`);
  nullable(paper.sourceCoverage.inspectedAt, timestamp, `${path}.sourceCoverage.inspectedAt`);
  const fingerprint = paper.sourceCoverage.sourceFingerprint;
  if (fingerprint !== null) {
    object(fingerprint, ["kind", "value"], `${path}.sourceCoverage.sourceFingerprint`);
    choice(fingerprint.kind, ["sha256", "version-url", "snapshot"], `${path}.sourceCoverage.sourceFingerprint.kind`);
    text(fingerprint.value, `${path}.sourceCoverage.sourceFingerprint.value`);
    if (fingerprint.kind === "sha256" && !/^[a-f0-9]{64}$/u.test(fingerprint.value))
      fail(`${path}.sourceCoverage.sourceFingerprint.value`, "expected lowercase SHA-256 hex");
    if (fingerprint.kind === "version-url")
      safeUrl(fingerprint.value, `${path}.sourceCoverage.sourceFingerprint.value`);
  }
  array(
    paper.locations,
    (location, p) => {
      object(location, ["id", "label", "url", "physicalPage"], p);
      id(location.id, `${p}.id`);
      text(location.label, `${p}.label`);
      nullable(location.url, safeUrl, `${p}.url`);
      nullable(location.physicalPage, positiveInteger, `${p}.physicalPage`);
    },
    `${path}.locations`,
  );
  const locationIds = uniqueIds(paper.locations, `${path}.locations`);
  array(
    paper.observations,
    (observation, p) => {
      object(observation, ["id", "text", "locationIds"], p);
      id(observation.id, `${p}.id`);
      text(observation.text, `${p}.text`);
      strings(observation.locationIds, `${p}.locationIds`, true);
      for (const ref of observation.locationIds)
        if (!locationIds.has(ref)) fail(`${p}.locationIds`, `dangling location ${ref}`);
    },
    `${path}.observations`,
  );
  uniqueIds(paper.observations, `${path}.observations`);
  if (["full-text", "abstract-only"].includes(paper.sourceCoverage.level) && !paper.observations.length)
    fail(`${path}.observations`, "inspected text requires at least one located observation");
  if (
    ["metadata-only", "unavailable"].includes(paper.sourceCoverage.level) &&
    (paper.observations.length || paper.interpretation !== null)
  )
    fail(path, "metadata-only or unavailable sources cannot support observations or interpretation");
  if (paper.sourceCoverage.level !== "full-text" && !paper.limitations.length)
    fail(`${path}.limitations`, "limited source coverage requires an explicit limitation");
  object(paper.outcomes, OPERATIONS, `${path}.outcomes`);
  for (const operation of OPERATIONS)
    validateOutcome(paper.outcomes[operation], operation, request, paper, `${path}.outcomes.${operation}`);
  if (paper.libraryStatus === "newly-imported" && paper.outcomes.import.status !== "verified")
    fail(`${path}.libraryStatus`, "newly-imported requires verified import");
  if (paper.outcomes.import.status === "verified" && paper.libraryStatus !== "newly-imported")
    fail(`${path}.libraryStatus`, "verified import requires newly-imported");
  if (paper.outcomes.readingList.status === "verified" && paper.libraryStatus !== "newly-imported")
    fail(`${path}.outcomes.readingList`, "adding a reading marker requires a verified newly imported record");
  if (paper.libraryStatus === "uncertain" && !["uncertain", "pending", "failed"].includes(paper.outcomes.import.status))
    fail(`${path}.libraryStatus`, "uncertain library status needs an unresolved import outcome");
}

function operationRequested(operation, request, paper) {
  // An unsaved discovery is evidence, not permission to create or modify a record.
  const libraryTarget =
    ["existing", "newly-imported"].includes(paper.libraryStatus) || (request.importNew && paper.origin === "new");
  switch (operation) {
    case "import":
      return request.importNew && paper.origin === "new" && paper.libraryStatus !== "existing";
    case "pdfAttachment":
      return libraryTarget && request.attachPdf;
    case "tags":
      return libraryTarget && request.tagsToAdd.length > 0;
    case "destinationList":
      return libraryTarget && request.destinationList !== null;
    case "readingList":
      return request.readingList.action === "add" && paper.origin === "new" && paper.libraryStatus !== "existing";
    case "purchase":
      return request.purchasing.mode === "authorized";
  }
}

function validateOutcome(outcome, operation, request, paper, path) {
  object(outcome, ["status", "detail", "verification", "cost"], path);
  choice(outcome.status, ["not-requested", "pending", "verified", "failed", "uncertain"], `${path}.status`);
  nullable(outcome.detail, text, `${path}.detail`);
  const requested = operationRequested(operation, request, paper);
  if (!requested && outcome.status !== "not-requested") fail(path, "operation is outside the resolved request");
  // Purchase authority is a ceiling, not an instruction to buy every paper.
  if (requested && operation !== "purchase" && outcome.status === "not-requested")
    fail(path, "requested operation needs an explicit pending/verified/failed/uncertain result");
  if (outcome.status === "verified") {
    object(outcome.verification, ["method", "reference", "checkedAt"], `${path}.verification`);
    text(outcome.verification.method, `${path}.verification.method`);
    text(outcome.verification.reference, `${path}.verification.reference`);
    timestamp(outcome.verification.checkedAt, `${path}.verification.checkedAt`);
    if (operation !== "purchase" && paper.recordId === null)
      fail(path, "verified library outcomes require the resulting recordId");
  } else {
    choice(outcome.verification, [null], `${path}.verification`);
    if (["failed", "uncertain"].includes(outcome.status) && outcome.detail === null)
      fail(`${path}.detail`, "failed or uncertain results require an explanation");
  }
  if (operation === "purchase" && outcome.status === "verified") {
    object(outcome.cost, ["amount", "currency"], `${path}.cost`);
    if (typeof outcome.cost.amount !== "number" || !Number.isFinite(outcome.cost.amount) || outcome.cost.amount < 0)
      fail(`${path}.cost.amount`, "expected a nonnegative finite number");
    text(outcome.cost.currency, `${path}.cost.currency`);
    if (!/^[A-Z]{3}$/u.test(outcome.cost.currency))
      fail(`${path}.cost.currency`, "expected an uppercase three-letter currency code");
    if (request.purchasing.currency !== null)
      choice(outcome.cost.currency, [request.purchasing.currency], `${path}.cost.currency`);
    if (request.purchasing.maxPerArticle !== null && outcome.cost.amount > request.purchasing.maxPerArticle)
      fail(`${path}.cost.amount`, "exceeds authorized per-article limit");
  } else choice(outcome.cost, [null], `${path}.cost`);
}

function validateClaim(claim, papers, path) {
  object(claim, ["id", "text", "citations", "boundary"], path);
  id(claim.id, `${path}.id`);
  text(claim.text, `${path}.text`);
  text(claim.boundary, `${path}.boundary`);
  array(
    claim.citations,
    (citation, p) => {
      object(citation, ["paperId", "observationIds"], p);
      id(citation.paperId, `${p}.paperId`);
      const paper = papers.find((item) => item.id === citation.paperId);
      if (!paper) fail(`${p}.paperId`, `dangling paper ${citation.paperId}`);
      strings(citation.observationIds, `${p}.observationIds`, true);
      for (const ref of citation.observationIds)
        if (!paper.observations.some((item) => item.id === ref))
          fail(`${p}.observationIds`, `dangling observation ${ref}`);
    },
    `${path}.citations`,
    true,
  );
  if (new Set(claim.citations.map((c) => c.paperId)).size !== claim.citations.length)
    fail(`${path}.citations`, "combine references to the same paper in one citation");
}

function validateCoverage(coverage, request, papers) {
  const path = "evidence.coverage";
  object(coverage, ["library", "discovery", "limitations"], path);
  strings(coverage.limitations, `${path}.limitations`);
  for (const kind of ["library", "discovery"]) {
    const source = coverage[kind];
    const p = `${path}.${kind}`;
    const specific = kind === "library" ? ["recordIds", "snapshot"] : ["queries"];
    object(source, ["status", "matchedCount", "screenedCount", "detail", ...specific], p);
    choice(source.status, ["not-requested", "complete", "partial", "failed"], `${p}.status`);
    nullable(source.matchedCount, integer, `${p}.matchedCount`);
    integer(source.screenedCount, `${p}.screenedCount`);
    nullable(source.detail, text, `${p}.detail`);
    const relevant = kind === "library" ? request.sourceMode !== "new" : request.sourceMode !== "existing";
    if (!relevant && source.status !== "not-requested")
      fail(p, "source is outside requested mode; deduplication does not count as library evidence");
    if (relevant && source.status === "not-requested") fail(p, "requested source cannot be not-requested");
    if (source.matchedCount !== null && source.screenedCount > source.matchedCount)
      fail(p, "screenedCount exceeds matchedCount");
    if (source.status === "complete" && (source.matchedCount === null || source.screenedCount !== source.matchedCount))
      fail(p, "complete coverage requires all matched candidates screened");
    if (source.status === "not-requested" && (source.matchedCount !== null || source.screenedCount !== 0))
      fail(p, "not-requested source requires matchedCount:null and screenedCount:0");
    if (["partial", "failed"].includes(source.status) && source.detail === null)
      fail(`${p}.detail`, "incomplete coverage needs an explanation");
    if (kind === "library") {
      strings(source.recordIds, `${p}.recordIds`);
      nullable(source.snapshot, text, `${p}.snapshot`);
      if (source.status === "not-requested" && (source.recordIds.length || source.snapshot !== null))
        fail(p, "not-requested source must have no selection snapshot");
      if (source.status === "complete" && source.snapshot === null)
        fail(`${p}.snapshot`, "complete library coverage requires an explicit snapshot reference");
      if (source.screenedCount !== source.recordIds.length)
        fail(p, "recordIds must account for every screened library record");
      if (
        request.selection.type === "records" &&
        source.recordIds.some((value) => !request.selection.recordIds.includes(value))
      )
        fail(`${p}.recordIds`, "outside selected records");
      if (
        request.selection.type === "records" &&
        source.status === "complete" &&
        request.selection.recordIds.some((value) => !source.recordIds.includes(value))
      )
        fail(`${p}.recordIds`, "complete coverage must account for every requested record");
      for (const paper of papers.filter((paper) => paper.origin === "existing"))
        if (!source.recordIds.includes(paper.recordId))
          fail(`${p}.recordIds`, `missing included existing record ${paper.recordId}`);
    } else {
      strings(source.queries, `${p}.queries`);
      if (source.status === "not-requested" && source.queries.length)
        fail(`${p}.queries`, "existing-only requests cannot run discovery queries");
      if (source.status === "complete" && !source.queries.length)
        fail(`${p}.queries`, "complete discovery requires actual queries");
    }
    const included = papers.filter((paper) => paper.origin === (kind === "library" ? "existing" : "new")).length;
    if (included > source.screenedCount) fail(p, "included papers exceed screenedCount");
  }
}

function validatePurchaseTotals(request, papers) {
  const purchases = papers.filter((paper) => paper.outcomes.purchase.status === "verified");
  if (!purchases.length) return;
  if (request.purchasing.maxArticles !== null && purchases.length > request.purchasing.maxArticles)
    fail("evidence.papers", "verified purchases exceed maxArticles");
  if (request.purchasing.maxTotal === null) return;
  const sum = purchases.reduce((total, paper) => total + paper.outcomes.purchase.cost.amount, 0);
  if (sum > request.purchasing.maxTotal + Number.EPSILON * Math.max(1, sum) * purchases.length)
    fail("evidence.papers", "verified purchases exceed maxTotal");
}

// Status describes this bounded brief, never an exhaustive literature review or a live-service audit.
export function briefStatus(evidence) {
  if (evidence.pdfManifest?.entries.some((r) => r.status !== "complete" || r.inspectedPages.length !== r.pageCount))
    return "partial";
  if (Object.values(evidence.coverage).some((value) => value && ["partial", "failed"].includes(value.status)))
    return "partial";
  if (!evidence.papers.length) return "empty";
  if (
    evidence.papers.some(
      (paper) =>
        paper.sourceCoverage.level !== "full-text" ||
        Object.values(paper.outcomes).some((outcome) => !["verified", "not-requested"].includes(outcome.status)),
    )
  )
    return "partial";
  return "complete";
}
