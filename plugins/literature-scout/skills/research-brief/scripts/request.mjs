import { validatePdfReview } from "./pdf-manifest.mjs";
import { validateScope } from "./provider.mjs";
import {
  object,
  text,
  strings,
  nullable,
  choice,
  date,
  boolean,
  positiveNumber,
  positiveInteger,
  id,
  fail,
} from "./contract.mjs";

export function validateRequest(request) {
  const path = "request";
  object(
    request,
    [
      "schemaVersion",
      ...(Object.hasOwn(request, "pdfReview") ? ["pdfReview"] : []),
      ...(Object.hasOwn(request, "providerScope") ? ["providerScope"] : []),
      "id",
      "libraryId",
      "question",
      "scope",
      "sourceMode",
      "selection",
      "tagsToAdd",
      "destinationList",
      "readingList",
      "purchasing",
      "importNew",
      "attachPdf",
      "maxPapers",
    ],
    path,
  );
  choice(request.schemaVersion, [1], `${path}.schemaVersion`);
  id(request.id, `${path}.id`);
  nullable(request.libraryId, text, `${path}.libraryId`);
  text(request.question, `${path}.question`);
  object(request.scope, ["include", "exclude", "dateFrom", "dateTo"], `${path}.scope`);
  for (const key of ["include", "exclude"]) strings(request.scope[key], `${path}.scope.${key}`);
  for (const key of ["dateFrom", "dateTo"]) nullable(request.scope[key], date, `${path}.scope.${key}`);
  if (request.scope.dateFrom !== null && request.scope.dateTo !== null && request.scope.dateFrom > request.scope.dateTo)
    fail(`${path}.scope`, "dateFrom is after dateTo");
  choice(request.sourceMode, ["existing", "new", "both"], `${path}.sourceMode`);
  validateSelection(request.selection);
  if (request.sourceMode === "new" && request.selection.type !== "none")
    fail(`${path}.selection`, "new-only sources require none; deduplication does not widen the selected sources");
  if (request.sourceMode !== "new" && request.selection.type === "none")
    fail(`${path}.selection`, "existing and both require an explicit library selection");
  strings(request.tagsToAdd, `${path}.tagsToAdd`);
  if (request.destinationList !== null) {
    object(request.destinationList, ["id"], `${path}.destinationList`);
    text(request.destinationList.id, `${path}.destinationList.id`);
  }
  object(request.readingList, ["action", "tag"], `${path}.readingList`);
  choice(request.readingList.action, ["preserve", "add"], `${path}.readingList.action`);
  if (request.readingList.action === "preserve") choice(request.readingList.tag, [null], `${path}.readingList.tag`);
  else text(request.readingList.tag, `${path}.readingList.tag`);
  validatePurchasing(request.purchasing);
  boolean(request.importNew, `${path}.importNew`);
  boolean(request.attachPdf, `${path}.attachPdf`);
  if (request.sourceMode === "existing" && request.importNew)
    fail(`${path}.importNew`, "existing-only cannot import new records");
  if (request.readingList.action === "add" && !request.importNew)
    fail(`${path}.readingList`, "add applies to newly imported records and requires importNew");
  if (
    request.libraryId === null &&
    (request.sourceMode !== "new" ||
      request.importNew ||
      request.attachPdf ||
      request.tagsToAdd.length ||
      request.destinationList !== null)
  )
    fail(`${path}.libraryId`, "an explicit library is required for existing sources or library writes");
  nullable(request.maxPapers, positiveInteger, `${path}.maxPapers`);
  if (Object.hasOwn(request, "providerScope")) validateScope(request);
  if (Object.hasOwn(request, "pdfReview")) validatePdfReview(request);
  return request;
}

function validateSelection(selection) {
  const path = "request.selection";
  if (!selection || typeof selection !== "object") fail(path, "expected a selection object");
  choice(selection.type, ["records", "list", "smart-list", "tags", "none"], `${path}.type`);
  switch (selection.type) {
    case "records":
      object(selection, ["type", "recordIds"], path);
      strings(selection.recordIds, `${path}.recordIds`, true);
      break;
    case "list":
    case "smart-list":
      object(selection, ["type", "id"], path);
      text(selection.id, `${path}.id`);
      break;
    case "tags":
      object(selection, ["type", "tags", "match"], path);
      strings(selection.tags, `${path}.tags`, true);
      choice(selection.match, ["all", "any"], `${path}.match`);
      break;
    case "none":
      object(selection, ["type"], path);
      break;
  }
}

function validatePurchasing(value) {
  const path = "request.purchasing";
  const limits = ["authorization", "currency", "maxPerArticle", "maxTotal", "maxArticles"];
  object(value, ["mode", ...limits], path);
  choice(value.mode, ["forbid", "authorized"], `${path}.mode`);
  if (value.mode === "forbid") {
    for (const key of limits) choice(value[key], [null], `${path}.${key}`);
  } else {
    text(value.authorization, `${path}.authorization`);
    nullable(value.currency, text, `${path}.currency`);
    if (value.currency !== null && !/^[A-Z]{3}$/u.test(value.currency))
      fail(`${path}.currency`, "expected an uppercase three-letter currency code");
    nullable(value.maxPerArticle, positiveNumber, `${path}.maxPerArticle`);
    nullable(value.maxTotal, positiveNumber, `${path}.maxTotal`);
    nullable(value.maxArticles, positiveInteger, `${path}.maxArticles`);
    if ((value.maxPerArticle !== null || value.maxTotal !== null) && value.currency === null)
      fail(`${path}.currency`, "monetary limits require an explicit currency");
  }
}
